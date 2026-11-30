// Shared by the server (lib/auth.ts, lib/email.ts) and the sign-in form.

// How long an emailed sign-in code works.
export const CODE_VALID_MINUTES = 10;

// Wrong guesses allowed per code before it stops working.
export const ALLOWED_ATTEMPTS = 3;

/** Days a session lasts without being used; each day of use extends it. */
export const SESSION_DAYS = 7;

/** Sign-in codes one email address can request per hour, on top of the per-IP limit. */
export const CODES_PER_EMAIL_PER_HOUR = 5;
