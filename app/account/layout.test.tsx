import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.fn();
const redirect = vi.fn((url: string) => {
  throw new Error(`redirect to ${url}`);
});

vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/session", () => ({ getSession }));

const { default: AccountLayout } = await import("./layout");

const renderLayout = async () =>
  renderToStaticMarkup(
    await AccountLayout({
      params: Promise.resolve({}),
      children: <p>Account page</p>,
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
});

// The checks run in the layout, before the page's loading screen is sent,
// so a visitor who is redirected never sees "Loading your account…".
describe("account layout", () => {
  it("shows the page to a signed-in user", async () => {
    getSession.mockResolvedValue({ user: { id: "user-1" } });
    expect(await renderLayout()).toContain("Account page");
  });

  // A layout's errors skip its own folder's error.tsx, so the page gets the
  // failure instead and shows "We couldn't load your account".
  it("leaves a failed session lookup to the page", async () => {
    getSession.mockRejectedValue(new Error("Database unreachable"));
    expect(await renderLayout()).toContain("Account page");
  });

  it("sends a signed-out visitor to sign in", async () => {
    getSession.mockResolvedValue(null);
    await expect(renderLayout()).rejects.toThrow("redirect to /");
  });

  it("sends demo visitors to their saves", async () => {
    getSession.mockResolvedValue({ user: { id: "demo-1", isAnonymous: true } });
    await expect(renderLayout()).rejects.toThrow("redirect to /saves");
  });
});
