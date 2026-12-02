import { RECENT_SIGN_IN_HOURS } from "./sign-in-settings";

// What the account page and the start page say about deleting an account.

export const DELETE_ACCOUNT_FAILED =
  "We couldn't delete your account. Check your connection and try again.";

export const DELETE_ACCOUNT_UNEXPECTED =
  "Something went wrong deleting your account. Try again.";

export const SIGN_IN_AGAIN_TO_DELETE = `For your safety, deleting your account needs a sign-in from the last ${RECENT_SIGN_IN_HOURS} hours. Sign in again, then come back to Account.`;

export const ACCOUNT_DELETED = "Your account and all its data were deleted.";

export const ACCOUNT_LOADING = "Loading your account…";

export const ACCOUNT_LOAD_FAILED =
  "We couldn't load your account. Check your connection and try again.";
