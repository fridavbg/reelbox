import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequestError } from "./instrumentation";

type Context = Parameters<typeof onRequestError>[2];

const request = {
  path: "/saves/abc?ref=anna@example.com",
  method: "POST",
  headers: { cookie: "better-auth.session_token=secret-session" },
};
const context = {
  routerKind: "App Router",
  routePath: "/saves/[id]",
  routeType: "action",
  renderSource: "react-server-components",
  revalidateReason: undefined,
} satisfies Context;

afterEach(() => vi.restoreAllMocks());

describe("onRequestError", () => {
  it("logs the route pattern, kind of request and error", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = Object.assign(new Error("Boom"), { digest: "123" });
    await onRequestError(error, request, context);
    expect(JSON.parse(spy.mock.calls[0][0] as string)).toMatchObject({
      level: "error",
      event: "request.unhandled_error",
      route: "/saves/[id]",
      routeType: "action",
      method: "POST",
      digest: "123",
      error: { name: "Error", message: "Boom" },
    });
  });

  it("never logs the request's path, query or headers", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await onRequestError(new Error("Boom"), request, context);
    const written = spy.mock.calls[0][0] as string;
    expect(written).not.toContain("secret-session");
    expect(written).not.toContain("/saves/abc");
    expect(written).not.toContain("ref=");
  });

  it("logs a thrown value that isn't an Error, without a digest", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await onRequestError("plain text", request, context);
    const line = JSON.parse(spy.mock.calls[0][0] as string);
    expect(line.error).toBe("plain text");
    expect(line).not.toHaveProperty("digest");
  });
});
