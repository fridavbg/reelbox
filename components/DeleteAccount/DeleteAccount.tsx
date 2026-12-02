"use client";

import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/Alert/Alert";
import { Button } from "@/components/Button/Button";
import { SignOutButton } from "@/components/SignOutButton/SignOutButton";
import {
  DELETE_ACCOUNT_FAILED,
  DELETE_ACCOUNT_UNEXPECTED,
  SIGN_IN_AGAIN_TO_DELETE,
} from "@/lib/account-messages";
import { authCall } from "@/lib/auth-call";
import { authClient } from "@/lib/auth-client";
import { loadPage } from "@/lib/load-page";
import { failureMessage } from "@/lib/sign-in-messages";
import styles from "./DeleteAccount.module.scss";

// Better Auth's answer when the sign-in is too old to delete the account.
const SESSION_EXPIRED = "SESSION_EXPIRED";
// Its status when there's no session, e.g. after signing out in another tab.
const NO_SESSION = 401;

type Step = "idle" | "confirm" | "stale";

type Props = {
  /** Whether the session's sign-in is recent enough to delete the account. */
  recentSignIn: boolean;
};

/**
 * The account page's "Delete account" section. Deleting takes a second,
 * in-page confirmation; a sign-in that is too old is asked to sign in again
 * first, since Better Auth refuses then.
 *
 * @param props - Whether the sign-in is recent enough to delete.
 * @returns The section.
 */
export function DeleteAccount({ recentSignIn }: Props) {
  const [step, setStep] = useState<Step>(recentSignIn ? "idle" : "stale");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const question = useRef<HTMLParagraphElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const signInAgain = useRef<HTMLParagraphElement>(null);
  // Focus follows the step the user moved to, not the first render.
  const moved = useRef(false);

  useEffect(() => {
    if (!moved.current) return;
    if (step === "confirm") question.current?.focus();
    if (step === "idle") start.current?.focus();
    if (step === "stale") signInAgain.current?.focus();
  }, [step]);

  function goTo(next: Step) {
    moved.current = true;
    setError(undefined);
    setStep(next);
  }

  async function deleteAccount() {
    setLoading(true);
    setError(undefined);
    const { error: failed } = await authCall(() => authClient.deleteUser());
    if (!failed) {
      // A full page load, so Back can't show the deleted saves from memory,
      // replacing this page, so Back doesn't return to it either.
      loadPage("/?account=deleted", { replace: true });
      return;
    }
    setLoading(false);
    // Trying again can't work: only a new sign-in helps.
    if (failed.code === SESSION_EXPIRED || failed.status === NO_SESSION) {
      goTo("stale");
      return;
    }
    setError(
      failureMessage(failed, {
        connection: DELETE_ACCOUNT_FAILED,
        unexpected: DELETE_ACCOUNT_UNEXPECTED,
      }),
    );
  }

  return (
    <section className={styles.section} aria-labelledby="delete-account">
      <h2 id="delete-account" className={styles.heading}>
        Delete account
      </h2>
      {step === "stale" ? (
        <>
          <p ref={signInAgain} tabIndex={-1}>
            {SIGN_IN_AGAIN_TO_DELETE}
          </p>
          <SignOutButton label="Sign in again" />
        </>
      ) : (
        <>
          <p>
            Deletes your account and all your saves, tags and collections. This
            can&apos;t be undone.
          </p>
          {step === "idle" ? (
            <Button
              ref={start}
              variant="secondary"
              onClick={() => goTo("confirm")}
            >
              Delete account
            </Button>
          ) : (
            <div className={styles.confirm}>
              <p ref={question} tabIndex={-1} className={styles.question}>
                Delete your account and all its data?
              </p>
              {error && <Alert variant="error">{error}</Alert>}
              <div className={styles.buttons}>
                <Button
                  onClick={deleteAccount}
                  loading={loading}
                  loadingLabel="Deleting…"
                >
                  Yes, delete everything
                </Button>
                <Button
                  variant="text"
                  onClick={() => {
                    if (!loading) goTo("idle");
                  }}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
