import { demoAnchor } from "@/lib/demo/demo-anchor";
import { isSampleUpload } from "@/lib/demo/sample-upload-check";
import {
  ImportConflictError,
  ImportRateLimitError,
  LibraryFullError,
} from "@/lib/import/import-errors";
import {
  DEMO_CANT_IMPORT,
  IMPORT_ALREADY_RUNNING,
  IMPORT_FAILED,
  IMPORT_RATE_LIMITED,
  LIBRARY_FULL,
  UPLOAD_TOO_LARGE,
  UPLOAD_UNREADABLE,
} from "@/lib/import/import-messages";
import { parseImportRequest } from "@/lib/import/import-request";
import {
  MAX_DEMO_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES,
} from "@/lib/import/import-settings";
import { readGzipJson } from "@/lib/import/read-gzip-json";
import { saveImport } from "@/lib/import/save-import";
import { log, SLOW_MS, startTimer, userFields } from "@/lib/logger";
import { requireApiUser } from "@/lib/session";

/**
 * Answers with an error message for the upload page.
 *
 * @param status - The HTTP status code.
 * @param message - Shown to the user as is.
 * @returns A JSON response `{ error }`.
 */
const failure = (status: number, message: string) =>
  Response.json({ error: message }, { status });

/**
 * Imports the saves the browser parsed from an Instagram export. The body is
 * the gzip-compressed JSON of an upload, sent as `application/gzip`. Demo
 * users can import only the sample export.
 *
 * @param request - The upload from the import page.
 * @returns The summary counts, or `{ error }` with a status code.
 */
export async function POST(request: Request) {
  const { user, response } = await requireApiUser();
  if (response) return response;
  const context = { route: "/api/import", ...userFields(user) };

  const contentType = request.headers.get("content-type")?.split(";")[0];
  if (contentType?.trim() !== "application/gzip") {
    return failure(415, UPLOAD_UNREADABLE);
  }
  const demo = Boolean(user.isAnonymous);
  // Demo accounts are free to create, so their uploads stop being read as
  // soon as they're bigger than the sample export could be.
  const body = await readGzipJson(
    request.body,
    demo ? MAX_DEMO_UPLOAD_BYTES : MAX_UPLOAD_BYTES,
  );
  if (demo && !body.ok && body.reason === "too-large") {
    return failure(403, DEMO_CANT_IMPORT);
  }
  if (!body.ok) {
    return body.reason === "too-large"
      ? failure(413, UPLOAD_TOO_LARGE)
      : failure(400, UPLOAD_UNREADABLE);
  }
  // Demo accounts are deleted after a day, so real data doesn't belong in
  // them: they can import only the sample export, exactly as it ships.
  if (demo && !isSampleUpload(body.value, demoAnchor(user.createdAt))) {
    return failure(403, DEMO_CANT_IMPORT);
  }
  const input = parseImportRequest(body.value);
  if (!input) return failure(400, UPLOAD_UNREADABLE);

  // Only the saving is timed: reading the upload depends on the user's
  // connection, so it would make a fast server look slow.
  const elapsed = startTimer();
  try {
    const summary = await saveImport(user.id, input);
    // Logged on success too: imports are rare and slow, so their durations
    // are worth comparing. Only counts, never what was imported.
    const durationMs = elapsed();
    log.info("import.succeeded", { ...context, durationMs, counts: summary });
    if (durationMs > SLOW_MS)
      log.warn("import.slow", { ...context, durationMs });
    return Response.json(summary);
  } catch (error) {
    if (error instanceof ImportConflictError) {
      return failure(409, IMPORT_ALREADY_RUNNING);
    }
    if (error instanceof ImportRateLimitError) {
      // The page shows the time in the user's own time zone.
      return Response.json(
        { error: IMPORT_RATE_LIMITED, retryAt: error.retryAt.toISOString() },
        { status: 429 },
      );
    }
    if (error instanceof LibraryFullError) {
      return failure(422, LIBRARY_FULL);
    }
    log.error("import.failed", { ...context, durationMs: elapsed(), error });
    return failure(500, IMPORT_FAILED);
  }
}
