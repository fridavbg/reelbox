import { betterAuth, type BetterAuthOptions } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { anonymous, emailOTP } from "better-auth/plugins";
import { after } from "next/server";
import { z } from "zod";
import { db } from "./db";
import { demoAnchor } from "./demo/demo-anchor";
import {
  DEMO_FULL,
  DEMO_STARTS_PER_HOUR,
  MAX_ACTIVE_DEMOS,
} from "./demo/demo-settings";
import {
  countActiveDemoUsers,
  deleteExpiredDemoUsers,
  seedDemoUser,
} from "./demo/demo-users";
import { sendSignInCode } from "./email";
import {
  consumeCodeRequest,
  deleteOldCodeRequests,
  deleteOldSignInEmails,
  emailKey,
  reserveSignInEmail,
} from "./email-rate-limit";
import { serverEnv } from "./env";
import { log } from "./logger";
import {
  ALLOWED_ATTEMPTS,
  CODE_VALID_MINUTES,
  DAILY_EMAIL_CAP,
  EMAIL_RATE_LIMITED,
  RECENT_SIGN_IN_HOURS,
  SESSION_DAYS,
} from "./sign-in-settings";

/**
 * How long a session lasts, and how recent its sign-in must be for the
 * account to be deleted (Better Auth's `freshAge`, checked on deletion).
 */
export const sessionSettings = {
  expiresIn: SESSION_DAYS * 24 * 60 * 60,
  freshAge: RECENT_SIGN_IN_HOURS * 60 * 60,
} satisfies BetterAuthOptions["session"];

/**
 * Lets a signed-in user delete their account. Deleting the user row deletes
 * all their data too (`onDelete: Cascade`); Better Auth also ends their
 * sessions and clears the cookie.
 */
export const deleteAccountSettings = {
  deleteUser: { enabled: true },
} satisfies BetterAuthOptions["user"];

/**
 * When a user is deleted, also deletes their sign-in codes. Better Auth stores
 * a code under `<type>-otp-<email>`, not linked to the user, so the cascade
 * doesn't reach an unused one, and the email would stay in the database.
 */
export function deletedUserCodeHooks(): BetterAuthOptions["databaseHooks"] {
  return {
    user: {
      delete: {
        async after(user, context) {
          const adapter = context?.context.adapter;
          if (!adapter) return;
          await adapter.deleteMany({
            model: "verification",
            where: [
              {
                field: "identifier",
                operator: "ends_with",
                value: `-otp-${user.email.toLowerCase()}`,
              },
            ],
          });
        },
      },
    },
  };
}

// Sign-in with a 6-digit email code. Shared by the app and the tests, so the
// tests exercise the real settings.
export function signInCodePlugin(send: (email: string, code: string) => void) {
  return emailOTP({
    otpLength: 6,
    expiresIn: CODE_VALID_MINUTES * 60,
    allowedAttempts: ALLOWED_ATTEMPTS,
    // Only a hash of the code is stored, never the code itself.
    storeOTP: "hashed",
    async sendVerificationOTP({ email, otp, type }) {
      if (type === "sign-in") send(email, otp);
    },
  });
}

// "Try the demo": a one-click sign-in that creates a temporary user. Signing
// in with an email code afterwards deletes the demo user and its data.
export function demoPlugin() {
  return anonymous({
    generateName: () => "Demo visitor",
    emailDomainName: "demo.reelbox.invalid",
  });
}

// Runs once for every new demo user, before the sign-in response is sent.
export function onDemoUserCreated(
  handle: (user: { id: string; createdAt: Date }) => Promise<void>,
): BetterAuthOptions["databaseHooks"] {
  return {
    user: {
      create: {
        async after(user) {
          if (user.isAnonymous) {
            await handle({ id: user.id, createdAt: user.createdAt });
          }
        },
      },
    },
  };
}

/**
 * Stores sessions without the IP address and browser that Better Auth records
 * by default, because Reelbox never uses them. Each new session also deletes
 * expired ones, which Better Auth would otherwise keep forever.
 */
