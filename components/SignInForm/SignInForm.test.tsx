// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_DELETED } from "@/lib/account-messages";
import { offline } from "@/test/offline";
import {
  DAILY_CAP_MESSAGE,
  EMAIL_RATE_LIMITED_MESSAGE,
  SEND_FAILED,
  SEND_UNEXPECTED,
  SIGN_IN_CONNECTION_FAILED,
} from "@/lib/sign-in-messages";
import { DAILY_EMAIL_CAP, EMAIL_RATE_LIMITED } from "@/lib/sign-in-settings";

const sendVerificationOtp = vi.fn();
const signInEmailOtp = vi.fn();
const push = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    emailOtp: { sendVerificationOtp },
    signIn: { emailOtp: signInEmailOtp, anonymous: vi.fn() },
  },
}));

const { SignInForm } = await import("./SignInForm");

/** Fills in the email and sends the code; the code step shows after. */
async function sendCode() {
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "you@example.com" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }));
}

/** Types a code and submits it. */
function submitCode(code = "123456") {
  fireEvent.change(screen.getByLabelText("Sign-in code"), {
    target: { value: code },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  sendVerificationOtp.mockResolvedValue({ data: {}, error: null });
});

describe("SignInForm when the connection drops", () => {
  it("says so when the code can't be sent, and the button works again", async () => {
    sendVerificationOtp.mockImplementation(offline);
    render(<SignInForm />);
    await sendCode();
    expect(await screen.findByText(SEND_FAILED)).toBeTruthy();
    const button = screen.getByRole("button", { name: "Send sign-in code" });
    expect(button.getAttribute("aria-busy")).toBeNull();
  });

  it("says so when signing in with the code fails, and keeps the attempts", async () => {
    signInEmailOtp.mockImplementationOnce(offline);
    render(<SignInForm />);
    await sendCode();
    await screen.findByLabelText("Sign-in code");

    submitCode();
    expect(await screen.findByText(SIGN_IN_CONNECTION_FAILED)).toBeTruthy();
    const button = screen.getByRole("button", { name: "Sign in" });
    expect(button.getAttribute("aria-busy")).toBeNull();

    // A lost connection isn't a wrong guess: all 3 attempts are left.
    signInEmailOtp.mockResolvedValueOnce({
      data: null,
      error: { code: "INVALID_OTP", status: 400 },
    });
    submitCode();
    expect(await screen.findByText(/You have 2 attempts left/)).toBeTruthy();
  });

  it("says so when a new code can't be sent", async () => {
    render(<SignInForm />);
    await sendCode();
    await screen.findByLabelText("Sign-in code");

    sendVerificationOtp.mockImplementation(offline);
    fireEvent.click(screen.getByRole("button", { name: "Send a new code" }));
    expect(await screen.findByText(SEND_FAILED)).toBeTruthy();
    const button = screen.getByRole("button", { name: "Send a new code" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("SignInForm when something unexpected breaks", () => {
  it("doesn't blame the connection when the code can't be sent", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    sendVerificationOtp.mockRejectedValue(new Error("A bug"));
    render(<SignInForm />);
    await sendCode();
    expect(await screen.findByText(SEND_UNEXPECTED)).toBeTruthy();
  });
});

describe("SignInForm when a limit refuses the code", () => {
  it("says the daily cap isn't the user's fault and offers the demo", async () => {
    sendVerificationOtp.mockResolvedValue({
      data: null,
      error: { code: DAILY_EMAIL_CAP, status: 503 },
    });
    render(<SignInForm />);
    await sendCode();
    expect(await screen.findByText(DAILY_CAP_MESSAGE)).toBeTruthy();
    // The form stays on the email step, where the demo the message points to
    // is; the code step has no demo button.
    expect(screen.queryByLabelText("Sign-in code")).toBeNull();
    expect(screen.getByRole("button", { name: /demo/i })).toBeTruthy();
  });

  it("says how long the per-email limit lasts when a new code is refused", async () => {
    render(<SignInForm />);
    await sendCode();
    await screen.findByLabelText("Sign-in code");

    sendVerificationOtp.mockResolvedValue({
      data: null,
      error: { code: EMAIL_RATE_LIMITED, status: 429 },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send a new code" }));
    expect(await screen.findByText(EMAIL_RATE_LIMITED_MESSAGE)).toBeTruthy();
  });
});

describe("SignInForm after deleting an account", () => {
  // In the server's HTML, so it's there as soon as the page loads, as a
  // status message a screen reader reads with the page.
  it("confirms the deletion in the page as it loads", () => {
    const html = renderToString(<SignInForm accountDeleted />);
    expect(html).toMatch(new RegExp(`role="status"[^]*${ACCOUNT_DELETED}`));
  });

  it("takes ?account=deleted out of the address bar, so a reload doesn't repeat it", async () => {
    const replaceState = vi.spyOn(window.history, "replaceState");
    render(<SignInForm accountDeleted />);
    await screen.findByText(ACCOUNT_DELETED);
    expect(replaceState).toHaveBeenCalledWith(window.history.state, "", "/");
    replaceState.mockRestore();
  });

  it("drops the message once the code is sent, also after changing the email", async () => {
    render(<SignInForm accountDeleted />);
    await screen.findByText(ACCOUNT_DELETED);
    await sendCode();
    await screen.findByLabelText("Sign-in code");
    expect(screen.queryByText(ACCOUNT_DELETED)).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: /use a different email/i }),
    );
    await screen.findByLabelText("Email");
    expect(screen.queryByText(ACCOUNT_DELETED)).toBeNull();
  });

  it("says nothing about deletion otherwise", () => {
    render(<SignInForm />);
    expect(screen.queryByText(ACCOUNT_DELETED)).toBeNull();
  });
});
