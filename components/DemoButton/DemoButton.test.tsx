// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { offline } from "@/test/offline";
import { DEMO_FULL } from "@/lib/demo/demo-settings";
import {
  DEMO_FAILED,
  DEMO_FULL_MESSAGE,
  DEMO_RATE_LIMITED,
  DEMO_UNEXPECTED,
} from "@/lib/sign-in-messages";

const anonymous = vi.fn();
const push = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { signIn: { anonymous } },
}));

const { DemoButton } = await import("./DemoButton");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("DemoButton when the connection drops", () => {
  it("says so, stays on the page, and the button works again", async () => {
    anonymous.mockImplementation(offline);
    render(<DemoButton />);
    fireEvent.click(screen.getByRole("button", { name: "Try the demo" }));

    expect(await screen.findByText(DEMO_FAILED)).toBeTruthy();
    const button = screen.getByRole("button", { name: "Try the demo" });
    expect(button.getAttribute("aria-busy")).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });
});

describe("DemoButton when something unexpected breaks", () => {
  it("doesn't blame the connection", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    anonymous.mockRejectedValue(new Error("A bug"));
    render(<DemoButton />);
    fireEvent.click(screen.getByRole("button", { name: "Try the demo" }));

    expect(await screen.findByText(DEMO_UNEXPECTED)).toBeTruthy();
  });
});

describe("DemoButton when a limit refuses the demo", () => {
  it("says to wait up to an hour when this IP started too many", async () => {
    anonymous.mockResolvedValue({ data: null, error: { status: 429 } });
    render(<DemoButton />);
    fireEvent.click(screen.getByRole("button", { name: "Try the demo" }));

    expect(await screen.findByText(DEMO_RATE_LIMITED)).toBeTruthy();
    expect(DEMO_RATE_LIMITED).toContain("up to an hour");
    expect(push).not.toHaveBeenCalled();
  });

  it("points to email sign-in when the demo is full", async () => {
    anonymous.mockResolvedValue({
      data: null,
      error: { status: 503, code: DEMO_FULL },
    });
    render(<DemoButton />);
    fireEvent.click(screen.getByRole("button", { name: "Try the demo" }));

    expect(await screen.findByText(DEMO_FULL_MESSAGE)).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });
});
