import { betterAuth } from "better-auth";
import { memoryAdapter, type MemoryDB } from "better-auth/adapters/memory";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  demoPlugin,
  demoRateLimitRules,
  onDemoUserCreated,
  signInLimits,
  type SignInLimits,
  sessionPrivacyHooks,
  signInCodePlugin,
  verificationCleanupHooks,
} from "./auth";
import { DEMO_FULL, DEMO_STARTS_PER_HOUR } from "./demo/demo-settings";
import { emailKey } from "./email-rate-limit";
import {
  CODE_VALID_MINUTES,
  DAILY_EMAIL_CAP,
  EMAIL_RATE_LIMITED,
  SESSION_DAYS,
} from "./sign-in-settings";

const DAY_MS = 24 * 60 * 60 * 1000;
const SECRET = "test-secret-that-is-at-least-32-chars";

// Runs the real sign-in code settings against an in-memory database.
// `limits` stand in for the per-email limit, the daily cap and the cap on
// active demos; by default every request is allowed. Rate limits only apply
// to HTTP requests (`auth.handler`), not to `auth.api` calls.
function setup(limits: Partial<SignInLimits> = {}) {
  const sent: { email: string; code: string }[] = [];
  const seeded: { id: string; createdAt: Date }[] = [];
  // Cleanups the app runs after the response; tests await them instead.
  const scheduled: Promise<unknown>[] = [];
  const memory: MemoryDB = {
    user: [],
    session: [],
    account: [],
    verification: [],
  };
  const auth = betterAuth({
    secret: SECRET,
    baseURL: "http://localhost:3000",
    database: memoryAdapter(memory),
    session: { expiresIn: (SESSION_DAYS * DAY_MS) / 1000 },
    databaseHooks: {
      ...onDemoUserCreated(async (user) => {
        seeded.push(user);
      }),
      ...sessionPrivacyHooks((task) => scheduled.push(task())),
      ...verificationCleanupHooks((task) => scheduled.push(task())),
    },
    rateLimit: { enabled: true, customRules: demoRateLimitRules },
    hooks: signInLimits(SECRET, {
      allowCode: async () => true,
      reserveEmail: async () => true,
      demoHasRoom: async () => true,
      ...limits,
    }),
    plugins: [
      signInCodePlugin((email, code) => sent.push({ email, code })),
      demoPlugin(),
    ],
  });

  async function requestCode(email: string) {
    const response = await auth.api.sendVerificationOTP({
      body: { email, type: "sign-in" },
    });
    return { response, code: sent.at(-1)!.code };
  }

  function signIn(email: string, otp: string, headers?: Headers) {
    return auth.api.signInEmailOTP({ body: { email, otp }, headers });
  }

  async function signInWithNewCode(email: string, headers?: Headers) {
    const { code } = await requestCode(email);
    return signIn(email, code, headers);
  }

  const cleanupsDone = () => Promise.all(scheduled);

  return {
    auth,
    memory,
    sent,
    seeded,
    requestCode,
    signIn,
    signInWithNewCode,
    cleanupsDone,
  };
}

const email = "user@example.com";

