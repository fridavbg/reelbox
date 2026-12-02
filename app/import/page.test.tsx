import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/import",
}));
vi.mock("@/lib/auth-client", () => ({ authClient: {} }));
vi.mock("@/lib/session", () => ({ requireUser }));
// The forms have their own tests; only the page around them matters here.
vi.mock("@/components/ImportForm/ImportForm", () => ({
  ImportForm: () => <form />,
}));
vi.mock("@/components/DemoImport/DemoImport", () => ({
  DemoImport: () => <section />,
}));

const { default: ImportPage } = await import("./page");

beforeEach(() => {
  vi.clearAllMocks();
});

const backLink = /<a[^>]*href="\/saves"[^>]*>← Back to saves<\/a>/;

describe("import page", () => {
  it("links back to the saves", async () => {
    requireUser.mockResolvedValue({ id: "user-1", createdAt: new Date() });
    expect(renderToStaticMarkup(await ImportPage())).toMatch(backLink);
  });

  it("links demo visitors back to the saves too", async () => {
    requireUser.mockResolvedValue({
      id: "demo-1",
      isAnonymous: true,
      createdAt: new Date(),
    });
    expect(renderToStaticMarkup(await ImportPage())).toMatch(backLink);
  });
});
