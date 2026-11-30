import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { buildImport, type ImportInput } from "./build-import";
import {
  ImportConflictError,
  ImportRateLimitError,
  LibraryFullError,
} from "./import-errors";
import { MAX_IMPORTS_PER_HOUR, MAX_SAVES_PER_ACCOUNT } from "./import-settings";
import { insertInBatches } from "./insert-in-batches";

/**
 * Prisma's default of 5 seconds is too short for a first import of thousands
 * of saves, with a round trip to the database for every batch.
 */
const TRANSACTION_TIMEOUT_MS = 30_000;

const HOUR_MS = 60 * 60 * 1000;

/** The part of the Prisma client `saveImport` uses, so tests can pass their own. */
export type SaveImportClient = Pick<PrismaClient, "$transaction">;

/** Limits that tests can lower, so they don't have to write 30,000 saves. */
type ImportLimits = { maxSaves: number };

/**
 * Imports parsed saves for one user, all or nothing. One import per user runs
 * at a time, and only `MAX_IMPORTS_PER_HOUR` successful imports count per
 * hour; both are checked inside the transaction, before anything is written.
 *
 * @param userId - The signed-in user the saves belong to.
 * @param input - The cleaned export sent by the browser.
 * @param now - The import's time, also used for the hourly limit.
 * @param client - The database; tests pass their own.
 * @param limits - Tests pass lower ones.
 * @returns The counts for the import summary.
 * @throws {ImportConflictError} If another import by the user is running.
 * @throws {ImportRateLimitError} If the user has imported too often.
 * @throws {LibraryFullError} If the library would have too many saves.
 * @throws If any write fails; nothing is saved then.
 */
export async function saveImport(
  userId: string,
  input: ImportInput,
  now = new Date(),
  client: SaveImportClient = db(),
  limits: ImportLimits = { maxSaves: MAX_SAVES_PER_ACCOUNT },
) {
  try {
    return await importInTransaction(client, userId, input, now, limits);
  } catch (error) {
    // The lock should stop a second import first; the unique constraints on
    // posts and tags are the backup if it ever doesn't.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new ImportConflictError();
    }
    throw error;
  }
}

function importInTransaction(
  client: SaveImportClient,
  userId: string,
  input: ImportInput,
  now: Date,
  limits: ImportLimits,
) {
  return client.$transaction(
    async (tx) => {
      // One lock per user, held until the transaction ends. "Try" answers at
      // once instead of waiting, so a second import is refused, not queued.
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${`import:${userId}`}, 0)) AS locked`;
      if (!locked) throw new ImportConflictError();

      // Only successful imports leave a row, so failed ones don't count.
      const recent = await tx.import.findMany({
        where: {
          userId,
          importedAt: { gt: new Date(now.getTime() - HOUR_MS) },
        },
        select: { importedAt: true },
        orderBy: { importedAt: "asc" },
      });
      if (recent.length >= MAX_IMPORTS_PER_HOUR) {
        // The next import is allowed once enough of the oldest are an hour
        // old to leave fewer than the limit; usually that's the oldest one.
        const freesUp = recent[recent.length - MAX_IMPORTS_PER_HOUR];
        throw new ImportRateLimitError(
          new Date(freesUp.importedAt.getTime() + HOUR_MS),
        );
      }

      const posts = await tx.post.findMany({
        where: { userId },
        select: {
          id: true,
          shortcode: true,
          savedAt: true,
          noLongerSavedAt: true,
        },
      });
      const tags = await tx.tag.findMany({
        where: { userId },
        select: { id: true, name: true, nameKey: true },
      });
      const collections = await tx.collection.findMany({
        where: { userId },
        select: { id: true, externalId: true, name: true },
      });
      const newest = await tx.import.aggregate({
        where: { userId },
        _max: { latestSavedAt: true },
      });

      const rows = buildImport(
        userId,
        input,
        {
          posts,
          tags,
          collections,
          newestImportedSavedAt: newest._max.latestSavedAt,
        },
        now,
      );

      // Checked before any write; duplicates of saves already there aren't new.
      // An import that adds nothing always goes through, so a full library
      // can still update which saves are no longer saved.
      if (
        rows.posts.length > 0 &&
        posts.length + rows.posts.length > limits.maxSaves
      ) {
        throw new LibraryFullError(limits.maxSaves);
      }

      // Parents first, so every link points at a row that exists.
      await insertInBatches(rows.posts, (data) => tx.post.createMany({ data }));
      await insertInBatches(rows.tags, (data) => tx.tag.createMany({ data }));
      await insertInBatches(rows.collections, (data) =>
        tx.collection.createMany({ data }),
      );
      for (const { id, name } of rows.collectionRenames) {
        await tx.collection.update({ where: { id }, data: { name } });
      }
      await insertInBatches(rows.postTags, (data) =>
        tx.postTag.createMany({ data }),
      );
      await insertInBatches(rows.postCollections, (data) =>
        tx.postCollection.createMany({ data }),
      );

      // Posts the user already had. The ids come from their own library, and
      // `userId` keeps every update to it anyway. Batched, since a first
      // re-import can flag thousands of posts. Only unflagged posts: if the
      // same re-import runs twice at once, it adds no rows for the unique
      // constraints to stop, and the second must keep the first flag time.
      await insertInBatches(rows.flagPostIds, (ids) =>
        tx.post.updateMany({
          where: { id: { in: ids }, userId, noLongerSavedAt: null },
          data: { noLongerSavedAt: now },
        }),
      );
      await insertInBatches(rows.clearPostIds, (ids) =>
        tx.post.updateMany({
          where: { id: { in: ids }, userId },
          data: { noLongerSavedAt: null },
        }),
      );
      // Usually a handful: only posts saved again since the last import.
      for (const { id, savedAt } of rows.savedAtUpdates) {
        await tx.post.update({ where: { id, userId }, data: { savedAt } });
      }

      await tx.import.create({ data: rows.import });

      return rows.summary;
    },
    { timeout: TRANSACTION_TIMEOUT_MS },
  );
}
