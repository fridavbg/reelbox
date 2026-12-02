import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountActions } from "@/components/AccountActions/AccountActions";
import { BackToSaves } from "@/components/BackToSaves/BackToSaves";
import { DeleteAccount } from "@/components/DeleteAccount/DeleteAccount";
import { Layout } from "@/components/Layout/Layout";
import { getSession, isRecentSignIn } from "@/lib/session";
import styles from "./page.module.scss";

export const metadata: Metadata = { title: "Account · Reelbox" };

/**
 * The account page: who is signed in, and deleting the account. Demo
 * visitors have no account to manage; they leave the demo instead.
 *
 * @returns The page.
 */
export default async function AccountPage() {
  const session = await getSession();
  // The proxy only checks that a cookie exists; this checks it's valid.
  if (!session) redirect("/");
  if (session.user.isAnonymous) redirect("/saves");

  return (
    <Layout actions={<AccountActions demo={false} />}>
      <div className={styles.page}>
        <BackToSaves />
        <div className={styles.intro}>
          <h1 className={styles.title}>Account</h1>
          <p>
            Signed in as{" "}
            <strong className={styles.email}>{session.user.email}</strong>
          </p>
        </div>
        <DeleteAccount
          recentSignIn={isRecentSignIn(session.session.createdAt)}
        />
      </div>
    </Layout>
  );
}
