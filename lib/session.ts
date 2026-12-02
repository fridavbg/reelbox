import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { auth } from "./auth";
import { RECENT_SIGN_IN_HOURS } from "./sign-in-settings";

type Session = NonNullable<Awaited<ReturnType<typeof getSession>>>;
export type SessionUser = Session["user"];

// Validates the session cookie against the database. Cached for the request,
// so a layout and its page can both ask without a second database query.
export const getSession = cache(async () => {
  // Read the request first: it marks the page as dynamic, so `next build`
  // never tries to prerender it (and never needs the auth secrets).
  const requestHeaders = await headers();
  return auth().api.getSession({ headers: requestHeaders });
});

// For pages that need a signed-in user; everyone else goes to sign-in.
export async function requireUser(): Promise<SessionUser> {
  const session = await getSession();
  if (!session) redirect("/");
  return session.user;
}

// For API routes: returns the user, or a 401 response to send back as is.
//
//   const { user, response } = await requireApiUser();
//   if (response) return response;
export async function requireApiUser(): Promise<
  { user: SessionUser; response?: never } | { user?: never; response: Response }
> {
  const session = await getSession();
  if (!session) {
    return {
      response: Response.json(
        { error: "Sign in to continue." },
        { status: 401 },
      ),
    };
  }
  return { user: session.user };
}

/**
 * Whether a session's sign-in is recent enough to delete the account: the
 * rule Better Auth checks then (`freshAge`), so the page can say up front
 * when the user has to sign in again.
 *
 * @param signedInAt - When the session was created.
 * @param now - The current time.
 * @returns True while the sign-in is younger than `RECENT_SIGN_IN_HOURS`.
 */
export function isRecentSignIn(signedInAt: Date, now = new Date()): boolean {
  return (
    now.getTime() - signedInAt.getTime() < RECENT_SIGN_IN_HOURS * 60 * 60 * 1000
  );
}
