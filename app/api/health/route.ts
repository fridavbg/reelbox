import { createHash, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { log, SLOW_MS, startTimer, userFields } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * A value's SHA-256 digest, always 32 bytes long.
 *
 * @param value - The text to hash.
 * @returns The digest as a buffer.
 */
const sha256 = (value: string): Buffer =>
  createHash("sha256").update(value).digest();

/**
 * Whether the caller sent the health check's secret. Both values are hashed
 * first, so the comparison always runs on two buffers of the same length.
 *
 * @param sent - The header's value, or null if it wasn't sent.
 * @param expected - The secret from the environment, or undefined if unset.
 * @returns True only if both exist and match.
 */
function isAllowed(sent: string | null, expected: string | undefined): boolean {
  if (!sent || !expected) {
    return false;
  }
  return timingSafeEqual(sha256(sent), sha256(expected));
}

/**
 * The health check. Every caller learns the app is up; only a caller with
 * the `x-health-check-token` header also gets the database checked, so
 * nobody else can wake it from sleep.
 *
 * @param request - The incoming request.
 * @returns `{ status: "ok" }`; with the right token also `database: "ok"`,
 *   or 503 if the database can't be reached or the environment is invalid.
 */
export async function GET(request: Request) {
  const elapsed = startTimer();
  const context = { route: "/api/health", ...userFields(null) };
  // Reading the environment is inside the `try` too: invalid variables
  // answer 503 like an unreachable database, instead of an unhandled 500.
  try {
    const expected = serverEnv().HEALTH_CHECK_TOKEN;
    const sent = request.headers.get("x-health-check-token");
    if (!isAllowed(sent, expected)) {
      return Response.json({ status: "ok" });
    }

    await db().$queryRaw`select 1`;
    const durationMs = elapsed();
    if (durationMs > SLOW_MS)
      log.warn("health.slow", { ...context, durationMs });
    return Response.json({ status: "ok", database: "ok" });
  } catch (error) {
    log.error("health.failed", { ...context, durationMs: elapsed(), error });
    return Response.json(
      { status: "error", database: "unreachable" },
      { status: 503 },
    );
  }
}
