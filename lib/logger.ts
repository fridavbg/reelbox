/**
 * Server-side logging: one JSON object per line, so the hosting logs can be
 * filtered by event, route, user scope or level. Personal data never gets
 * written: sensitive fields are dropped and email addresses are replaced,
 * also inside error messages and stacks.
 */

/** Who a log line is about. `userId` links lines to one account, never to a person's email. */
export type UserFields = {
  scope: "demo" | "user" | "anonymous";
  userId?: string;
};

/** The fields every log line can have. Anything else is allowed but checked the same way. */
export type LogFields = Partial<UserFields> & {
  /** The API route, e.g. `/api/import`. */
  route?: string;
  /** The server action or task, e.g. `addTag`. */
  action?: string;
  durationMs?: number;
  /** A caught error, or anything else that was thrown. */
  error?: unknown;
  [key: string]: unknown;
};

type Level = "info" | "warn" | "error";

/** Requests slower than this are logged as a warning. A starting guess, to tune with real traffic. */
export const SLOW_MS = 3000;

/** Field names that are never written, compared in lowercase. */
const SENSITIVE_KEYS = new Set([
  "code",
  "otp",
  "cookie",
  "cookies",
  "headers",
  "authorization",
]);

/** Field name endings that are never written, e.g. `userEmail`, `accessToken`. */
const SENSITIVE_ENDING = /(email|token|password|secret)$/i;

const EMAIL = /[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[a-z]{2,}/gi;

/** How deep nested objects are followed, so a huge object can't flood the logs. */
const MAX_DEPTH = 6;

/**
 * Whether a field must never be logged.
 *
 * @param key - The field name.
 */
function isSensitive(key: string): boolean {
  return SENSITIVE_KEYS.has(key.toLowerCase()) || SENSITIVE_ENDING.test(key);
}

/**
 * Copies a value into plain JSON data without personal data: errors become
 * `{ name, message, stack, cause }`, sensitive fields are dropped and email
 * addresses are replaced.
 *
 * @param value - Anything a caller logged.
 * @param seen - The objects already on the current path, to stop loops.
 * @param depth - How deep the value is nested.
 * @returns A value that `JSON.stringify` can write.
 */
function clean(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (typeof value === "string") return value.replace(EMAIL, "[email]");
  if (typeof value === "bigint") return value.toString();
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[circular]";
  if (depth >= MAX_DEPTH) return "[too deep]";

  seen.add(value);
  let copy: unknown;
  if (value instanceof Error) {
    copy = clean(
      {
        name: value.name,
        message: value.message,
        stack: value.stack,
        ...(value.cause === undefined ? {} : { cause: value.cause }),
      },
      seen,
      depth,
    );
  } else if (Array.isArray(value)) {
    copy = value.map((item) => clean(item, seen, depth + 1));
  } else if (value instanceof Date) {
    copy = value.toISOString();
  } else {
    copy = Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !isSensitive(key))
        .map(([key, item]) => [key, clean(item, seen, depth + 1)]),
    );
  }
  // Only loops are cut: the same object twice side by side is fine.
  seen.delete(value);
  return copy;
}

/**
 * Writes one log line. The console method matches the level, so the hosting
 * logs show it with the right severity.
 *
 * @param level - How serious it is.
 * @param event - A fixed name to search for, e.g. `import.failed`.
 * @param fields - The context: route or action, user, duration, error.
 */
function write(level: Level, event: string, fields: LogFields = {}): void {
  const line = clean({ level, event, ...fields }, new WeakSet(), 0);
  console[level](JSON.stringify(line));
}

/** The server's logger. Use a fixed `event` name per kind of line. */
export const log = {
  info: (event: string, fields?: LogFields) => write("info", event, fields),
  warn: (event: string, fields?: LogFields) => write("warn", event, fields),
  error: (event: string, fields?: LogFields) => write("error", event, fields),
};

/**
 * The user scope for a log line: demo or signed-in with the user ID, or
 * anonymous without a user.
 *
 * @param user - The session's user, if there is one.
 */
export function userFields(
  user: { id: string; isAnonymous?: boolean | null } | null | undefined,
): UserFields {
  if (!user) return { scope: "anonymous" };
  return { scope: user.isAnonymous ? "demo" : "user", userId: user.id };
}

/**
 * Starts measuring how long something takes.
 *
 * @returns A function that gives the whole milliseconds since the start.
 */
export function startTimer(): () => number {
  const start = performance.now();
  return () => Math.round(performance.now() - start);
}
