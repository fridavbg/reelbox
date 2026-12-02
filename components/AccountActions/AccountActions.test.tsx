import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/auth-client", () => ({ authClient: {} }));

const { AccountActions } = await import("./AccountActions");

describe("AccountActions", () => {
  it("links real users to the import and their account", () => {
    const html = renderToStaticMarkup(<AccountActions demo={false} />);
    expect(html).toMatch(/<a[^>]*href="\/import"[^>]*>Import<\/a>/);
    expect(html).toMatch(/<a[^>]*href="\/account"[^>]*>Account<\/a>/);
  });

  it("lets real users sign out from the header", () => {
    const html = renderToStaticMarkup(<AccountActions demo={false} />);
    expect(html).toContain(">Sign out</button>");
  });

  it("links demo users to the import too, where they can try the sample", () => {
    const html = renderToStaticMarkup(<AccountActions demo />);
    expect(html).toMatch(/<a[^>]*href="\/import"[^>]*>Import<\/a>/);
    expect(html).toContain("Leave demo");
  });

  it("has no account link for demo users, who leave the demo instead", () => {
    const html = renderToStaticMarkup(<AccountActions demo />);
    expect(html).not.toContain('href="/account"');
  });
});
