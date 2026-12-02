"use client";

import { useEffect } from "react";
import { Alert } from "@/components/Alert/Alert";
import { Button } from "@/components/Button/Button";
import { Layout } from "@/components/Layout/Layout";
import { ACCOUNT_LOAD_FAILED } from "@/lib/account-messages";
import styles from "./page.module.scss";

type Props = {
  error: Error & { digest?: string };
  /** Loads the page from the server again. */
  retry: () => void;
};

/**
 * Shown by Next when the account page throws, e.g. when the database can't
 * be reached. "Try again" loads the page again without a full reload.
 *
 * @param props - The error, and Next's retry function.
 * @returns The error page.
 */
export default function AccountError({ error, retry }: Props) {
  useEffect(() => {
    // Shows up in the browser console; the server logs the full error.
    console.error(error);
  }, [error]);

  return (
    <Layout>
      <div className={styles.page}>
        <h1 className={styles.title}>Account</h1>
        <Alert variant="error">
          <p>{ACCOUNT_LOAD_FAILED}</p>
        </Alert>
        <Button variant="primary" onClick={retry}>
          Try again
        </Button>
      </div>
    </Layout>
  );
}
