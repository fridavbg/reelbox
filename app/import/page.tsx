import type { Metadata } from "next";
import { AccountActions } from "@/components/AccountActions/AccountActions";
import { BackToSaves } from "@/components/BackToSaves/BackToSaves";
import { DemoImport } from "@/components/DemoImport/DemoImport";
import { ImportForm } from "@/components/ImportForm/ImportForm";
import { Layout } from "@/components/Layout/Layout";
import { requireUser } from "@/lib/session";
import styles from "./page.module.scss";

export const metadata: Metadata = { title: "Import your saves · Reelbox" };

/**
 * The import page. Demo users can't choose their own files; they can try the
 * import with the sample export instead, and the route accepts only that.
 *
 * @returns The page.
 */
export default async function ImportPage() {
  const user = await requireUser();
  const isDemo = Boolean(user.isAnonymous);

  return (
    <Layout actions={<AccountActions demo={isDemo} />}>
      <div className={styles.page}>
        <BackToSaves />
        {isDemo ? (
          <DemoImport createdAt={user.createdAt.toISOString()} />
        ) : (
          <ImportForm />
        )}
      </div>
    </Layout>
  );
}
