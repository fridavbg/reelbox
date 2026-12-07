import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
const serverEnvMock = vi.fn();

vi.mock("@/lib/db", () => ({ db: () => ({ $queryRaw: queryMock }) }));
vi.mock("@/lib/env", () => ({ serverEnv: serverEnvMock }));

const { GET } = await import("./route");

const TOKEN = "a-test-secret";

/** A request to the health check, with the token header if given. */
const request = (token?: string) =>
  new Request("http://localhost/api/health", {
    headers: token ? { "x-health-check-token": token } : {},
  });

describe("GET /api/health", () => {
  beforeEach(() => {
    queryMock.mockReset().mockResolvedValue([]);
    serverEnvMock.mockReturnValue({ HEALTH_CHECK_TOKEN: TOKEN });
  });

  it("answers without a query when no token is sent", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
    expect(queryMock).not.toHaveBeenCalled();
  });

  // A different length is refused before the comparison; the same length
  // needs the comparison itself.
  it.each([
    ["a different length", "wrong-secret"],
    ["the same length", "b-test-secret"],
  ])(
    "answers without a query when the token is wrong, with %s",
    async (_length, token) => {
      const response = await GET(request(token));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: "ok" });
      expect(queryMock).not.toHaveBeenCalled();
    },
  );

  it("never queries when no token is set on the server", async () => {
    serverEnvMock.mockReturnValue({});
    const response = await GET(request(TOKEN));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("checks the database when the token is right", async () => {
    const response = await GET(request(TOKEN));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok", database: "ok" });
    expect(queryMock).toHaveBeenCalledOnce();
  });

  it("answers 503 when the database can't be reached", async () => {
    queryMock.mockRejectedValue(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await GET(request(TOKEN));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      status: "error",
      database: "unreachable",
    });
  });

  it("logs a failure without a user, with the route and error", async () => {
    queryMock.mockRejectedValue(new Error("down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await GET(request(TOKEN));
    expect(JSON.parse(error.mock.calls[0][0] as string)).toMatchObject({
      level: "error",
      event: "health.failed",
      route: "/api/health",
      scope: "anonymous",
      error: { message: "down" },
    });
  });

  it("answers 503 when the environment variables are invalid", async () => {
    serverEnvMock.mockImplementation(() => {
      throw new Error("Invalid environment variables: DATABASE_URL");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await GET(request(TOKEN));
    expect(response.status).toBe(503);
    expect(queryMock).not.toHaveBeenCalled();
  });
});
