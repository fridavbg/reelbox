import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { serverEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

/**
 * Whether the caller sent the health check's secret.
 *
 * @param sent - The header's value, or null if it wasn't sent.
 * @param expected - The secret from the environment, or undefined if unset.
 * @returns True only if both exist and match.
 */
function isAllowed(sent: string | null, expected: string | undefined): boolean {
  if (!sent || !expected) {
    return false;
  }
  const expectedBuffer = Buffer.from(expected);
  const sentBuffer = Buffer.from(sent);

  if (expectedBuffer.length !== sentBuffer.length) {
    return false;
  }

  return timingSafeEqual(expectedBuffer, sentBuffer);
}

/**
 * The health check. Every caller learns the app is up; only a caller with
 * the `x-health-check-token` header also gets the database checked, so
 * nobody else can wake it from sleep.
 *
 * @param request - The incoming request.
 * @returns `{ status: "ok" }`; with the right token also `database: "ok"`,
 *   or 503 if the database can't be reached.
 */
export async function GET(request: Request) {
  const expected = serverEnv().HEALTH_CHECK_TOKEN;
  const sent = request.headers.get("x-health-check-token");

  if (!isAllowed(sent, expected)) {
    return Response.json({ status: "ok" });
  }

  try {
    await db().$queryRaw`select 1`;
    return Response.json({ status: "ok", database: "ok" });
  } catch (error) {
    console.error("Health check failed", error);
    return Response.json(
      { status: "error", database: "unreachable" },
      { status: 503 },
    );
  }
}
