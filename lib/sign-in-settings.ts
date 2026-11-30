// Shared by the server (lib/auth.ts, lib/email.ts) and the sign-in form.

// How long an emailed sign-in code works.
export const CODE_VALID_MINUTES = 10;

// Wrong guesses allowed per code before it stops working.
export const ALLOWED_ATTEMPTS = 3;

/** Days a session lasts without being used; each day of use extends it. */
export const SESSION_DAYS = 7;

/** Sign-in codes one email address can request per hour, on top of the per-IP limit. */
export const CODES_PER_EMAIL_PER_HOUR = 5;

/**
 * Sign-in emails sent per rolling 24 hours across all addresses. Below the
 * Gmail quota (about 500 a day), which other projects on the account share.
 */
export const SIGN_IN_EMAILS_PER_DAY = 300;

/** Error code when an email address has requested too many sign-in codes. */
export const EMAIL_RATE_LIMITED = "EMAIL_RATE_LIMITED";

/** Error code when the daily cap on sign-in emails is reached. */
export const DAILY_EMAIL_CAP = "DAILY_EMAIL_CAP";
