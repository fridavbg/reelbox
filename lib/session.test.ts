import { beforeEach, describe, expect, it, vi } from "vitest";
import { RECENT_SIGN_IN_HOURS } from "./sign-in-settings";

const getSessionMock = vi.fn();

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("./auth", () => ({
  auth: () => ({ api: { getSession: getSessionMock } }),
}));

const { isRecentSignIn, requireApiUser } = await import("./session");

describe("requireApiUser", () => {
  beforeEach(() => getSessionMock.mockReset());

  it("answers 401 without a valid session", async () => {
    getSessionMock.mockResolvedValue(null);
    const { user, response } = await requireApiUser();
    expect(user).toBeUndefined();
    expect(response?.status).toBe(401);
    expect(await response?.json()).toEqual({ error: "Sign in to continue." });
  });

  it("returns the user with a valid session", async () => {
    const signedIn = { id: "user-1", email: "user@example.com" };
    getSessionMock.mockResolvedValue({ user: signedIn, session: {} });
    const { user, response } = await requireApiUser();
    expect(response).toBeUndefined();
    expect(user).toEqual(signedIn);
  });
});

describe("isRecentSignIn", () => {
  const signedIn = new Date("2026-12-01T12:00:00Z");
  const hoursLater = (hours: number) =>
    new Date(signedIn.getTime() + hours * 60 * 60 * 1000);

  it(`is recent until ${RECENT_SIGN_IN_HOURS} hours have passed`, () => {
    expect(isRecentSignIn(signedIn, signedIn)).toBe(true);
    expect(
      isRecentSignIn(signedIn, hoursLater(RECENT_SIGN_IN_HOURS - 0.01)),
    ).toBe(true);
  });

  // The same rule Better Auth checks on deletion, so the page never offers
  // a delete the server would refuse.
  it(`isn't recent from ${RECENT_SIGN_IN_HOURS} hours on`, () => {
    expect(isRecentSignIn(signedIn, hoursLater(RECENT_SIGN_IN_HOURS))).toBe(
      false,
    );
  });
});
