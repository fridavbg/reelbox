// How long a demo visitor's account and changes are kept. Safe to import in
// the browser.
export const DEMO_LIFETIME_HOURS = 24;

/** Demos one IP address can start per hour. */
export const DEMO_STARTS_PER_HOUR = 10;

/**
 * Demo users that can exist at once, counted over the last
 * `DEMO_LIFETIME_HOURS`. About 65 KB each, so the full cap is about 33 MB of
 * the database's storage.
 */
export const MAX_ACTIVE_DEMOS = 500;

/** Error code when the cap on active demos is reached. */
export const DEMO_FULL = "DEMO_FULL";
