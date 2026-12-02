/**
 * Goes to `url` with a full page load instead of a client-side navigation.
 * Used after signing out or deleting the account: it throws away Next's
 * in-memory cache of visited pages, so Back asks the server again and can't
 * show the saves of a user who is no longer signed in.
 *
 * @param url - Where to go.
 * @param options - `replace` swaps the current page in the history instead
 *   of adding one, so Back skips it.
 */
export function loadPage(url: string, { replace = false } = {}): void {
  if (replace) window.location.replace(url);
  else window.location.assign(url);
}
