import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.fn();
const redirect = vi.fn((url: string) => {
  throw new Error(`redirect to ${url}`);
});

vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/session", () => ({ getSession }));
// The form and layout have their own tests; only the message matters here.
vi.mock("@/components/SignInForm/SignInForm", () => ({
  SignInForm: ({ accountDeleted }: { accountDeleted?: boolean }) => (
    <form data-account-deleted={accountDeleted ? "yes" : "no"} />
  ),
}));
vi.mock("@/components/Layout/Layout", () => ({
  Layout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const { default: Home } = await import("./page");

const renderHome = async (search: Record<string, string>) =>
  renderToStaticMarkup(
    await Home({
      params: Promise.resolve({}),
      searchParams: Promise.resolve(search),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue(null);
});

describe("start page", () => {
  it("tells the sign-in form that an account was deleted", async () => {
    const html = await renderHome({ account: "deleted" });
    expect(html).toContain('data-account-deleted="yes"');
  });

  it("doesn't otherwise", async () => {
    expect(await renderHome({})).toContain('data-account-deleted="no"');
    expect(await renderHome({ account: "other" })).toContain(
      'data-account-deleted="no"',
    );
  });

  it("sends a signed-in user to their saves", async () => {
    getSession.mockResolvedValue({ user: { id: "user-1" } });
    await expect(renderHome({})).rejects.toThrow("redirect to /saves");
  });
});
