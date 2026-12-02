"use client";

import { useRouter } from "next/navigation";
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { Alert } from "@/components/Alert/Alert";
import { Button } from "@/components/Button/Button";
import { DemoButton } from "@/components/DemoButton/DemoButton";
import { TextInput } from "@/components/TextInput/TextInput";
import { authCall } from "@/lib/auth-call";
import { authClient } from "@/lib/auth-client";
import {
  SEND_FAILED,
  SEND_UNEXPECTED,
  codeError,
  emailError,
  failureMessage,
  signInErrorMessage,
} from "@/lib/sign-in-messages";
import { ALLOWED_ATTEMPTS, CODE_VALID_MINUTES } from "@/lib/sign-in-settings";
import { ACCOUNT_DELETED } from "@/lib/account-messages";
import styles from "./SignInForm.module.scss";

type Step = "email" | "code";

// Nothing to subscribe to: `useSyncExternalStore` is only used to tell the
// server render and hydration apart from the hydrated page.
const noSubscription = () => () => {};

type Props = {
  /** The user just deleted their account (`/?account=deleted`). */
  accountDeleted?: boolean;
};

/**
 * Sign-in with an email code, in two steps: the email, then the code. After
 * deleting an account, the email step confirms it until the code is sent.
 *
 * @param props - Whether the user just deleted their account.
 * @returns The form.
 */
export function SignInForm({ accountDeleted = false }: Props) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("email");
  // False in the server's HTML, true once hydrated: the message is filled
  // into a live region that is already on the page, so screen readers
  // announce it. Deleting ends with a full page load, so this page hydrates.
  const hydrated = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  // Once the code is sent, it's about the new sign-in, not the old account.
  const [deletedDone, setDeletedDone] = useState(false);

  useEffect(() => {
    if (!accountDeleted) return;
    // So a reload or bookmark doesn't say "deleted" again.
    window.history.replaceState(window.history.state, "", "/");
  }, [accountDeleted]);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [loading, setLoading] = useState(false);
  // Shown to the user; the server enforces the real limit.
  const [attemptsLeft, setAttemptsLeft] = useState(ALLOWED_ATTEMPTS);

  async function sendCode(): Promise<boolean> {
    const { error: sendError } = await authCall(() =>
      authClient.emailOtp.sendVerificationOtp({
        email: email.trim(),
        type: "sign-in",
      }),
    );
    if (sendError) {
      setError(
        failureMessage(sendError, {
          connection: SEND_FAILED,
          unexpected: SEND_UNEXPECTED,
        }),
      );
      return false;
    }
    setAttemptsLeft(ALLOWED_ATTEMPTS);
    setCode("");
    return true;
  }

  async function handleEmailSubmit(event: FormEvent) {
    event.preventDefault();
    const invalid = emailError(email);
    setError(invalid);
    if (invalid) return;

    setLoading(true);
    if (await sendCode()) {
      setNotice(undefined);
      setDeletedDone(true);
      setStep("code");
    }
    setLoading(false);
  }

  async function handleCodeSubmit(event: FormEvent) {
    event.preventDefault();
    const invalid = codeError(code);
    setError(invalid);
    if (invalid) return;

    setLoading(true);
    const { error: signInError } = await authCall(() =>
      authClient.signIn.emailOtp({ email: email.trim(), otp: code.trim() }),
    );
    if (!signInError) {
      router.push("/saves");
      return;
    }
    const left =
      signInError.code === "INVALID_OTP" ? attemptsLeft - 1 : attemptsLeft;
    setAttemptsLeft(left);
    setError(signInErrorMessage(signInError, left));
    setNotice(undefined);
    setLoading(false);
  }

  async function handleResend() {
    if (loading) return;
    setLoading(true);
    setError(undefined);
    if (await sendCode()) {
      setNotice(`We sent a new code to ${email.trim()}.`);
    }
    setLoading(false);
  }

  function changeEmail() {
    setStep("email");
    setCode("");
    setError(undefined);
    setNotice(undefined);
  }

  if (step === "email") {
    return (
      <div className={styles.step}>
        <div className={styles.intro}>
          <h1 className={styles.display}>
            Organize the reels you save for inspiration
          </h1>
          <p className={styles.text}>
            Upload your Instagram export, tag your saves, and find them again.
          </p>
        </div>
        {accountDeleted && !deletedDone && (
          <div aria-live="polite">
            {hydrated && (
              <Alert variant="success">
                <p>{ACCOUNT_DELETED}</p>
              </Alert>
            )}
          </div>
        )}
        <form className={styles.form} onSubmit={handleEmailSubmit} noValidate>
          <TextInput
            label="Email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              if (error) setError(emailError(event.target.value));
            }}
            error={error}
            helperText="No password. We email you a 6-digit code."
          />
          <Button type="submit" loading={loading} className={styles.submit}>
            Send sign-in code
          </Button>
        </form>
        <DemoButton />
      </div>
    );
  }

  return (
    <div className={styles.step}>
      <Button variant="text" onClick={changeEmail}>
        ← Use a different email
      </Button>
      <div className={styles.intro}>
        <h1 className={styles.title}>Check your email</h1>
        <p className={styles.text}>
          We sent a 6-digit code to {email.trim()}. It expires in{" "}
          {CODE_VALID_MINUTES} minutes.
        </p>
      </div>
      <form className={styles.form} onSubmit={handleCodeSubmit} noValidate>
        <TextInput
          label="Sign-in code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          autoFocus
          value={code}
          onChange={(event) => {
            const digits = event.target.value.replace(/\D/g, "");
            setCode(digits);
            if (error && !codeError(digits)) setError(undefined);
          }}
          error={error}
          inputClassName={styles.codeInput}
        />
        <Button
          type="submit"
          loading={loading}
          loadingLabel="Signing in…"
          className={styles.submit}
        >
          Sign in
        </Button>
      </form>
      {notice && <Alert variant="info">{notice}</Alert>}
      <div className={styles.resend}>
        <p>Didn&apos;t get it? Check your spam folder.</p>
        <Button variant="text" onClick={handleResend} disabled={loading}>
          Send a new code
        </Button>
      </div>
    </div>
  );
}