describe("sign-in codes", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
  afterEach(() => vi.useRealTimers());

  it("sends a 6-digit code", async () => {
    const { requestCode } = setup();
    const { code } = await requestCode(email);
    expect(code).toMatch(/^\d{6}$/);
  });

  it("signs in with the right code and creates the user", async () => {
    const { requestCode, signIn } = setup();
    const { code } = await requestCode(email);
    const result = await signIn(email, code);
    expect(result.user.email).toBe(email);
    expect(result.token).toBeTruthy();
  });

  it("stores only a hash of the code", async () => {
    const { memory, requestCode } = setup();
    const { code } = await requestCode(email);
    const stored = JSON.stringify(memory.verification);
    expect(memory.verification).toHaveLength(1);
    expect(stored).not.toContain(code);
  });

  it("rejects a wrong code", async () => {
    const { requestCode, signIn } = setup();
    const { code } = await requestCode(email);
    const wrong = code === "000000" ? "111111" : "000000";
    await expect(signIn(email, wrong)).rejects.toMatchObject({
      body: { code: "INVALID_OTP" },
    });
  });

  it("works only once", async () => {
    const { requestCode, signIn } = setup();
    const { code } = await requestCode(email);
    await signIn(email, code);
    await expect(signIn(email, code)).rejects.toMatchObject({
      body: { code: "INVALID_OTP" },
    });
  });

  it(`expires after ${CODE_VALID_MINUTES} minutes`, async () => {
    const { requestCode, signIn } = setup();
    const { code } = await requestCode(email);
    vi.setSystemTime(Date.now() + CODE_VALID_MINUTES * 60_000 + 1_000);
    await expect(signIn(email, code)).rejects.toMatchObject({
      body: { code: "OTP_EXPIRED" },
    });
  });

  it("still works just before it expires", async () => {
    const { requestCode, signIn } = setup();
    const { code } = await requestCode(email);
    vi.setSystemTime(Date.now() + CODE_VALID_MINUTES * 60_000 - 1_000);
    await expect(signIn(email, code)).resolves.toBeTruthy();
  });

  it("blocks the code after 3 wrong attempts, even if the 4th is right", async () => {
    const { requestCode, signIn } = setup();
    const { code } = await requestCode(email);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 3; i++) {
      await expect(signIn(email, wrong)).rejects.toBeTruthy();
    }
    await expect(signIn(email, code)).rejects.toMatchObject({
      body: { code: "TOO_MANY_ATTEMPTS" },
    });
  });

  it("deletes codes that expired over a day ago when a new one is requested", async () => {
    const { memory, requestCode, cleanupsDone } = setup();
    await requestCode(email);
    vi.setSystemTime(Date.now() + CODE_VALID_MINUTES * 60_000 + DAY_MS + 1_000);
    await requestCode("someone-else@example.com");
    await cleanupsDone();
    expect(memory.verification).toHaveLength(1);
    expect(memory.verification[0].identifier).toContain(
      "someone-else@example.com",
    );
  });

  it("keeps recently expired codes, so they still say they've expired", async () => {
    const { requestCode, signIn, cleanupsDone } = setup();
    const { code } = await requestCode(email);
    vi.setSystemTime(Date.now() + CODE_VALID_MINUTES * 60_000 + 1_000);
    await requestCode("someone-else@example.com");
    await cleanupsDone();
    await expect(signIn(email, code)).rejects.toMatchObject({
      body: { code: "OTP_EXPIRED" },
    });
  });

  it("keeps codes that haven't expired", async () => {
    const { memory, requestCode, cleanupsDone } = setup();
    await requestCode(email);
    vi.setSystemTime(Date.now() + CODE_VALID_MINUTES * 60_000 - 1_000);
    await requestCode("someone-else@example.com");
    await cleanupsDone();
    expect(memory.verification).toHaveLength(2);
  });

  it("gives the same response whether or not the account exists", async () => {
    const { requestCode, signIn } = setup();
    const first = await requestCode(email);
    await signIn(email, first.code);

    const existing = await requestCode(email);
    const unknown = await requestCode("someone-new@example.com");
    expect(existing.response).toEqual(unknown.response);
  });
});

