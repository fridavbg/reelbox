import { MAX_JSON_MB } from "@/lib/export/export-settings";

/**
 * Largest request body the hosting accepts. Vercel documents "4.5 MB"; the
 * lower reading is used so an upload is stopped early rather than late.
 */
export const MAX_REQUEST_BYTES = 4_500_000;

/** Largest unpacked upload accepted, the same as one export JSON file. */
export const MAX_UPLOAD_BYTES = MAX_JSON_MB * 1024 * 1024;

/**
 * Largest unpacked upload accepted from a demo user. They can only import
 * the sample export (about 12 KB), so reading stops long before a real
 * export's limit: demo accounts are free to create.
 */
export const MAX_DEMO_UPLOAD_BYTES = 64 * 1024;

/**
 * Most saves accepted in one import, which bounds how long the import's
 * transaction can take. On the hosting, {@link MAX_REQUEST_BYTES} usually
 * stops a large upload first.
 */
export const MAX_IMPORT_POSTS = 20_000;

/** Most collections accepted in one import. */
export const MAX_COLLECTIONS = 1_000;

/** Instagram allows 2,200 characters; the rest is margin. */
export const MAX_CAPTION_LENGTH = 5_000;

/** Instagram allows 30 hashtags per post; the rest is margin. */
export const MAX_HASHTAGS = 100;

/** Longest name, link or hashtag accepted. */
export const MAX_TEXT_LENGTH = 500;

/** Stays far below the largest number the `invalid_count` column can hold. */
export const MAX_INVALID_COUNT = 1_000_000;

/**
 * The id of the "How to get your export" steps on the import page, so other
 * pages can link straight to them: `/import#export-steps`.
 */
export const EXPORT_STEPS_ID = "export-steps";

/**
 * Imports one user can run per hour. Imports are heavy database work, and
 * real use is one import with an occasional re-import.
 */
export const MAX_IMPORTS_PER_HOUR = 5;

/**
 * Most saves one account can hold, so no single account can fill the free
 * database. Above {@link MAX_IMPORT_POSTS}, so one full import always fits
 * an empty library.
 */
export const MAX_SAVES_PER_ACCOUNT = 30_000;
