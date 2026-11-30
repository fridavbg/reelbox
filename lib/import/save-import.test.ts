import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import type { ParsedPost } from "@/lib/export/parse-export";
import { allMigrations, pgliteClient } from "@/test/pglite";
import type { ImportInput } from "./build-import";
import { ImportConflictError, ImportRateLimitError } from "./import-errors";
import { MAX_IMPORTS_PER_HOUR } from "./import-settings";
import { saveImport, type SaveImportClient } from "./save-import";

const userId = "11111111-1111-4111-8111-111111111111";
const otherUserId = "22222222-2222-4222-8222-222222222222";
const HOUR_MS = 60 * 60 * 1000;
const start = new Date("2026-12-01T12:00:00Z");
const later = (ms: number) => new Date(start.getTime() + ms);

const post = (shortcode: string, caption: string | null = null) =>
  ({
    shortcode,
    url: `https://www.instagram.com/reel/${shortcode}/`,
    kind: "REEL",
    caption,
    creatorUsername: "creator",
    creatorName: null,
    creatorUrl: "https://www.instagram.com/creator",
    hashtags: [],
    fbid: null,
    savedAt: new Date("2026-11-01T00:00:00Z"),
  }) satisfies ParsedPost;

const input = (...posts: ParsedPost[]): ImportInput => ({
  posts,
  collections: [],
  invalidCount: 0,
  unreadableShortcodes: [],
});

let db: Awaited<ReturnType<typeof pgliteClient>>;

beforeAll(async () => {
  db = await pgliteClient(allMigrations());
});
afterAll(() => db.close());
beforeEach(async () => {
  await db.client.user.deleteMany();
  await db.client.user.createMany({
    data: [
      { id: userId, email: "a@example.com" },
      { id: otherUserId, email: "b@example.com" },
    ],
  });
});

/** Imports one new save per call, so each import writes something. */
let shortcodeCount = 0;
const importOnce = (at: Date, user = userId) =>
  saveImport(user, input(post(`Post${shortcodeCount++}`)), at, db.client);

describe("saveImport's hourly limit", () => {
  it(`allows ${MAX_IMPORTS_PER_HOUR} imports an hour, then says when the next one is allowed`, async () => {
    for (let i = 0; i < MAX_IMPORTS_PER_HOUR; i++) {
      await importOnce(later(i * 60_000));
    }
    const refused = importOnce(later(10 * 60_000));
    await expect(refused).rejects.toBeInstanceOf(ImportRateLimitError);
    await expect(refused).rejects.toMatchObject({ retryAt: later(HOUR_MS) });
  });

  it("allows an import again once the oldest one in the hour is an hour old", async () => {
    for (let i = 0; i < MAX_IMPORTS_PER_HOUR; i++) {
      await importOnce(later(i * 60_000));
    }
    await expect(importOnce(later(HOUR_MS - 1))).rejects.toBeInstanceOf(
      ImportRateLimitError,
    );
    await expect(importOnce(later(HOUR_MS))).resolves.toBeTruthy();
  });

  it("doesn't count another user's imports", async () => {
    for (let i = 0; i < MAX_IMPORTS_PER_HOUR; i++) {
      await importOnce(start, otherUserId);
    }
    await expect(importOnce(start)).resolves.toBeTruthy();
  });

  it("doesn't count an import that failed", async () => {
    // Postgres refuses a NUL character in text, so this import rolls back.
    const failing = input(post("Broken", "bad \u0000 caption"));
    for (let i = 0; i < MAX_IMPORTS_PER_HOUR; i++) {
      await expect(
        saveImport(userId, failing, start, db.client),
      ).rejects.toBeTruthy();
    }
    expect(await db.client.import.count()).toBe(0);
    await expect(importOnce(start)).resolves.toBeTruthy();
  });

  it("writes nothing when it refuses", async () => {
    for (let i = 0; i < MAX_IMPORTS_PER_HOUR; i++) {
      await importOnce(start);
    }
    const postsBefore = await db.client.post.count();
    await expect(
      saveImport(userId, input(post("Refused")), start, db.client),
    ).rejects.toBeInstanceOf(ImportRateLimitError);
    expect(await db.client.post.count()).toBe(postsBefore);
    expect(await db.client.import.count()).toBe(MAX_IMPORTS_PER_HOUR);
  });
});

describe("saveImport when two imports run at once", () => {
  it("turns a unique constraint error into ImportConflictError", async () => {
    const conflict = new Prisma.PrismaClientKnownRequestError(
      "Unique constraint failed",
      { code: "P2002", clientVersion: "test" },
    );
    const client = {
      $transaction: async () => {
        throw conflict;
      },
    } as unknown as SaveImportClient;
    await expect(
      saveImport(userId, input(post("Any")), start, client),
    ).rejects.toBeInstanceOf(ImportConflictError);
  });

  it("passes other errors on unchanged", async () => {
    const broken = new Error("connection lost");
    const client = {
      $transaction: async () => {
        throw broken;
      },
    } as unknown as SaveImportClient;
    await expect(
      saveImport(userId, input(post("Any")), start, client),
    ).rejects.toBe(broken);
  });
});