export function sessionPrivacyHooks(
  schedule: (task: () => Promise<unknown>) => void,
): BetterAuthOptions["databaseHooks"] {
  return {
    session: {
      create: {
        async before(session) {
          return { data: { ...session, ipAddress: null, userAgent: null } };
        },
        async after(_session, context) {
          const adapter = context?.context.adapter;
          if (!adapter) return;
          schedule(() =>
            adapter.deleteMany({
              model: "session",
              where: [
                { field: "expiresAt", operator: "lt", value: new Date() },
              ],
            }),
          );
        },
      },
    },
  };
}

// Expired codes are kept this long before they're deleted: Better Auth says a
// code has expired only while its row still exists, and "wrong code" once it's
// gone, which would also use up one of the user's attempts.
const KEEP_EXPIRED_CODES_MS = 24 * 60 * 60 * 1000;

/**
 * Each new sign-in code deletes codes that expired over a day ago, which
 * Better Auth would otherwise keep in `verifications` forever.
 */
export function verificationCleanupHooks(
  schedule: (task: () => Promise<unknown>) => void,
): BetterAuthOptions["databaseHooks"] {
  return {
    verification: {
      create: {
        async after(_verification, context) {
          const adapter = context?.context.adapter;
          if (!adapter) return;
          schedule(() =>
            adapter.deleteMany({
              model: "verification",
              where: [
                {
                  field: "expiresAt",
                  operator: "lt",
                  value: new Date(Date.now() - KEEP_EXPIRED_CODES_MS),
                },
              ],
            }),
          );
        },
      },
    },
  };
}

// Only sign-in codes are sent by email (see signInCodePlugin), so only they
// count. An email Better Auth would reject (it doesn't trim) doesn't match, so
// it's rejected without counting. `emailKey` does the normalizing.
const codeRequestSchema = z.object({
  email: z.email(),
  type: z.literal("sign-in"),
});

/** The limits a sign-in request must pass, after Better Auth's per-IP limit. */
export type SignInLimits = {
  /** Per email address; gets the email's key (see `emailKey`), never the address. */
  allowCode: (key: string) => Promise<boolean>;
  /** The daily cap across all addresses; reserves a place when it allows. */
  reserveEmail: () => Promise<boolean>;
  /** The cap on active demos. */
  demoHasRoom: () => Promise<boolean>;
};

/**
 * Per-IP limit on demo starts, replacing Better Auth's default for sign-in
 * paths (3 per 10 seconds). Each demo is kept for a day, so the window is an
 * hour. Better Auth keys the count by IP and path, so it doesn't share a
 * count with email sign-in.
 */
export const demoRateLimitRules = {
  "/sign-in/anonymous": { window: 60 * 60, max: DEMO_STARTS_PER_HOUR },
} satisfies NonNullable<BetterAuthOptions["rateLimit"]>["customRules"];

/**
 * Checks sign-in code requests against the per-email limit, then the daily
 * cap, so a request the per-email limit refuses never uses up a place under
 * the cap. Both checks run before Better Auth looks up the user, so the
 * refusal is the same whether or not the account exists. Demo starts are
 * checked against the cap on active demos before the demo user is created.
 * Each refusal has its own `code`, which the form turns into its message.
 */
export function signInLimits(
  secret: string,
  limits: SignInLimits,
): BetterAuthOptions["hooks"] {
  return {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/sign-in/anonymous") {
        if (!(await limits.demoHasRoom())) {
          // Logged, so a full demo shows in the hosting logs.
          log.warn("auth.demo_cap_reached");
          // 503, not 429: it isn't this visitor's fault.
          throw new APIError("SERVICE_UNAVAILABLE", {
            message: "The demo is full right now.",
            code: DEMO_FULL,
          });
        }
        return;
      }
      if (ctx.path !== "/email-otp/send-verification-otp") return;
      const request = codeRequestSchema.safeParse(ctx.body);
      if (!request.success) return;
      if (!(await limits.allowCode(emailKey(request.data.email, secret)))) {
        throw new APIError("TOO_MANY_REQUESTS", {
          message: "Too many sign-in codes for this email.",
          code: EMAIL_RATE_LIMITED,
        });
      }
      if (!(await limits.reserveEmail())) {
        // Logged, so a reached cap shows in the hosting logs: until it
        // frees up, nobody can sign in by email.
        log.warn("auth.email_cap_reached");
        // 503, not 429: it isn't this user's fault.
        throw new APIError("SERVICE_UNAVAILABLE", {
          message: "Sign-in emails are paused for now.",
          code: DAILY_EMAIL_CAP,
        });
      }
    }),
  };
}

