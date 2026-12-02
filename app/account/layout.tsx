import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";

/**
 * Lets only real, signed-in users into the account pages. Runs here rather
 * than in the page so the redirect comes before `loading.tsx` is sent:
 * demo and signed-out visitors never see "Loading your account…".
 *
 * @param props - The account page.
 * @returns The page, for a real user.
 */
export default async function AccountLayout({
  children,
}: LayoutProps<"/account">) {
  // If the lookup fails, the page asks again and gets the same cached
  // failure, which this folder's error.tsx shows; it can't catch the
  // layout's own errors.
  const session = await getSession().catch(() => undefined);
  if (session === null) redirect("/");
  // Demo visitors have no account to manage; they leave the demo instead.
  if (session?.user.isAnonymous) redirect("/saves");
  return children;
}
