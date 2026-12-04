import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, validateProductionConfig } from "../config.js";
import { openConfiguredDatabase } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { buildApp } from "../index.js";
import { createObjectStorage } from "../storage/objectStorage.js";
import { loadCliEnvironment } from "./loadEnv.js";

export function resolveRuntimeStaticDir(
  nodeEnv: string,
  cwd: string = process.cwd(),
): string | undefined {
  if (nodeEnv !== "production") {
    return undefined;
  }

  const staticDir = path.resolve(cwd, "app-dist");
  const indexHtmlPath = path.join(staticDir, "index.html");
  if (!fs.existsSync(indexHtmlPath)) {
    throw new Error(
      `Production frontend assets are missing (${indexHtmlPath}). Run 'npm run build:app' before starting in production.`,
    );
  }
  return staticDir;
}

export async function runStartCli(options: {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
} = {}): Promise<void> {
  loadCliEnvironment(options);
  const config = loadConfig(options.env);
  validateProductionConfig(config);

  const staticDir = resolveRuntimeStaticDir(config.nodeEnv, options.cwd);
  const { db, mode } = await openConfiguredDatabase(config);
  if (mode === "pglite-dev") {
    console.warn(
      `[DEV ONLY] DATABASE_URL not set; running Fastify against local PGlite store at ${config.pgliteDataDir}`,
    );
    await runMigrations(db);
  }

  const storage = createObjectStorage(config);
  const app = buildApp({
    db,
    storage,
    config,
    staticDir,
    enableLogger: true,
  });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const failsafe = setTimeout(() => process.exit(1), 10_000);
    failsafe.unref();
    try {
      await app.close();
      await db.close();
      process.exit(0);
    } catch (error) {
      console.error(
        "Error during graceful shutdown:",
        error instanceof Error ? error.message : error,
      );
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  await app.listen({ host: config.host, port: config.port });
  console.log(
    `ArabianScanner API listening on http://${config.host}:${config.port} (db=${mode}, tz=${config.stationTimezone})`,
  );
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  void runStartCli().catch((error) => {
    console.error(
      "Server failed to start:",
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  });
}
