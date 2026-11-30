import { betterAuth, type BetterAuthOptions } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { anonymous, emailOTP } from "better-auth/plugins";
import { after } from "next/server";
import { z } from "zod";
import { db } from "./db";
import { demoAnchor } from "./demo/demo-anchor";
import { deleteExpiredDemoUsers, seedDemoUser } from "./demo/demo-users";
import { sendSignInCode } from "./email";
import {
  consumeCodeRequest,
  deleteOldCodeRequests,
  emailKey,
} from "./email-rate-limit";
import { serverEnv } from "./env";
import {
  ALLOWED_ATTEMPTS,
  CODE_VALID_MINUTES,
  SESSION_DAYS,
} from "./sign-in-settings";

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

/**
 * Each new sign-in code deletes expired ones, which Better Auth would
 * otherwise keep in `verifications` forever, like expired sessions.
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
                { field: "expiresAt", operator: "lt", value: new Date() },
              ],
            }),
          );
        },
      },
    },
  };
}

// Only sign-in codes are sent by email (see signInCodePlugin), so only they
// count. An invalid email doesn't match and is left to Better Auth to reject.
const codeRequestSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  type: z.literal("sign-in"),
});

/**
 * Limits sign-in code requests per email address, on top of Better Auth's
 * per-IP limit. `allowCode` gets the email's key (see `emailKey`), never the
 * address. It runs before Better Auth looks up the user, so the refusal is the
 * same whether or not the account exists.
 */
export function perEmailCodeLimit(
  secret: string,
  allowCode: (key: string) => Promise<boolean>,
): BetterAuthOptions["hooks"] {
  return {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/email-otp/send-verification-otp") return;
      const request = codeRequestSchema.safeParse(ctx.body);
      if (!request.success) return;
      if (!(await allowCode(emailKey(request.data.email, secret)))) {
        // Same status and message as Better Auth's per-IP limit, so the form
        // shows its usual "Too many tries".
        throw new APIError("TOO_MANY_REQUESTS", {
          message: "Too many requests. Please try again later.",
        });
      }
    }),
  };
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
    rateLimit: { storage: "database" },
    session: { expiresIn: SESSION_DAYS * 24 * 60 * 60 },
    hooks: perEmailCodeLimit(env.BETTER_AUTH_SECRET, async (key) => {
      const now = new Date();
      const allowed = await consumeCodeRequest(db(), key, now);
      after(() =>
        deleteOldCodeRequests(db(), now).catch((error) =>
          console.error("Failed to delete old code request counts", error),
        ),
      );
      return allowed;
    }),
    databaseHooks: {
      ...onDemoUserCreated(async (user) => {
        await seedDemoUser(user.id, demoAnchor(user.createdAt));
        // Old demo users are cleaned up whenever a new one starts.
        after(() =>
          deleteExpiredDemoUsers().catch((error) =>
            console.error("Failed to delete expired demo users", error),
          ),
        );
      }),
      // After the response, so signing in doesn't wait for the cleanup.
      ...sessionPrivacyHooks((task) =>
        after(() =>
          task().catch((error) =>
            console.error("Failed to delete expired sessions", error),
          ),
        ),
      ),
      ...verificationCleanupHooks((task) =>
        after(() =>
          task().catch((error) =>
            console.error("Failed to delete expired sign-in codes", error),
          ),
        ),
      ),
    },
    plugins: [
      signInCodePlugin((email, code) =>
        // Send after the response, so the response time is the same whether
        // or not the email belongs to an existing account.
        after(() =>
          sendSignInCode(email, code).catch((error) =>
            console.error("Failed to send sign-in code", error),
          ),
        ),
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
