import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_DELETED } from "@/lib/account-messages";

const getSession = vi.fn();
const redirect = vi.fn((url: string) => {
  throw new Error(`redirect to ${url}`);
});

vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/session", () => ({ getSession }));
// The form and layout have their own tests; only the message matters here.
vi.mock("@/components/SignInForm/SignInForm", () => ({
  SignInForm: () => <form />,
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
  it("confirms a deleted account", async () => {
    const html = await renderHome({ account: "deleted" });
    expect(html).toContain(ACCOUNT_DELETED);
    expect(html).toContain('role="status"');
  });

  it("says nothing about deletion otherwise", async () => {
    expect(await renderHome({})).not.toContain(ACCOUNT_DELETED);
    expect(await renderHome({ account: "other" })).not.toContain(
      ACCOUNT_DELETED,
    );
  });

  it("sends a signed-in user to their saves", async () => {
    getSession.mockResolvedValue({ user: { id: "user-1" } });
    await expect(renderHome({})).rejects.toThrow("redirect to /saves");
  });
});
