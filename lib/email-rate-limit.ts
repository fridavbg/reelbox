import { createHmac } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { CODES_PER_EMAIL_PER_HOUR } from "./sign-in-settings";

const WINDOW_MS = 60 * 60 * 1000;

/** The parts of the Prisma client the limiter uses, so tests can pass their own. */
export type RateLimitClient = Pick<
  PrismaClient,
  "$queryRaw" | "emailRateLimit"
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
  const windowEnded = new Date(now.getTime() - WINDOW_MS);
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
    where: { windowStart: { lte: new Date(now.getTime() - WINDOW_MS) } },
  });
}
