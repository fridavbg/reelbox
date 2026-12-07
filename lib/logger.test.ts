import { afterEach, describe, expect, it, vi } from "vitest";
import { log, startTimer, userFields } from "./logger";

/** Spies on a console method and returns the JSON objects it was given. */
function capture(method: "info" | "warn" | "error") {
  const spy = vi.spyOn(console, method).mockImplementation(() => {});
  return () => spy.mock.calls.map(([line]) => JSON.parse(line as string));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("log", () => {
  it("writes one JSON line with the level, event and fields", () => {
    const lines = capture("info");
    log.info("import.succeeded", {
      route: "/api/import",
      scope: "user",
      userId: "u1",
      durationMs: 120,
    });
    expect(lines()).toEqual([
      {
        level: "info",
        event: "import.succeeded",
        route: "/api/import",
        scope: "user",
        userId: "u1",
        durationMs: 120,
      },
    ]);
  });

  it("uses the console method that matches the level", () => {
    const warnings = capture("warn");
    const errors = capture("error");
    log.warn("auth.email_cap_reached");
    log.error("health.failed");
    expect(warnings()).toEqual([
      { level: "warn", event: "auth.email_cap_reached" },
    ]);
    expect(errors()).toEqual([{ level: "error", event: "health.failed" }]);
  });

  it("keeps a multi-line stack on one line", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    log.error("import.failed", { error: new Error("Boom") });
    expect(spy.mock.calls[0][0]).not.toContain("\n");
  });

  it("serialises an error as its name, message and stack", () => {
    const lines = capture("error");
    const error = new TypeError("Boom");
    log.error("import.failed", { error });
    expect(lines()[0].error).toEqual({
      name: "TypeError",
      message: "Boom",
      stack: error.stack,
    });
  });

  it("serialises an error's cause", () => {
    const lines = capture("error");
    const error = new Error("Outer", { cause: new RangeError("Inner") });
    log.error("import.failed", { error });
    expect(lines()[0].error.cause).toMatchObject({
      name: "RangeError",
      message: "Inner",
    });
  });

  it("keeps an error's own details, like Prisma's code and meta", () => {
    const lines = capture("error");
    const error = Object.assign(new Error("Unique constraint failed"), {
      code: "P2002",
      meta: { target: ["user_id", "shortcode"] },
    });
    log.error("import.failed", { error });
    expect(lines()[0].error).toMatchObject({
      code: "P2002",
      meta: { target: ["user_id", "shortcode"] },
    });
  });

  it("still drops sensitive details on an error", () => {
    const lines = capture("error");
    const error = Object.assign(new Error("Boom"), {
      headers: { cookie: "session" },
      token: "abc",
    });
    log.error("test", { error });
    expect(lines()[0].error).not.toHaveProperty("headers");
    expect(lines()[0].error).not.toHaveProperty("token");
  });

  it("never lets the fields change the level or event", () => {
    const lines = capture("error");
    log.error("import.failed", { level: "info", event: "other" });
    expect(lines()[0]).toMatchObject({
      level: "error",
      event: "import.failed",
    });
  });

  it("never throws, even when a field can't be read", () => {
    const lines = capture("error");
    const broken = {
      get value() {
        throw new Error("getter failed");
      },
    };
    expect(() => log.error("import.failed", { broken })).not.toThrow();
    expect(lines()[0]).toMatchObject({
      level: "error",
      event: "log.failed",
      original: "import.failed",
    });
  });

  it("logs a thrown value that isn't an Error as is", () => {
    const lines = capture("error");
    log.error("import.failed", { error: "plain text" });
    expect(lines()[0].error).toBe("plain text");
  });
});

describe("log: personal data", () => {
  it.each([
    "email",
    "userEmail",
    "code",
    "otp",
    "token",
    "accessToken",
    "cookie",
    "headers",
    "password",
    "secret",
    "emails",
    "tokens",
    "sessionToken",
    "passwordHash",
    "secretKey",
    "apiKey",
    "api_key",
    "key",
    "set-cookie",
    "setCookie",
  ])("never writes a field named %s", (key) => {
    const lines = capture("info");
    log.info("test", { [key]: "value", nested: { [key]: "value" } });
    expect(lines()[0]).toEqual({ level: "info", event: "test", nested: {} });
  });

  it("keeps fields that only contain a sensitive word, like errorCode", () => {
    const lines = capture("info");
    log.info("test", { errorCode: "P2002" });
    expect(lines()[0].errorCode).toBe("P2002");
  });

  it("replaces a value that looks like an email address", () => {
    const lines = capture("info");
    log.info("test", {
      note: "sent to anna.svensson@example.com today",
      list: ["bo@example.se"],
    });
    expect(lines()[0].note).toBe("sent to [email] today");
    expect(lines()[0].list).toEqual(["[email]"]);
  });

  it("replaces an email address in an error's message and stack", () => {
    const line = vi.spyOn(console, "error").mockImplementation(() => {});
    log.error("test", {
      error: new Error("Unique constraint failed: anna@example.com"),
    });
    const written = line.mock.calls[0][0] as string;
    expect(written).not.toContain("anna@example.com");
    expect(JSON.parse(written).error.message).toBe(
      "Unique constraint failed: [email]",
    );
  });

  it("replaces a URL-encoded email address", () => {
    const lines = capture("info");
    log.info("test", { url: "/api?email=anna%40example.com&x=1" });
    expect(lines()[0].url).toBe("/api?email=[email]&x=1");
  });

  it("stays fast on a long text without spaces", () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const text = `${"a".repeat(40_000)}@${"b".repeat(40_000)}`;
    const start = performance.now();
    log.info("test", { text });
    expect(performance.now() - start).toBeLessThan(200);
  });

  it("survives an object that refers to itself", () => {
    const lines = capture("info");
    const loop: Record<string, unknown> = { name: "loop" };
    loop.self = loop;
    log.info("test", { loop });
    expect(lines()[0].loop).toEqual({ name: "loop", self: "[circular]" });
  });
});

describe("userFields", () => {
  it("marks a demo user as demo, with the user ID", () => {
    expect(userFields({ id: "u1", isAnonymous: true })).toEqual({
      scope: "demo",
      userId: "u1",
    });
  });

  it("marks a signed-in user as user, with the user ID", () => {
    expect(userFields({ id: "u2", isAnonymous: null })).toEqual({
      scope: "user",
      userId: "u2",
    });
  });

  it("marks a request without a user as anonymous", () => {
    expect(userFields(null)).toEqual({ scope: "anonymous" });
  });
});

describe("startTimer", () => {
  it("returns the whole milliseconds since it started", () => {
    vi.spyOn(performance, "now").mockReturnValueOnce(1000);
    const elapsed = startTimer();
    vi.spyOn(performance, "now").mockReturnValueOnce(1250.6);
    expect(elapsed()).toBe(251);
  });
});
