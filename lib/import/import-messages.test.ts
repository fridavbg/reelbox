import { describe, expect, it } from "vitest";
import {
  DEMO_CANT_IMPORT,
  IMPORT_FAILED,
  IMPORT_RATE_LIMITED,
  IMPORT_UNCHANGED,
  UPLOAD_INTERRUPTED,
  UPLOAD_TOO_LARGE,
  importErrorMessage,
  unchangedNote,
  uploadSizeError,
} from "./import-messages";
import { MAX_REQUEST_BYTES } from "./import-settings";

describe("uploadSizeError", () => {
  it("lets an upload up to the hosting limit through", () => {
    expect(uploadSizeError(MAX_REQUEST_BYTES)).toBeUndefined();
  });

  it("stops a larger upload before it's sent", () => {
    expect(uploadSizeError(MAX_REQUEST_BYTES + 1)).toBe(UPLOAD_TOO_LARGE);
  });
});

describe("importErrorMessage", () => {
  it("shows the import route's own message", () => {
    expect(importErrorMessage(403, { error: DEMO_CANT_IMPORT })).toBe(
      DEMO_CANT_IMPORT,
    );
  });

  it("explains the hosting's size limit, which answers without our message", () => {
    expect(importErrorMessage(413, "Request Entity Too Large")).toBe(
      UPLOAD_TOO_LARGE,
    );
  });

  it("falls back to a general message for any other answer", () => {
    expect(importErrorMessage(502, "<html>Bad gateway</html>")).toBe(
      IMPORT_FAILED,
    );
    expect(importErrorMessage(500, { error: 42 })).toBe(IMPORT_FAILED);
  });
});

describe("importErrorMessage for the hourly import limit", () => {
  const body = {
    error: IMPORT_RATE_LIMITED,
    retryAt: "2026-12-01T15:42:00.000Z",
  };

  it("says when the next import is allowed, in the user's time zone", () => {
    expect(importErrorMessage(429, body, "Europe/Stockholm")).toBe(
      "You've imported 5 times in the last hour. You can import again at 16:42.",
    );
    expect(importErrorMessage(429, body, "America/New_York")).toContain(
      "at 10:42.",
    );
  });

  it("falls back to the route's message without a readable time", () => {
    const { retryAt: _, ...noTime } = body;
    expect(importErrorMessage(429, noTime, "Europe/Stockholm")).toBe(
      IMPORT_RATE_LIMITED,
    );
    expect(
      importErrorMessage(429, { ...body, retryAt: "soon" }, "Europe/Stockholm"),
    ).toBe(IMPORT_RATE_LIMITED);
  });
});

describe("unchangedNote", () => {
  it("says the library is unchanged after a failed import", () => {
    expect(unchangedNote(IMPORT_FAILED)).toBe(IMPORT_UNCHANGED);
  });

  it("says nothing after a lost connection, since the import may have finished", () => {
    expect(unchangedNote(UPLOAD_INTERRUPTED)).toBeUndefined();
  });
});
