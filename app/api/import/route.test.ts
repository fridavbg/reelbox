import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import {
  MAX_DEMO_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES,
} from "@/lib/import/import-settings";
import { demoAnchor } from "@/lib/demo/demo-anchor";
import { expectedSampleUpload } from "@/lib/demo/sample-export";
import { SLOW_MS } from "@/lib/logger";

const requireApiUserMock = vi.fn();
const saveImportMock = vi.fn();

vi.mock("@/lib/session", () => ({ requireApiUser: requireApiUserMock }));
vi.mock("@/lib/import/save-import", () => ({ saveImport: saveImportMock }));

const { POST } = await import("./route");

const user = { id: "user-1", email: "user@example.com", isAnonymous: false };
const demoUser = {
  id: "demo-1",
  email: "demo@example.com",
  isAnonymous: true,
  createdAt: new Date("2026-11-01T10:00:05.123Z"),
};
/** The sample export's upload for `demoUser`, as JSON like the browser sends. */
const sampleUpload = () =>
  JSON.parse(
    JSON.stringify(expectedSampleUpload(demoAnchor(demoUser.createdAt))),
  );

const upload = {
  posts: [
    {
      shortcode: "AbC123",
      url: "https://www.instagram.com/reel/AbC123/",
      kind: "REEL",
      caption: null,
      creatorUsername: "creator",
      creatorName: null,
      creatorUrl: "https://www.instagram.com/creator/",
      hashtags: [],
      fbid: null,
      savedAt: "2026-10-01T08:00:00.000Z",
    },
  ],
  collections: [],
  invalidCount: 0,
  unreadableShortcodes: [],
};
const summary = {
  newCount: 1,
  duplicateCount: 0,
  invalidCount: 0,
  tagsAddedCount: 0,
  noLongerSavedCount: 0,
};

function request(body: BodyInit, contentType = "application/gzip"): Request {
  return new Request("http://localhost/api/import", {
    method: "POST",
    headers: { "Content-Type": contentType },
    body,
  });
}
const gzipped = (value: unknown) =>
  request(gzipSync(Buffer.from(JSON.stringify(value))));

async function expectError(response: Response, status: number, error: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error });
  expect(saveImportMock).not.toHaveBeenCalled();
}

describe("POST /api/import", () => {
  beforeEach(() => {
    requireApiUserMock.mockReset().mockResolvedValue({ user });
    saveImportMock.mockReset().mockResolvedValue(summary);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  it("imports the upload for the signed-in user and answers with the summary", async () => {
    const response = await POST(gzipped(upload));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(summary);
    expect(saveImportMock).toHaveBeenCalledWith(
      user.id,
      expect.objectContaining({
        posts: [
          expect.objectContaining({
            shortcode: "AbC123",
            savedAt: new Date("2026-10-01T08:00:00.000Z"),
          }),
        ],
      }),
    );
  });

  it("sends signed-out visitors the 401 from requireApiUser", async () => {
    const unauthorized = Response.json({ error: "x" }, { status: 401 });
    requireApiUserMock.mockResolvedValue({ response: unauthorized });
    const response = await POST(gzipped(upload));
    expect(response).toBe(unauthorized);
    expect(saveImportMock).not.toHaveBeenCalled();
  });

  it("refuses demo users' own uploads", async () => {
    requireApiUserMock.mockResolvedValue({ user: demoUser });
    await expectError(await POST(gzipped(upload)), 403, DEMO_CANT_IMPORT);
  });

  it("imports the sample export for a demo user", async () => {
    requireApiUserMock.mockResolvedValue({ user: demoUser });
    const response = await POST(gzipped(sampleUpload()));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(summary);
    expect(saveImportMock).toHaveBeenCalledWith(
      demoUser.id,
      expect.objectContaining({ invalidCount: 2 }),
    );
  });

  it("refuses a demo user's upload that differs from the sample in any way", async () => {
    requireApiUserMock.mockResolvedValue({ user: demoUser });
    const changed = sampleUpload();
    changed.posts[0].caption = "Someone's real caption";
    await expectError(await POST(gzipped(changed)), 403, DEMO_CANT_IMPORT);
  });

  it("stops reading a demo user's upload once it's bigger than the sample could be", async () => {
    requireApiUserMock.mockResolvedValue({ user: demoUser });
    // Read in full, this would fail as unreadable JSON (400) instead.
    const tooBig = request(gzipSync(Buffer.alloc(MAX_DEMO_UPLOAD_BYTES + 1)));
    await expectError(await POST(tooBig), 403, DEMO_CANT_IMPORT);
  });

  it("refuses a body that isn't compressed", async () => {
    await expectError(
      await POST(request(JSON.stringify(upload), "application/json")),
      415,
      UPLOAD_UNREADABLE,
    );
  });

  it("refuses an upload that doesn't pass validation", async () => {
    await expectError(
      await POST(gzipped({ ...upload, posts: [] })),
      400,
      UPLOAD_UNREADABLE,
    );
  });

  it("refuses an upload that unpacks too large", async () => {
    const bomb = request(gzipSync(Buffer.alloc(MAX_UPLOAD_BYTES + 1)));
    await expectError(await POST(bomb), 413, UPLOAD_TOO_LARGE);
  });

  it("answers 409 when another import is still running", async () => {
    saveImportMock.mockRejectedValue(new ImportConflictError());
    const response = await POST(gzipped(upload));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: IMPORT_ALREADY_RUNNING });
  });

  it("answers 429 with the time the next import is allowed", async () => {
    const retryAt = new Date("2026-12-01T15:42:00.000Z");
    saveImportMock.mockRejectedValue(new ImportRateLimitError(retryAt));
    const response = await POST(gzipped(upload));
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({
      error: IMPORT_RATE_LIMITED,
      retryAt: "2026-12-01T15:42:00.000Z",
    });
  });

  it("answers 422 when the library would hold too many saves", async () => {
    saveImportMock.mockRejectedValue(new LibraryFullError(30_000));
    const response = await POST(gzipped(upload));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: LIBRARY_FULL });
  });

  it("hides other errors from the user and logs them", async () => {
    saveImportMock.mockRejectedValue(new Error("connection reset"));
    const response = await POST(gzipped(upload));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: IMPORT_FAILED });
    expect(console.error).toHaveBeenCalled();
  });
});

