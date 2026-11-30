import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { PrismaPGlite } from "pglite-prisma-adapter";
import { PrismaClient } from "@/generated/prisma/client";

const migrationsDir = new URL("../prisma/migrations/", import.meta.url);

/** Every migration, oldest first, for tests that need the whole schema. */
export function allMigrations(): string[] {
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/**
 * A Prisma client on an in-process Postgres (PGlite), for tests that need to
 * run real SQL without a database server. Only the given migrations are
 * applied, so each test file sets up just the tables it uses.
 */
export async function pgliteClient(migrations: string[]) {
  const pglite = new PGlite();
  for (const name of migrations) {
    const sql = readFileSync(
      new URL(`${name}/migration.sql`, migrationsDir),
      "utf8",
    );
    await pglite.exec(sql);
  }
  const client = new PrismaClient({ adapter: new PrismaPGlite(pglite) });
  return {
    client,
    async close() {
      await client.$disconnect();
      await pglite.close();
    },
  };
}
