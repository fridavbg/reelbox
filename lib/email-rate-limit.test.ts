import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pgliteClient } from "@/test/pglite";
import {
  consumeCodeRequest,
  deleteOldCodeRequests,
  emailKey,
} from "./email-rate-limit";
import { CODES_PER_EMAIL_PER_HOUR } from "./sign-in-settings";

const SECRET = "test-secret-that-is-at-least-32-chars";
const HOUR_MS = 60 * 60 * 1000;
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