describe("per-email limit on sign-in codes", () => {
  const refuseAll = async () => false;

  it("checks the limit under the email's key, not the email itself", async () => {
    const keys: string[] = [];
    const { requestCode } = setup({
      allowCode: async (key) => {
        keys.push(key);
        return true;
      },
    });
    await requestCode(email);
    await requestCode(email.toUpperCase());
    // Both spellings reach the same inbox, so they share one count.
    expect(keys).toEqual([emailKey(email, SECRET), emailKey(email, SECRET)]);
  });

  it("refuses with 429 and sends no code when the email is over the limit", async () => {
    const { auth, sent } = setup({ allowCode: refuseAll });
    await expect(
      auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } }),
    ).rejects.toMatchObject({
      statusCode: 429,
      body: { code: EMAIL_RATE_LIMITED },
    });
    expect(sent).toHaveLength(0);
  });

  it("refuses the same way whether or not the account exists", async () => {
    let allow = true;
    const { auth, signInWithNewCode } = setup({ allowCode: async () => allow });
    await signInWithNewCode(email);
    allow = false;

    const refusal = (address: string) =>
      auth.api
        .sendVerificationOTP({ body: { email: address, type: "sign-in" } })
        .catch((error: unknown) => error);
    const existing = await refusal(email);
    const unknown = await refusal("someone-new@example.com");
    expect(existing).toMatchObject({ statusCode: 429 });
    expect(unknown).toEqual(existing);
  });

  it("leaves an invalid email to Better Auth, without counting it", async () => {
    const keys: string[] = [];
    const { auth } = setup({
      allowCode: async (key) => {
        keys.push(key);
        return true;
      },
    });
    await expect(
      auth.api.sendVerificationOTP({
        body: { email: "not-an-email", type: "sign-in" },
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(keys).toHaveLength(0);
  });

  it("doesn't count an email Better Auth rejects for surrounding spaces", async () => {
    const keys: string[] = [];
    const { auth } = setup({
      allowCode: async (key) => {
        keys.push(key);
        return true;
      },
    });
    await expect(
      auth.api.sendVerificationOTP({
        body: { email: ` ${email}`, type: "sign-in" },
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(keys).toHaveLength(0);
  });
});

describe("daily cap on sign-in emails", () => {
  afterEach(() => vi.restoreAllMocks());

  const sendCode = (auth: ReturnType<typeof setup>["auth"], address: string) =>
    auth.api
      .sendVerificationOTP({ body: { email: address, type: "sign-in" } })
      .catch((error: unknown) => error);

  it("refuses with 503, sends no code and logs it when the cap is reached", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { auth, sent } = setup({ reserveEmail: async () => false });
    expect(await sendCode(auth, email)).toMatchObject({
      statusCode: 503,
      body: { code: DAILY_EMAIL_CAP },
    });
    expect(sent).toHaveLength(0);
    expect(JSON.parse(warn.mock.calls[0][0] as string)).toEqual({
      level: "warn",
      event: "auth.email_cap_reached",
    });
  });

  it("doesn't use up a place when the per-email limit already refused", async () => {
    const reserveEmail = vi.fn(async () => true);
    const { auth } = setup({ allowCode: async () => false, reserveEmail });
    expect(await sendCode(auth, email)).toMatchObject({
      body: { code: EMAIL_RATE_LIMITED },
    });
    expect(reserveEmail).not.toHaveBeenCalled();
  });

  it("sends the code when both limits allow it", async () => {
    const reserveEmail = vi.fn(async () => true);
    const { requestCode } = setup({ reserveEmail });
    await requestCode(email);
    expect(reserveEmail).toHaveBeenCalledOnce();
  });

  it("refuses the same way whether or not the account exists", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let allow = true;
    const { auth, signInWithNewCode } = setup({
      reserveEmail: async () => allow,
    });
    await signInWithNewCode(email);
    allow = false;
    const existing = await sendCode(auth, email);
    const unknown = await sendCode(auth, "someone-new@example.com");
    expect(existing).toMatchObject({ statusCode: 503 });
    expect(unknown).toEqual(existing);
  });

  it("doesn't count an invalid email", async () => {
    const reserveEmail = vi.fn(async () => true);
    const { auth } = setup({ reserveEmail });
    expect(await sendCode(auth, "not-an-email")).toMatchObject({
      statusCode: 400,
    });
    expect(reserveEmail).not.toHaveBeenCalled();
  });
});

describe("sessions", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
  afterEach(() => vi.useRealTimers());

  it("stores no IP address or browser", async () => {
    const { memory, signInWithNewCode } = setup();
    await signInWithNewCode(
      email,
      new Headers({
        "x-forwarded-for": "203.0.113.7",
        "user-agent": "Mozilla/5.0 Test",
      }),
    );
    expect(memory.session).toHaveLength(1);
    expect(memory.session[0].ipAddress).toBeNull();
    expect(memory.session[0].userAgent).toBeNull();
  });

  it(`lasts ${SESSION_DAYS} days`, async () => {
    const { memory, signInWithNewCode } = setup();
    await signInWithNewCode(email);
    const { createdAt, expiresAt } = memory.session[0];
    expect(expiresAt.getTime() - createdAt.getTime()).toBe(
      SESSION_DAYS * DAY_MS,
    );
  });

  it("deletes expired sessions when someone signs in", async () => {
    const { memory, signInWithNewCode, cleanupsDone } = setup();
    await signInWithNewCode(email);
    vi.setSystemTime(Date.now() + SESSION_DAYS * DAY_MS + 1_000);
    const later = await signInWithNewCode("someone-else@example.com");
    await cleanupsDone();
    expect(memory.session.map((session) => session.token)).toEqual([
      later.token,
    ]);
  });

  it("keeps sessions that haven't expired", async () => {
    const { memory, signInWithNewCode, cleanupsDone } = setup();
    await signInWithNewCode(email);
    vi.setSystemTime(Date.now() + SESSION_DAYS * DAY_MS - 1_000);
    await signInWithNewCode("someone-else@example.com");
    await cleanupsDone();
    expect(memory.session).toHaveLength(2);
  });
});

describe("demo sign-in", () => {
  it("creates a temporary demo user and seeds it once", async () => {
    const { auth, memory, seeded } = setup();
    const result = await auth.api.signInAnonymous();
    expect(result?.user.isAnonymous).toBe(true);
    expect(memory.user).toHaveLength(1);
    expect(seeded.map((user) => user.id)).toEqual([result?.user.id]);
  });

  it("hands the new demo user's creation time to the seed", async () => {
    const { auth, memory, seeded } = setup();
    await auth.api.signInAnonymous();
    expect(seeded[0].createdAt).toEqual(memory.user[0].createdAt);
  });

  it("gives every visitor their own demo user", async () => {
    const { auth, seeded } = setup();
    await auth.api.signInAnonymous();
    await auth.api.signInAnonymous();
    expect(new Set(seeded.map((user) => user.id)).size).toBe(2);
  });

  it("doesn't seed real users", async () => {
    const { requestCode, signIn, seeded } = setup();
    const { code } = await requestCode(email);
    await signIn(email, code);
    expect(seeded).toEqual([]);
  });

  it("deletes the demo user when the visitor signs in with email", async () => {
    const { auth, memory, requestCode } = setup();
    const demo = await auth.api.signInAnonymous({ asResponse: true });
    const cookie = demo.headers.get("set-cookie")!.split(";")[0];
    const { code } = await requestCode(email);
    await auth.api.signInEmailOTP({
      body: { email, otp: code },
      headers: new Headers({ cookie }),
    });
    expect(memory.user.map((user) => user.email)).toEqual([email]);
  });
});

describe("per-IP limit on demo starts", () => {
  // A demo start over HTTP, from the given IP address.
  const startDemo = (auth: ReturnType<typeof setup>["auth"], ip: string) =>
    auth.handler(
      new Request("http://localhost:3000/api/auth/sign-in/anonymous", {
        method: "POST",
        headers: { "x-forwarded-for": ip },
      }),
    );

  it(`allows ${DEMO_STARTS_PER_HOUR} starts an hour per IP, then refuses with 429`, async () => {
    const { auth, memory } = setup();
    for (let i = 0; i < DEMO_STARTS_PER_HOUR; i++) {
      expect((await startDemo(auth, "203.0.113.1")).status).toBe(200);
    }
    expect((await startDemo(auth, "203.0.113.1")).status).toBe(429);
    expect(memory.user).toHaveLength(DEMO_STARTS_PER_HOUR);
  });

  it("counts each IP separately", async () => {
    const { auth } = setup();
    for (let i = 0; i < DEMO_STARTS_PER_HOUR; i++) {
      await startDemo(auth, "203.0.113.1");
    }
    expect((await startDemo(auth, "203.0.113.2")).status).toBe(200);
  });

  it("allows starts again after an hour", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { auth } = setup();
      for (let i = 0; i <= DEMO_STARTS_PER_HOUR; i++) {
        await startDemo(auth, "203.0.113.1");
      }
      vi.advanceTimersByTime(60 * 60 * 1000 + 1000);
      expect((await startDemo(auth, "203.0.113.1")).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("cap on active demos", () => {
  afterEach(() => vi.restoreAllMocks());

  it("refuses with 503, creates no user and logs it when the cap is reached", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { auth, memory, seeded } = setup({ demoHasRoom: async () => false });
    expect(
      await auth.api.signInAnonymous().catch((error: unknown) => error),
    ).toMatchObject({ statusCode: 503, body: { code: DEMO_FULL } });
    expect(memory.user).toHaveLength(0);
    expect(seeded).toHaveLength(0);
    expect(JSON.parse(warn.mock.calls[0][0] as string)).toEqual({
      level: "warn",
      event: "auth.demo_cap_reached",
    });
  });

  it("starts the demo when there is room", async () => {
    const demoHasRoom = vi.fn(async () => true);
    const { auth, memory } = setup({ demoHasRoom });
    await auth.api.signInAnonymous();
    expect(demoHasRoom).toHaveBeenCalledOnce();
    expect(memory.user).toHaveLength(1);
  });

  it("isn't checked for sign-in codes", async () => {
    const demoHasRoom = vi.fn(async () => false);
    const { requestCode } = setup({ demoHasRoom });
    await requestCode(email);
    expect(demoHasRoom).not.toHaveBeenCalled();
  });
});
