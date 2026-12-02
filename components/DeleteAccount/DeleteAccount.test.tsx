// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DELETE_ACCOUNT_FAILED,
  DELETE_ACCOUNT_UNEXPECTED,
  SIGN_IN_AGAIN_TO_DELETE,
} from "@/lib/account-messages";
import { offline } from "@/test/offline";

const deleteUser = vi.fn();
const signOut = vi.fn();
const loadPage = vi.fn();

// A full page load, so Back can't show the deleted saves from memory.
vi.mock("@/lib/load-page", () => ({ loadPage }));
vi.mock("@/lib/auth-client", () => ({ authClient: { deleteUser, signOut } }));

const { DeleteAccount } = await import("./DeleteAccount");

beforeEach(() => {
  vi.clearAllMocks();
});

const openConfirm = () =>
  fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
const confirm = () =>
  fireEvent.click(
    screen.getByRole("button", { name: "Yes, delete everything" }),
  );

describe("DeleteAccount", () => {
  it("asks for confirmation in the page before deleting", () => {
    render(<DeleteAccount recentSignIn />);
    openConfirm();
    expect(document.activeElement).toBe(
      screen.getByText("Delete your account and all its data?"),
    );
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it("goes back without deleting on Cancel", () => {
    render(<DeleteAccount recentSignIn />);
    openConfirm();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Delete account" }),
    );
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it("deletes, then goes to the start page with the deleted message", async () => {
    deleteUser.mockResolvedValue({ data: { success: true }, error: null });
    render(<DeleteAccount recentSignIn />);
    openConfirm();
    confirm();
    expect(deleteUser).toHaveBeenCalledOnce();
    await vi.waitFor(() =>
      expect(loadPage).toHaveBeenCalledWith("/?account=deleted", {
        replace: true,
      }),
    );
  });

  it("shows that it's deleting while the request runs", () => {
    deleteUser.mockReturnValue(new Promise(() => {}));
    render(<DeleteAccount recentSignIn />);
    openConfirm();
    confirm();
    expect(
      screen
        .getByRole("button", { name: "Deleting…" })
        .getAttribute("aria-busy"),
    ).toBe("true");
    // Cancel can't interrupt a deletion that has started.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Deleting…" })).toBeTruthy();
  });

  it("explains a failed connection and lets the user try again", async () => {
    deleteUser.mockImplementation(offline);
    render(<DeleteAccount recentSignIn />);
    openConfirm();
    confirm();
    expect((await screen.findByRole("alert")).textContent).toContain(
      DELETE_ACCOUNT_FAILED,
    );
    expect(
      screen
        .getByRole("button", { name: "Yes, delete everything" })
        .getAttribute("aria-busy"),
    ).toBeNull();
    expect(loadPage).not.toHaveBeenCalled();
  });

  it("says something went wrong when the call breaks unexpectedly", async () => {
    deleteUser.mockRejectedValue(new Error("A bug"));
    render(<DeleteAccount recentSignIn />);
    openConfirm();
    confirm();
    expect((await screen.findByRole("alert")).textContent).toContain(
      DELETE_ACCOUNT_UNEXPECTED,
    );
  });

  it("asks to sign in again when the sign-in is too old", () => {
    render(<DeleteAccount recentSignIn={false} />);
    expect(screen.getByText(SIGN_IN_AGAIN_TO_DELETE)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in again" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
  });

  it("asks to sign in again when the server finds the sign-in too old", async () => {
    deleteUser.mockResolvedValue({
      data: null,
      error: { code: "SESSION_EXPIRED", status: 400 },
    });
    render(<DeleteAccount recentSignIn />);
    openConfirm();
    confirm();
    const message = await screen.findByText(SIGN_IN_AGAIN_TO_DELETE);
    expect(screen.getByRole("button", { name: "Sign in again" })).toBeTruthy();
    // The focused button is gone, so focus moves to what replaced it.
    expect(document.activeElement).toBe(message);
  });

  // E.g. after signing out in another tab: trying again can't work.
  it("asks to sign in again when the server finds no session", async () => {
    deleteUser.mockResolvedValue({
      data: null,
      error: { code: "UNAUTHORIZED", status: 401 },
    });
    render(<DeleteAccount recentSignIn />);
    openConfirm();
    confirm();
    const message = await screen.findByText(SIGN_IN_AGAIN_TO_DELETE);
    expect(document.activeElement).toBe(message);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("doesn't move focus when the page opens on signing in again", () => {
    render(<DeleteAccount recentSignIn={false} />);
    expect(document.activeElement).toBe(document.body);
  });
});
