import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../config.js";
import { openConfiguredDatabase } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { loadCliEnvironment } from "./loadEnv.js";

export async function runMigrateCli(options: {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
} = {}): Promise<string[]> {
  loadCliEnvironment(options);
  const config = loadConfig(options.env);
  const { db, mode } = await openConfiguredDatabase(config, { migration: true });
  try {
    if (mode === "pglite-dev") {
      console.warn(
        `[DEV ONLY] DATABASE_URL not set; migrating local PGlite store at ${config.pgliteDataDir}`,
      );
    }
    const applied = await runMigrations(db);
    console.log(
      applied.length
        ? `Applied migrations (${mode}): ${applied.join(", ")}`
        : `Database schema (${mode}) is already up to date.`,
    );
    return applied;
  } finally {
    await db.close();
  }
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  void runMigrateCli().catch((error) => {
    console.error(
      "Migration failed:",
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  });
}
