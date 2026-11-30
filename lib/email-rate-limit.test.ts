import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pgliteClient } from "@/test/pglite";
import {
  consumeCodeRequest,
  deleteOldCodeRequests,
  deleteOldSignInEmails,
  emailKey,
  reserveSignInEmail,
} from "./email-rate-limit";
import {
  CODES_PER_EMAIL_PER_HOUR,
  SIGN_IN_EMAILS_PER_DAY,
} from "./sign-in-settings";

const SECRET = "test-secret-that-is-at-least-32-chars";
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const start = new Date("2026-11-30T12:00:00Z");
const later = (ms: number) => new Date(start.getTime() + ms);

describe("emailKey", () => {
  it("gives the same key whatever the case or surrounding spaces", () => {
    expect(emailKey(" Frida@Example.se ", SECRET)).toBe(
      emailKey("frida@example.se", SECRET),
    );
  });

  it("gives different keys for different emails", () => {
    expect(emailKey("a@example.se", SECRET)).not.toBe(
      emailKey("b@example.se", SECRET),
    );
  });

  it("never contains the email", () => {
    const key = emailKey("frida@example.se", SECRET);
    expect(key).not.toContain("frida");
    expect(key).not.toContain("example");
  });

  it("depends on the secret", () => {
    expect(emailKey("a@example.se", SECRET)).not.toBe(
      emailKey("a@example.se", `${SECRET}-other`),
    );
  });
});

describe("consumeCodeRequest", () => {
  let db: Awaited<ReturnType<typeof pgliteClient>>;
  const key = emailKey("a@example.se", SECRET);

  beforeAll(async () => {
    db = await pgliteClient(["20261130120000_add_email_rate_limits"]);
  });
  afterAll(() => db.close());
  beforeEach(() => db.client.emailRateLimit.deleteMany());

  async function consumeTimes(times: number, now = start) {
    const results: boolean[] = [];
    for (let i = 0; i < times; i++) {
      results.push(await consumeCodeRequest(db.client, key, now));
    }
    return results;
  }

  it(`allows ${CODES_PER_EMAIL_PER_HOUR} requests an hour, then refuses`, async () => {
    const results = await consumeTimes(CODES_PER_EMAIL_PER_HOUR + 1);
    expect(results).toEqual([
      ...Array(CODES_PER_EMAIL_PER_HOUR).fill(true),
      false,
    ]);
  });

  it("keeps refusing until the hour is over", async () => {
    await consumeTimes(CODES_PER_EMAIL_PER_HOUR);
    expect(await consumeCodeRequest(db.client, key, later(HOUR_MS - 1))).toBe(
      false,
    );
  });

  it("allows requests again once the hour is over", async () => {
    await consumeTimes(CODES_PER_EMAIL_PER_HOUR + 1);
    expect(await consumeCodeRequest(db.client, key, later(HOUR_MS))).toBe(true);
    // A new hour starts with a fresh count.
    const results = await consumeTimes(
      CODES_PER_EMAIL_PER_HOUR,
      later(HOUR_MS),
    );
    expect(results.filter(Boolean)).toHaveLength(CODES_PER_EMAIL_PER_HOUR - 1);
  });

  it("doesn't affect other emails", async () => {
    await consumeTimes(CODES_PER_EMAIL_PER_HOUR + 1);
    const other = emailKey("b@example.se", SECRET);
    expect(await consumeCodeRequest(db.client, other, start)).toBe(true);
  });

  // PGlite has one connection, so this runs the queries one after another. It
  // still catches a read-then-write in TypeScript, whose awaits would
  // interleave; the row lock that protects real parallel requests is
  // Postgres's own `ON CONFLICT DO UPDATE`.
  it("allows exactly the limit when requests are sent together", async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        consumeCodeRequest(db.client, key, start),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(CODES_PER_EMAIL_PER_HOUR);
  });

  it("stores only the key, never the email", async () => {
    await consumeCodeRequest(db.client, key, start);
    const rows = await db.client.emailRateLimit.findMany();
    expect(JSON.stringify(rows)).not.toContain("example.se");
  });
});