/**
 * Runs `task` after the response is sent, so the request doesn't wait for
 * it, and logs a failure instead of losing it.
 *
 * @param action - The task's name in the log, e.g. `sendSignInCode`.
 * @param task - The work to do.
 */
function afterResponse(action: string, task: () => Promise<unknown>) {
  after(() =>
    task().catch((error) =>
      log.error("auth.background_task_failed", { action, error }),
    ),
  );
}

function createAuth() {
  const env = serverEnv();

  return betterAuth({
    appName: "Reelbox",
    secret: env.BETTER_AUTH_SECRET,
    // Sign-in links and cookies follow the host the request came in on, as
    // long as it's one of these. Preview URLs change with every deployment.
    baseURL: {
      allowedHosts: [
        "localhost:3000",
        "reelboxapp.vercel.app",
        "reelbox-*-fridavbgs-projects.vercel.app",
      ],
      fallback: env.BETTER_AUTH_URL,
    },
    database: prismaAdapter(db(), { provider: "postgresql" }),
    advanced: { database: { generateId: "uuid" } },
    // Serverless instances don't share memory, so counters live in Postgres.
    rateLimit: { storage: "database", customRules: demoRateLimitRules },
    session: sessionSettings,
    user: deleteAccountSettings,
    hooks: signInLimits(env.BETTER_AUTH_SECRET, {
      async allowCode(key) {
        const now = new Date();
        const allowed = await consumeCodeRequest(db(), key, now);
        afterResponse("deleteOldCodeRequests", () =>
          deleteOldCodeRequests(db(), now),
        );
        return allowed;
      },
      async reserveEmail() {
        const now = new Date();
        const allowed = await reserveSignInEmail(db(), now);
        afterResponse("deleteOldSignInEmails", () =>
          deleteOldSignInEmails(db(), now),
        );
        return allowed;
      },
      // Approximate: two starts at the same moment can both see one place
      // left. A few demos over the cap cost little, so no lock.
      async demoHasRoom() {
        return (await countActiveDemoUsers()) < MAX_ACTIVE_DEMOS;
      },
    }),
    databaseHooks: {
      // Both hook into users, so they're merged rather than spread.
      user: {
        ...onDemoUserCreated(async (user) => {
          await seedDemoUser(user.id, demoAnchor(user.createdAt));
          // Old demo users are cleaned up whenever a new one starts.
          afterResponse("deleteExpiredDemoUsers", () =>
            deleteExpiredDemoUsers(),
          );
        })?.user,
        ...deletedUserCodeHooks()?.user,
      },
      // After the response, so signing in doesn't wait for the cleanup.
      ...sessionPrivacyHooks((task) =>
        afterResponse("deleteExpiredSessions", task),
      ),
      ...verificationCleanupHooks((task) =>
        afterResponse("deleteExpiredSignInCodes", task),
      ),
    },
    plugins: [
      signInCodePlugin((email, code) =>
        // Send after the response, so the response time is the same whether
        // or not the email belongs to an existing account.
        afterResponse("sendSignInCode", () => sendSignInCode(email, code)),
      ),
      demoPlugin(),
      // Lets server actions set the session cookie. Must be the last plugin.
      nextCookies(),
    ],
  });
}

type Auth = ReturnType<typeof createAuth>;
let instance: Auth | undefined;

// Created on first use, so `next build` doesn't need the auth secret.
export function auth(): Auth {
  instance ??= createAuth();
  return instance;
}
