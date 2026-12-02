import { Layout } from "@/components/Layout/Layout";
import { ACCOUNT_LOADING } from "@/lib/account-messages";
import styles from "./page.module.scss";

/**
 * Shown by Next while the account page loads, e.g. while the database wakes
 * up after a quiet spell.
 *
 * @returns The loading page.
 */
export default function AccountLoading() {
  return (
    <Layout>
      <div className={styles.page}>
        <h1 className={styles.title}>Account</h1>
        <p role="status">{ACCOUNT_LOADING}</p>
      </div>
    </Layout>
  );
}
