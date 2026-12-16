import { db } from "@/lib/db";
import { DEMO_LIFETIME_HOURS } from "./demo-settings";
import { buildDemoData } from "./sample-data";

/**
 * `DEMO_LIFETIME_HOURS` before `now`: demo users created before it have
 * expired, those created at or after it are still active.
 */
function demoCutoff(now: Date) {
  return new Date(now.getTime() - DEMO_LIFETIME_HOURS * 3600_000);
}

// Demo users old enough to delete. `isAnonymous: true` is what keeps this
// from ever touching a real account.
export function expiredDemoUsersFilter(now: Date) {
  return { isAnonymous: true, createdAt: { lt: demoCutoff(now) } } as const;
}

/**
 * Demo users that haven't expired yet. Expired ones still count as gone
 * before the cleanup deletes them.
 */
export function activeDemoUsersFilter(now: Date) {
  return { isAnonymous: true, createdAt: { gte: demoCutoff(now) } } as const;
}

/**
 * Counts the demo users that haven't expired, for the cap on active demos.
 *
 * @param now - The current time; a parameter so tests can fix it.
 * @returns How many demo users were created in the last `DEMO_LIFETIME_HOURS`.
 */
export function countActiveDemoUsers(now = new Date()) {
  return db().user.count({ where: activeDemoUsersFilter(now) });
}

// Gives a new demo user their own copy of the sample saves, all or nothing.
export async function seedDemoUser(userId: string, now = new Date()) {
  const rows = buildDemoData(userId, now);
  await db().$transaction([
    db().tag.createMany({ data: rows.tags }),
    db().collection.createMany({ data: rows.collections }),
    db().post.createMany({ data: rows.posts }),
    db().postTag.createMany({ data: rows.postTags }),
    db().postCollection.createMany({ data: rows.postCollections }),
    db().import.createMany({ data: rows.imports }),
  ]);
}

// Their saves, tags, collections, imports and sessions are deleted with them.
export async function deleteExpiredDemoUsers(now = new Date()) {
  const { count } = await db().user.deleteMany({
    where: expiredDemoUsersFilter(now),
  });
  return count;
}
