import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DbAdapter } from "./types.js";

function resolveMigrationsDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidateAdjacent = path.join(here, "migrations");
  if (fs.existsSync(candidateAdjacent)) {
    return candidateAdjacent;
  }

  const candidateFromRoot = path.join(
    process.cwd(),
    "server",
    "db",
    "migrations",
  );
  if (fs.existsSync(candidateFromRoot)) {
    return candidateFromRoot;
  }

  throw new Error("Could not locate server/db/migrations directory");
}

export async function runMigrations(
  db: DbAdapter,
  migrationsDir: string = resolveMigrationsDir(),
): Promise<string[]> {
  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();

  const applied: string[] = [];

  // Ensure tracking table exists before checking versions.
  await db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const existingResult = await db.query<{ version: string }>(
    "SELECT version FROM schema_migrations",
  );
  const existing = new Set(existingResult.rows.map((r) => r.version));

  for (const file of files) {
    if (existing.has(file)) {
      continue;
    }

    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");

    await db.withTransaction(async (tx) => {
      if (tx.exec) {
        await tx.exec(sql);
      } else {
        await tx.query(sql);
      }
      await tx.query("INSERT INTO schema_migrations (version) VALUES ($1)", [
        file,
      ]);
    });

    applied.push(file);
  }

  return applied;
}
