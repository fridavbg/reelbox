import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { allMigrations, pgliteClient } from "@/test/pglite";
import {
  deleteAccountSettings,
  deletedUserCodeHooks,
  sessionSettings,
  signInCodePlugin,
} from "./auth";
import { buildDemoData } from "./demo/sample-data";
import { RECENT_SIGN_IN_HOURS } from "./sign-in-settings";

const SECRET = "test-secret-that-is-at-least-32-chars";
const HOUR_MS = 60 * 60 * 1000;

let db: Awaited<ReturnType<typeof pgliteClient>>;

beforeAll(async () => {
  db = await pgliteClient(allMigrations());
});
afterAll(() => db.close());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  await db.client.user.deleteMany();
});
afterEach(() => vi.useRealTimers());

// The app's real session and account settings and deletion hooks, on a real
// Postgres schema, so the database's cascades are part of what's tested. Not
// the whole app config, which also needs the environment and sends email.
function setup() {
  const codes = new Map<string, string>();
  const auth = betterAuth({
    secret: SECRET,
    baseURL: "http://localhost:3000",
    database: prismaAdapter(db.client, { provider: "postgresql" }),
    advanced: { database: { generateId: "uuid" } },
    session: sessionSettings,
    user: deleteAccountSettings,
    databaseHooks: deletedUserCodeHooks(),
    plugins: [signInCodePlugin((email, code) => codes.set(email, code))],
  });

  // Signs in with a fresh code and gives the user a full library.
  async function signUp(email: string) {
    await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    const { headers, response } = await auth.api.signInEmailOTP({
      body: { email, otp: codes.get(email)! },
      returnHeaders: true,
    });
    const userId = response.user.id;
    const rows = buildDemoData(userId, new Date());
    await db.client.tag.createMany({ data: rows.tags });
    await db.client.collection.createMany({ data: rows.collections });
    await db.client.post.createMany({ data: rows.posts });
    await db.client.postTag.createMany({ data: rows.postTags });
    await db.client.postCollection.createMany({ data: rows.postCollections });
    await db.client.import.createMany({ data: rows.imports });
    await db.client.ignoredSuggestion.create({
      data: { userId, postId: rows.posts[0].id, nameKey: "travel" },
    });
    // Code sign-in makes no account row, but Better Auth keeps one per
    // sign-in method, so the test has one to be sure they go too.
    await db.client.account.create({
      data: { userId, accountId: userId, providerId: "credential" },
    });
    // A code requested again, e.g. on another device, and never used.
    await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    // The session cookie, as the browser would send it back.
    const cookie = headers.get("set-cookie")!.split(";")[0];
    return { userId, email, headers: new Headers({ cookie }) };
  }

  return { auth, signUp };
}

// Every row in the database that belongs to the user.
async function rowsOf({ userId, email }: { userId: string; email: string }) {
  const { client } = db;
  const byUser = { where: { userId } };
  return {
    users: await client.user.count({ where: { id: userId } }),
    sessions: await client.session.count(byUser),
    accounts: await client.account.count(byUser),
    posts: await client.post.count(byUser),
    tags: await client.tag.count(byUser),
    collections: await client.collection.count(byUser),
    postTags: await client.postTag.count({ where: { tag: { userId } } }),
    postCollections: await client.postCollection.count({
      where: { collection: { userId } },
    }),
    ignoredSuggestions: await client.ignoredSuggestion.count(byUser),
    imports: await client.import.count(byUser),
    // Not linked to the user: Better Auth stores codes by email.
    signInCodes: await client.verification.count({
      where: { identifier: { endsWith: `-otp-${email}` } },
    }),
  };
}

describe("deleting an account", () => {
  it("deletes the user and every row of theirs, and nobody else's", async () => {
    const { auth, signUp } = setup();
    const user = await signUp("user@example.com");
    const other = await signUp("other@example.com");
    const otherBefore = await rowsOf(other);

    const result = await auth.api.deleteUser({
      body: {},
      headers: user.headers,
    });

    expect(result).toEqual({ success: true, message: "User deleted" });
    // Compared as objects, so a failure names the table.
    const left = await rowsOf(user);
    expect(left).toEqual(
      Object.fromEntries(Object.keys(left).map((table) => [table, 0])),
    );
    expect(await rowsOf(other)).toEqual(otherBefore);
    // Guards the check above: the other user really has rows of each kind.
    expect(
      Object.entries(otherBefore).filter(([, count]) => count === 0),
    ).toEqual([]);
  });

  it("ends the session: the cookie no longer signs anyone in", async () => {
    const { auth, signUp } = setup();
    const user = await signUp("user@example.com");
    await auth.api.deleteUser({ body: {}, headers: user.headers });
    expect(await auth.api.getSession({ headers: user.headers })).toBeNull();
  });

  it(`refuses when the sign-in is ${RECENT_SIGN_IN_HOURS} hours old, and keeps everything`, async () => {
    const { auth, signUp } = setup();
    const user = await signUp("user@example.com");
    const before = await rowsOf(user);
    vi.setSystemTime(Date.now() + RECENT_SIGN_IN_HOURS * HOUR_MS);

    await expect(
      auth.api.deleteUser({ body: {}, headers: user.headers }),
    ).rejects.toMatchObject({ body: { code: "SESSION_EXPIRED" } });
    expect(await rowsOf(user)).toEqual(before);
  });

  it("allows it just before the sign-in gets too old", async () => {
    const { auth, signUp } = setup();
    const user = await signUp("user@example.com");
    vi.setSystemTime(Date.now() + RECENT_SIGN_IN_HOURS * HOUR_MS - 1_000);

    await expect(
      auth.api.deleteUser({ body: {}, headers: user.headers }),
    ).resolves.toMatchObject({ success: true });
  });
});
