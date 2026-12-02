import { redirect } from "next/navigation";
import { Layout } from "@/components/Layout/Layout";
import { SignInForm } from "@/components/SignInForm/SignInForm";
import { getSession } from "@/lib/session";
import styles from "./page.module.scss";

/**
 * The start page: sign in, or try the demo. After deleting an account the
 * user lands here with `?account=deleted`, and the sign-in form confirms it.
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
        <SignInForm accountDeleted={account === "deleted"} />
        <p className={styles.note}>
          Works with Instagram&apos;s official data export. We never ask for
          your Instagram password.
        </p>
      </div>
    </Layout>
  );
}
