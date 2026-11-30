import { createHmac } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  CODES_PER_EMAIL_PER_HOUR,
  SIGN_IN_EMAILS_PER_DAY,
} from "./sign-in-settings";

// How long the per-email limit and the daily cap count requests.
const CODE_WINDOW_MS = 60 * 60 * 1000;
const CAP_WINDOW_MS = 24 * 60 * 60 * 1000;

// Advisory locks share one set of numbers across the whole database, so the
// daily cap uses a large, arbitrary one that nothing else picks by accident.
// (Prisma Migrate uses 72707369; Better Auth uses none.)
const DAILY_CAP_LOCK = 4_820_317_265;

/** The parts of the Prisma client the limiter uses, so tests can pass their own. */
export type RateLimitClient = Pick<
  PrismaClient,
  "$queryRaw" | "$transaction" | "emailRateLimit" | "signInEmail"
>;

/**
 * The key an email's request count is stored under: an HMAC of the trimmed,
 * lowercased address. Without the secret, the key can't be matched against a
 * list of known addresses, as a plain hash could.
 */
export function emailKey(email: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(email.trim().toLowerCase())
    .digest("hex");
}

/**
 * Counts one sign-in code request for `key` and says whether it's allowed:
 * at most `CODES_PER_EMAIL_PER_HOUR` per hour, counted from the first request.
 */
export async function consumeCodeRequest(
  client: RateLimitClient,
  key: string,
  now: Date,
): Promise<boolean> {
  const windowEnded = new Date(now.getTime() - CODE_WINDOW_MS);
  // One statement, so requests at the same moment can't all read a count
  // below the limit before any of them adds to it.
  const [row] = await client.$queryRaw<{ count: number }[]>`
    INSERT INTO "email_rate_limits" ("key", "count", "window_start")
    VALUES (${key}, 1, ${now}::timestamptz)
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE
        WHEN "email_rate_limits"."window_start" <= ${windowEnded}::timestamptz THEN 1
        ELSE "email_rate_limits"."count" + 1
      END,
      "window_start" = CASE
        WHEN "email_rate_limits"."window_start" <= ${windowEnded}::timestamptz THEN ${now}::timestamptz
        ELSE "email_rate_limits"."window_start"
      END
    RETURNING "count"`;
  return row.count <= CODES_PER_EMAIL_PER_HOUR;
}

/** Deletes counts whose hour is over; they would start from zero anyway. */
export async function deleteOldCodeRequests(
  client: RateLimitClient,
  now: Date,
): Promise<void> {
  await client.emailRateLimit.deleteMany({
    where: { windowStart: { lte: new Date(now.getTime() - CODE_WINDOW_MS) } },
  });
}

/**
 * Reserves one sign-in email under the daily cap and says whether it's
 * allowed: at most `SIGN_IN_EMAILS_PER_DAY` in any 24 hours, across all
 * addresses. A rolling window, because with a fixed one, emails sent at the
 * end of one day and the start of the next could reach twice the cap.
 */
export async function reserveSignInEmail(
  client: RateLimitClient,
  now: Date,
): Promise<boolean> {
  return client.$transaction(async (tx) => {
    // Requests wait here for each other until the transaction ends, so two of
    // them can't both count 299 and both send.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DAILY_CAP_LOCK}::bigint)`;
    const sent = await tx.signInEmail.count({
      where: { sentAt: { gt: new Date(now.getTime() - CAP_WINDOW_MS) } },
    });
    if (sent >= SIGN_IN_EMAILS_PER_DAY) return false;
    await tx.signInEmail.create({ data: { sentAt: now } });
    return true;
  });
}

/** Deletes emails sent over 24 hours ago; the cap no longer counts them. */
export async function deleteOldSignInEmails(
  client: RateLimitClient,
  now: Date,
): Promise<void> {
  await client.signInEmail.deleteMany({
    where: { sentAt: { lte: new Date(now.getTime() - CAP_WINDOW_MS) } },
  });
}
