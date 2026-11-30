/** Another import by the same user is still running. */
export class ImportConflictError extends Error {
  constructor() {
    super("Another import is still running");
    this.name = "ImportConflictError";
  }
}

/** The user has imported as often as allowed in the last hour. */
export class ImportRateLimitError extends Error {
  /**
   * @param retryAt - When the oldest import in the hour is an hour old, so
   *   the next import is allowed.
   */
  constructor(readonly retryAt: Date) {
    super("Too many imports in the last hour");
    this.name = "ImportRateLimitError";
  }
}

/** The import would take the user's library over the most saves allowed. */
export class LibraryFullError extends Error {
  /** @param max - The most saves one account can hold. */
  constructor(readonly max: number) {
    super("The import would take the library over its limit");
    this.name = "LibraryFullError";
  }
}
