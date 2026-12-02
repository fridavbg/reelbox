import { redirect } from "next/navigation";
import { Alert } from "@/components/Alert/Alert";
import { Layout } from "@/components/Layout/Layout";
import { SignInForm } from "@/components/SignInForm/SignInForm";
import { ACCOUNT_DELETED } from "@/lib/account-messages";
import { getSession } from "@/lib/session";
import styles from "./page.module.scss";

/**
 * The start page: sign in, or try the demo. After deleting an account the
 * user lands here with `?account=deleted`, which confirms the deletion.
 *
 * @param props - The route's search params.
 * @returns The page.
 */
export default async function Home({ searchParams }: PageProps<"/">) {
  if (await getSession()) redirect("/saves");
  const { account } = await searchParams;

  return (
    <Layout>
      <div className={styles.page}>
        {account === "deleted" && (
          <Alert variant="success">
            <p>{ACCOUNT_DELETED}</p>
          </Alert>
        )}
        <SignInForm />
        <p className={styles.note}>
          Works with Instagram&apos;s official data export. We never ask for
          your Instagram password.
        </p>
      </div>
    </Layout>
  );
}
