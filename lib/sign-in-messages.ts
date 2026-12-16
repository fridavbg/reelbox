import { z } from "zod";
import { NETWORK_ERROR, UNEXPECTED_ERROR } from "./auth-call";
import { DEMO_FULL } from "./demo/demo-settings";
import {
  CODE_VALID_MINUTES,
  DAILY_EMAIL_CAP,
  EMAIL_RATE_LIMITED,
} from "./sign-in-settings";

const emailSchema = z.email();
const codeSchema = z.string().regex(/^\d{6}$/);

export function emailError(email: string): string | undefined {
  if (!email.trim()) return "Enter your email address.";
  if (!emailSchema.safeParse(email.trim()).success) {
    return "Enter an email address like you@example.com.";
  }
}

export function codeError(code: string): string | undefined {
  if (!codeSchema.safeParse(code.trim()).success) {
    return "Enter the 6-digit code from the email.";
  }
}

export const RATE_LIMITED =
  "Too many tries. Wait a few minutes, then try again.";
/** The per-email limit (5 codes an hour) refused a code. */
export const EMAIL_RATE_LIMITED_MESSAGE =
  "Too many codes for this email. Wait up to an hour, then try again.";
/** The daily cap on sign-in emails across all addresses was reached. */
export const DAILY_CAP_MESSAGE =
  "Sign-in emails are paused for everyone right now. Try again tomorrow, or try the demo.";
/** The per-IP limit on demo starts (10 an hour) refused a demo. */
export const DEMO_RATE_LIMITED =
  "Too many demo starts. Wait up to an hour, then try again.";
/** The cap on active demos was reached. */
export const DEMO_FULL_MESSAGE =
  "The demo is full right now. Try again later, or sign in with your email.";
export const SEND_FAILED =
  "We couldn't send the code. Check your connection and try again.";
export const DEMO_FAILED =
  "We couldn't start the demo. Check your connection and try again.";
/** Signing in with a code didn't reach the server. */
export const SIGN_IN_CONNECTION_FAILED =
  "We couldn't sign you in. Check your connection and try again.";
export const SIGN_OUT_FAILED =
  "We couldn't sign you out. Check your connection and try again.";
export const LEAVE_DEMO_FAILED =
  "We couldn't leave the demo. Check your connection and try again.";

// For a call that threw something other than a network error: a bug, so
// telling people to check their connection would send them the wrong way.
export const SEND_UNEXPECTED =
  "Something went wrong sending the code. Try again.";
export const DEMO_UNEXPECTED =
  "Something went wrong starting the demo. Try again.";
export const SIGN_OUT_UNEXPECTED =
  "Something went wrong signing you out. Try again.";
export const LEAVE_DEMO_UNEXPECTED =
  "Something went wrong leaving the demo. Try again.";

type SignInFailure = { code?: string; status?: number };

// Turns a failed sign-in into what the user should do next.
export function signInErrorMessage(
  failure: SignInFailure,
  attemptsLeft: number,
): string {
  if (failure.status === 429) return RATE_LIMITED;
  switch (failure.code) {
    case "INVALID_OTP":
      if (attemptsLeft <= 0) return tooManyAttempts;
      return `That code is not right. You have ${attemptsLeft} ${
        attemptsLeft === 1 ? "attempt" : "attempts"
      } left.`;
    case "OTP_EXPIRED":
      return `That code has expired; codes work for ${CODE_VALID_MINUTES} minutes. Send a new code to continue.`;
    case "TOO_MANY_ATTEMPTS":
      return tooManyAttempts;
    case NETWORK_ERROR:
      return SIGN_IN_CONNECTION_FAILED;
    default:
      return "Something went wrong signing you in. Try again.";
  }
}

const tooManyAttempts =
  "Too many wrong tries, so that code no longer works. Send a new code to continue.";

/**
 * Turns a failed auth call into what the user should do next.
 *
 * @param failure - The call's error.
 * @param messages - What to say when the request failed (offline or a
 *   server error) and when something unexpected broke. `rateLimited`
 *   replaces the default per-IP message, for a limit with a longer window.
 * @returns The message to show.
 */
export function failureMessage(
  failure: SignInFailure,
  messages: { connection: string; unexpected: string; rateLimited?: string },
): string {
  // The code first: the per-IP and per-email limits are both a 429.
  if (failure.code === EMAIL_RATE_LIMITED) return EMAIL_RATE_LIMITED_MESSAGE;
  if (failure.code === DAILY_EMAIL_CAP) return DAILY_CAP_MESSAGE;
  if (failure.code === DEMO_FULL) return DEMO_FULL_MESSAGE;
  if (failure.status === 429) return messages.rateLimited ?? RATE_LIMITED;
  return failure.code === UNEXPECTED_ERROR
    ? messages.unexpected
    : messages.connection;
}