describe("POST /api/import: logging", () => {
  /** The JSON lines written with one console method. */
  const lines = (method: "info" | "warn" | "error") =>
    vi
      .mocked(console[method])
      .mock.calls.map(([line]) => JSON.parse(line as string));

  beforeEach(() => {
    requireApiUserMock.mockReset().mockResolvedValue({ user });
    saveImportMock.mockReset().mockResolvedValue(summary);
    for (const method of ["info", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation(() => {});
    }
  });

  afterEach(() => vi.restoreAllMocks());

  it("logs a success with the user, duration and counts", async () => {
    await POST(gzipped(upload));
    expect(lines("info")).toEqual([
      {
        level: "info",
        event: "import.succeeded",
        route: "/api/import",
        scope: "user",
        userId: user.id,
        durationMs: expect.any(Number),
        counts: summary,
      },
    ]);
    expect(lines("warn")).toEqual([]);
  });

  it("logs a demo import with the demo scope", async () => {
    requireApiUserMock.mockResolvedValue({ user: demoUser });
    await POST(gzipped(sampleUpload()));
    expect(lines("info")[0]).toMatchObject({
      scope: "demo",
      userId: demoUser.id,
    });
  });

  it("warns when an import is slower than the limit", async () => {
    const now = vi.spyOn(performance, "now");
    now.mockReturnValueOnce(0).mockReturnValue(SLOW_MS + 1);
    await POST(gzipped(upload));
    expect(lines("warn")).toEqual([
      expect.objectContaining({
        event: "import.slow",
        durationMs: SLOW_MS + 1,
      }),
    ]);
  });

  it("times only the saving, not the sign-in check or upload", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    requireApiUserMock.mockImplementation(async () => {
      now += 10_000;
      return { user };
    });
    saveImportMock.mockImplementation(async () => {
      now += 50;
      return summary;
    });
    await POST(gzipped(upload));
    expect(lines("info")[0].durationMs).toBe(50);
    expect(lines("warn")).toEqual([]);
  });

  it("logs a failure with the error, never the user's email", async () => {
    saveImportMock.mockRejectedValue(new Error("connection reset"));
    await POST(gzipped(upload));
    const written = vi.mocked(console.error).mock.calls[0][0] as string;
    expect(JSON.parse(written)).toMatchObject({
      event: "import.failed",
      userId: user.id,
      error: { message: "connection reset" },
    });
    expect(written).not.toContain(user.email);
  });

  it("logs nothing for an upload the user has to fix", async () => {
    await POST(request("not gzip", "text/plain"));
    expect([...lines("info"), ...lines("warn"), ...lines("error")]).toEqual([]);
  });
});
