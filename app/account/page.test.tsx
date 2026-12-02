import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RECENT_SIGN_IN_HOURS } from "@/lib/sign-in-settings";

const getSession = vi.fn();
const redirect = vi.fn((url: string) => {
  throw new Error(`redirect to ${url}`);
});

vi.mock("next/navigation", () => ({
  redirect,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth-client", () => ({ authClient: {} }));
vi.mock("@/lib/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session")>()),
  getSession,
}));
// The layout has its own tests; the header's actions are rendered as given.
vi.mock("@/components/Layout/Layout", () => ({
  Layout: ({
    children,
    actions,
  }: {
    children: React.ReactNode;
    actions?: React.ReactNode;
  }) => (
    <>
      <nav>{actions}</nav>
      <main>{children}</main>
    </>
  ),
}));

const { default: AccountPage } = await import("./page");

const HOUR_MS = 60 * 60 * 1000;
const session = (hoursAgo: number, user: object = {}) => ({
  user: { id: "user-1", email: "user@example.com", ...user },
  session: { createdAt: new Date(Date.now() - hoursAgo * HOUR_MS) },
});
const renderPage = async () => renderToStaticMarkup(await AccountPage());
const main = (html: string) => html.split("<main>")[1];

beforeEach(() => {
  vi.clearAllMocks();
});

describe("account page", () => {
  it("shows who is signed in, and Delete account", async () => {
    getSession.mockResolvedValue(session(1));
    const html = main(await renderPage());
    expect(html).toContain("user@example.com");
    expect(html).toContain(">Delete account</button>");
  });

  it("links back to the saves", async () => {
    getSession.mockResolvedValue(session(1));
    const html = main(await renderPage());
    expect(html).toMatch(/<a[^>]*href="\/saves"[^>]*>← Back to saves<\/a>/);
  });

  it("asks for a new sign-in before deleting when the sign-in is old", async () => {
    getSession.mockResolvedValue(session(RECENT_SIGN_IN_HOURS));
    const html = main(await renderPage());
    expect(html).toContain(">Sign in again</button>");
    expect(html).not.toContain(">Delete account</button>");
  });

  it("has the header's Import, Account and Sign out", async () => {
    getSession.mockResolvedValue(session(1));
    const nav = (await renderPage()).split("<main>")[0];
    expect(nav).toContain('href="/import"');
    expect(nav).toContain('href="/account"');
    expect(nav).toContain(">Sign out</button>");
  });

  it("sends a signed-out visitor to sign in", async () => {
    getSession.mockResolvedValue(null);
    await expect(renderPage()).rejects.toThrow("redirect to /");
  });

  it("sends demo visitors to their saves", async () => {
    getSession.mockResolvedValue(session(1, { isAnonymous: true }));
    await expect(renderPage()).rejects.toThrow("redirect to /saves");
  });
});
