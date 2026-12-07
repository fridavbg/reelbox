import type { Instrumentation } from "next";
import { log } from "@/lib/logger";

/**
 * Logs server errors that nothing caught: in pages, route handlers, server
 * actions and the proxy. Caught errors are logged where they're handled.
 *
 * Only the route's pattern is logged, e.g. `/saves/[id]`: the real path can
 * carry a query string, and the headers carry the session cookie.
 *
 * @param error - What was thrown.
 * @param request - The request it was thrown in.
 * @param context - Where it was thrown.
 */
export const onRequestError: Instrumentation.onRequestError = (
  error,
  request,
  context,
) => {
  // React may replace an error from rendering with its own; the digest
  // matches it to the "digest" the error page shows.
  const digest =
    typeof error === "object" && error !== null && "digest" in error
      ? String(error.digest)
      : undefined;
  log.error("request.unhandled_error", {
    route: context.routePath,
    routeType: context.routeType,
    method: request.method,
    ...(digest === undefined ? {} : { digest }),
    error,
  });
};
