// Errors from an import, shown on the upload page. Imports are all or
// nothing, so the page adds IMPORT_UNCHANGED below the message (see
// unchangedNote).

import { z } from "zod";
import {
  MAX_IMPORTS_PER_HOUR,
  MAX_REQUEST_BYTES,
  MAX_SAVES_PER_ACCOUNT,
} from "./import-settings";

export const IMPORT_UNCHANGED =
  "Nothing was imported, so your library is unchanged.";
export const DEMO_CANT_IMPORT = "Sign in with email to import your own saves.";
/** Shown when the route refuses the sample: a bug, never the visitor's fault. */
export const SAMPLE_IMPORT_REFUSED =
  "We couldn't import the sample export. Try again.";
export const SAMPLE_EXPORT_NOTE =
  "The sample export has invented saves, so you can see how an import works.";
export const UPLOAD_UNREADABLE = "We couldn't read this upload.";
export const UPLOAD_TOO_LARGE =
  "This export is too large to import. Request a new export with only Saved selected, or a shorter date range.";
export const IMPORT_ALREADY_RUNNING =
  "Another import is still running. Wait a moment, then try again.";
export const IMPORT_FAILED = "Something went wrong on our side. Try again.";
/** The route's message; the page adds the time the next import is allowed. */
export const IMPORT_RATE_LIMITED = `You've imported ${MAX_IMPORTS_PER_HOUR} times in the last hour. Try again later.`;
export const LIBRARY_FULL = `Your library can hold up to ${MAX_SAVES_PER_ACCOUNT.toLocaleString("en-US")} saves, and this import would take it over.`;
export const UPLOAD_INTERRUPTED =
  "The connection was lost during the import. Check your connection, then import again. Saves that are already here are skipped.";

/**
 * Checks the compressed upload's size in the browser, before it's sent.
 *
 * @param compressedBytes - Size of the gzip-compressed upload.
 * @param limit - The largest size accepted; the hosting's limit by default.
 * @returns The message to show, or undefined if the upload can be sent.
 */
export function uploadSizeError(
  compressedBytes: number,
  limit = MAX_REQUEST_BYTES,
) {
  return compressedBytes > limit ? UPLOAD_TOO_LARGE : undefined;
}

const rateLimitBody = z.object({ retryAt: z.iso.datetime() });

/**
 * The hourly import limit's message with the time the next import is allowed,
 * as the user's clock shows it.
 *
 * @param retryAt - When the next import is allowed.
 * @param timeZone - The browser's time zone; tests pass their own.
 */
function importLimitMessage(retryAt: Date, timeZone?: string) {
  const time = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(retryAt);
  return `You've imported ${MAX_IMPORTS_PER_HOUR} times in the last hour. You can import again at ${time}.`;
}

/**
 * Turns a failed answer from POST /api/import into a message for the page.
 * The hosting rejects too-large requests before they reach the route, with a
 * 413 that doesn't carry our message.
 *
 * @param status - The response's HTTP status code.
 * @param body - The response body, parsed as JSON if possible.
 * @param timeZone - For the hourly limit's time; the browser's by default.
 * @returns The route's own message, or a general one for unknown answers.
 */
export function importErrorMessage(
  status: number,
  body: unknown,
  timeZone?: string,
) {
  if (status === 429) {
    const limit = rateLimitBody.safeParse(body);
    if (limit.success) {
      return importLimitMessage(new Date(limit.data.retryAt), timeZone);
    }
  }
  const error = (body as { error?: unknown } | null)?.error;
  if (typeof error === "string") return error;
  return status === 413 ? UPLOAD_TOO_LARGE : IMPORT_FAILED;
}

/**
 * The note shown below an import error. A lost connection may have happened
 * after the import finished, so then the library may have changed.
 *
 * @param error - The message shown.
 * @returns IMPORT_UNCHANGED, or undefined when it may not be true.
 */
export function unchangedNote(error: string) {
  return error === UPLOAD_INTERRUPTED ? undefined : IMPORT_UNCHANGED;
}