describe("deleteOldCodeRequests", () => {
  let db: Awaited<ReturnType<typeof pgliteClient>>;

  beforeAll(async () => {
    db = await pgliteClient(["20261130120000_add_email_rate_limits"]);
  });
  afterAll(() => db.close());

  it("deletes counts from past hours and keeps the current ones", async () => {
    await consumeCodeRequest(db.client, "old", start);
    await consumeCodeRequest(db.client, "current", later(HOUR_MS / 2));

    await deleteOldCodeRequests(db.client, later(HOUR_MS));

    const keys = (await db.client.emailRateLimit.findMany()).map((r) => r.key);
    expect(keys).toEqual(["current"]);
  });
});

describe("reserveSignInEmail", () => {
  let db: Awaited<ReturnType<typeof pgliteClient>>;

  beforeAll(async () => {
    db = await pgliteClient(["20261130150000_add_sign_in_emails"]);
  });
  afterAll(() => db.close());
  beforeEach(() => db.client.signInEmail.deleteMany());

  // Emails already sent, written directly so tests don't wait for 300
  // reservations one by one.
  const alreadySent = (count: number, sentAt: Date) =>
    db.client.signInEmail.createMany({
      data: Array.from({ length: count }, () => ({ sentAt })),
    });

  async function reserveTimes(times: number, now: Date) {
    let allowed = 0;
    for (let i = 0; i < times; i++) {
      if (await reserveSignInEmail(db.client, now)) allowed++;
    }
    return allowed;
  }

  it(`allows ${SIGN_IN_EMAILS_PER_DAY} emails a day, then refuses`, async () => {
    await alreadySent(SIGN_IN_EMAILS_PER_DAY - 1, start);
    expect(await reserveSignInEmail(db.client, start)).toBe(true);
    expect(await reserveSignInEmail(db.client, start)).toBe(false);
    expect(await db.client.signInEmail.count()).toBe(SIGN_IN_EMAILS_PER_DAY);
  });

  it("keeps refusing until 24 hours after the emails were sent", async () => {
    await alreadySent(SIGN_IN_EMAILS_PER_DAY, start);
    expect(await reserveSignInEmail(db.client, later(DAY_MS - 60_000))).toBe(
      false,
    );
    expect(await reserveSignInEmail(db.client, later(DAY_MS))).toBe(true);
  });

  it("frees only the emails that are over 24 hours old", async () => {
    const half = SIGN_IN_EMAILS_PER_DAY / 2;
    await alreadySent(half, start);
    await alreadySent(half, later(12 * HOUR_MS));
    // A fixed daily window would allow all 300 again here.
    expect(await reserveTimes(SIGN_IN_EMAILS_PER_DAY, later(DAY_MS))).toBe(
      half,
    );
  });

  // PGlite runs one transaction at a time, so this can't show that the lock
  // works; it checks the count when requests queue up. The lock is what keeps
  // real parallel requests on Postgres from both counting 299.
  it("allows only the places left when requests are sent together", async () => {
    await alreadySent(SIGN_IN_EMAILS_PER_DAY - 5, start);
    const results = await Promise.all(
      Array.from({ length: 10 }, () => reserveSignInEmail(db.client, start)),
    );
    expect(results.filter(Boolean)).toHaveLength(5);
  });
});

describe("deleteOldSignInEmails", () => {
  let db: Awaited<ReturnType<typeof pgliteClient>>;

  beforeAll(async () => {
    db = await pgliteClient(["20261130150000_add_sign_in_emails"]);
  });
  afterAll(() => db.close());

  it("deletes emails sent over 24 hours ago and keeps the recent ones", async () => {
    await db.client.signInEmail.createMany({
      data: [{ sentAt: start }, { sentAt: later(12 * HOUR_MS) }],
    });

    await deleteOldSignInEmails(db.client, later(DAY_MS));

    const sent = await db.client.signInEmail.findMany();
    expect(sent.map((row) => row.sentAt)).toEqual([later(12 * HOUR_MS)]);
  });
});
