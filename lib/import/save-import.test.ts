import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import type { ParsedPost } from "@/lib/export/parse-export";
import { parsedPost } from "@/test/parsed-post";
import { allMigrations, pgliteClient } from "@/test/pglite";
import type { ImportInput } from "./build-import";
import {
  ImportConflictError,
  ImportRateLimitError,
  LibraryFullError,
} from "./import-errors";
import { MAX_IMPORTS_PER_HOUR } from "./import-settings";
import { saveImport, type SaveImportClient } from "./save-import";

const userId = "11111111-1111-4111-8111-111111111111";
const otherUserId = "22222222-2222-4222-8222-222222222222";
const HOUR_MS = 60 * 60 * 1000;
const start = new Date("2026-12-01T12:00:00Z");
const later = (ms: number) => new Date(start.getTime() + ms);

const post = (shortcode: string, caption: string | null = null) =>
  parsedPost(shortcode, { caption });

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

/**
 * The test database, with `createMany` on posts replaced inside the import's
 * transaction, to make the writes fail in a controlled way.
 */
function withPostWrites(
  createMany: (
    tx: Prisma.TransactionClient,
    args: Prisma.PostCreateManyArgs,
  ) => Promise<unknown>,
): SaveImportClient {
  return {
    $transaction: ((
      fn: (tx: Prisma.TransactionClient) => unknown,
      options?: { timeout?: number },
    ) =>
      db.client.$transaction(
        (tx) =>
          fn(
            new Proxy(tx, {
              get: (target, prop, receiver) =>
                prop === "post"
                  ? {
                      ...target.post,
                      createMany: (args: Prisma.PostCreateManyArgs) =>
                        createMany(target, args),
                    }
                  : Reflect.get(target, prop, receiver),
            }),
          ) as Promise<unknown>,
        options,
      )) as SaveImportClient["$transaction"],
  };
}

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

  it("doesn't count an import that failed during its writes", async () => {
    const broken = new Error("write failed");
    // The saves are written, then the import fails, so it all rolls back.
    const failing = withPostWrites(async (tx, args) => {
      await tx.post.createMany(args);
      throw broken;
    });
    for (let i = 0; i < MAX_IMPORTS_PER_HOUR; i++) {
      await expect(
        saveImport(userId, input(post(`Broken${i}`)), start, failing),
      ).rejects.toBe(broken);
    }
    expect(await db.client.post.count()).toBe(0);
    expect(await db.client.import.count()).toBe(0);
    await expect(importOnce(start)).resolves.toBeTruthy();
  });

  it("says when the next import is allowed even with more imports in the hour than the limit", async () => {
    // E.g. after the limit was lowered: the oldest imports must age out
    // until fewer than the limit are left.
    const extra = 2;
    await db.client.import.createMany({
      data: Array.from({ length: MAX_IMPORTS_PER_HOUR + extra }, (_, i) => ({
        userId,
        importedAt: later(i * 60_000),
        earliestSavedAt: start,
        latestSavedAt: start,
        newCount: 0,
        duplicateCount: 0,
        invalidCount: 0,
      })),
    });
    await expect(importOnce(later(10 * 60_000))).rejects.toMatchObject({
      retryAt: later(extra * 60_000 + HOUR_MS),
    });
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

describe("saveImport's limit on saves per account", () => {
  // A small limit, so the test doesn't write 30,000 saves.
  const limits = { maxSaves: 3 };

  it("allows a library of exactly the limit, counting only new saves", async () => {
    await saveImport(
      userId,
      input(post("A"), post("B")),
      start,
      db.client,
      limits,
    );
    // "A" is already there, so only "C" is new: 3 saves in all.
    await expect(
      saveImport(
        userId,
        input(post("A"), post("C")),
        later(1),
        db.client,
        limits,
      ),
    ).resolves.toMatchObject({ newCount: 1 });
    expect(await db.client.post.count({ where: { userId } })).toBe(3);
  });

  it("refuses an import that would go over the limit, and writes nothing", async () => {
    await saveImport(
      userId,
      input(post("A"), post("B")),
      start,
      db.client,
      limits,
    );
    const refused = saveImport(
      userId,
      input(post("C"), post("D")),
      later(1),
      db.client,
      limits,
    );
    await expect(refused).rejects.toBeInstanceOf(LibraryFullError);
    await expect(refused).rejects.toMatchObject({ max: 3 });
    expect(await db.client.post.count({ where: { userId } })).toBe(2);
    expect(await db.client.import.count({ where: { userId } })).toBe(1);
  });

  it("still allows a re-import that adds no saves to a library over the limit", async () => {
    await saveImport(userId, input(post("A"), post("B")), start, db.client, {
      maxSaves: 2,
    });
    // The limit is now below the library, e.g. after it was lowered.
    await expect(
      saveImport(userId, input(post("A"), post("B")), later(1), db.client, {
        maxSaves: 1,
      }),
    ).resolves.toMatchObject({ newCount: 0 });
    await expect(
      saveImport(userId, input(post("C")), later(2), db.client, {
        maxSaves: 1,
      }),
    ).rejects.toBeInstanceOf(LibraryFullError);
  });

  it("doesn't count another user's saves", async () => {
    await saveImport(
      otherUserId,
      input(post("A"), post("B"), post("C")),
      start,
      db.client,
      limits,
    );
    await expect(
      saveImport(
        userId,
        input(post("A"), post("B"), post("C")),
        start,
        db.client,
        limits,
      ),
    ).resolves.toMatchObject({ newCount: 3 });
  });
});

describe("saveImport when two imports run at once", () => {
  it("turns a real unique constraint conflict into ImportConflictError", async () => {
    // Another import adds the same save between this one's read and its
    // write, which only the unique constraint can catch.
    const racing = withPostWrites(async (tx, args) => {
      const [first] = [args.data].flat();
      await tx.post.create({ data: { ...first, id: randomUUID() } });
      return tx.post.createMany(args);
    });
    await expect(
      saveImport(userId, input(post("Same")), start, racing),
    ).rejects.toBeInstanceOf(ImportConflictError);
    expect(await db.client.post.count()).toBe(0);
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
