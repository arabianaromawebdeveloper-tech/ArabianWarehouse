import type { IncomingMessage, ServerResponse } from "node:http";
import type { FastifyInstance } from "fastify";
import { loadConfig, validateProductionConfig } from "./config.js";
import { openConfiguredDatabase, sanitizePgErrorMessage } from "./db/client.js";
import type { DbAdapter } from "./db/types.js";
import { buildApp } from "./index.js";
import { createObjectStorage } from "./storage/objectStorage.js";

let cachedRuntimePromise: Promise<{
  app: FastifyInstance;
  db: DbAdapter;
}> | null = null;

let testOpenDatabaseOverride:
  | (() => Promise<{ db: DbAdapter; mode: "postgres" | "pglite-dev" }>)
  | null = null;

export function setServerlessDbOverrideForTest(
  fn: (() => Promise<{ db: DbAdapter; mode: "postgres" | "pglite-dev" }>) | null,
): void {
  testOpenDatabaseOverride = fn;
}

export async function createServerlessRuntime(
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ app: FastifyInstance; db: DbAdapter }> {
  const config = loadConfig(env);
  console.info("[serverless] runtime config diagnostic", {
    storageDriverPresent: env.STORAGE_DRIVER !== undefined,
    storageDriverAcceptedAsExactS3: env.STORAGE_DRIVER === "s3",
    storageDriverTrimmedLowercaseIsS3:
      typeof env.STORAGE_DRIVER === "string" &&
      env.STORAGE_DRIVER.trim().toLowerCase() === "s3",
    nodeEnvIndicatesProduction: config.nodeEnv === "production",
    allowLocalStorageInProductionEnabled:
      config.allowLocalStorageInProduction,
  });
  validateProductionConfig(config);

  const { db } = testOpenDatabaseOverride
    ? await testOpenDatabaseOverride()
    : await openConfiguredDatabase(config);
  const storage = createObjectStorage(config);
  const app = buildApp({
    db,
    storage,
    config,
    // Static frontend assets (`app-dist`) are served by Vercel CDN;
    // the serverless runtime strictly handles `/api/*` routes.
    staticDir: undefined,
    enableLogger: config.nodeEnv !== "test",
  });

  await app.ready();
  return { app, db };
}

export async function getServerlessApp(): Promise<FastifyInstance> {
  if (!cachedRuntimePromise) {
    cachedRuntimePromise = createServerlessRuntime().catch((error) => {
      cachedRuntimePromise = null;
      throw error;
    });
  }
  const runtime = await cachedRuntimePromise;
  return runtime.app;
}

export async function resetServerlessCacheForTest(): Promise<void> {
  const prev = cachedRuntimePromise;
  cachedRuntimePromise = null;
  if (prev) {
    try {
      const runtime = await prev;
      await runtime.app.close();
      await runtime.db.close();
    } catch {
      // Ignore cleanup errors for failed runtimes in tests.
    }
  }
}

export function normalizeVercelRequestUrl(rawUrl: string | undefined): string {
  const parsed = new URL(rawUrl || "/", "https://localhost");
  const rewrittenSubpath = parsed.searchParams.get("__vercel_path");
  if (rewrittenSubpath !== null) {
    parsed.searchParams.delete("__vercel_path");
    const cleanSubpath = rewrittenSubpath.replace(/^\/+/, "");
    const qs = parsed.searchParams.toString();
    return `/api/${cleanSubpath}${qs ? `?${qs}` : ""}`;
  }
  return rawUrl || "/";
}

export async function handleServerlessRequest(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  try {
    req.url = normalizeVercelRequestUrl(req.url);
    const app = await getServerlessApp();
    await new Promise<void>((resolve) => {
      const done = () => {
        res.removeListener("finish", done);
        res.removeListener("close", done);
        resolve();
      };
      res.once("finish", done);
      res.once("close", done);
      app.server.emit("request", req, res);
    });
  } catch (error) {
    console.error(
      "[serverless] Fastify runtime failed:",
      sanitizePgErrorMessage(error),
    );
    if (!res.headersSent && !res.writableEnded) {
      res.statusCode = 500;
      res.setHeader("content-type", "application/json; charset=utf-8");
      const safePublicConfigHint =
        error instanceof Error &&
        (error.message.includes("DATABASE_URL") ||
          error.message.includes("APP_ORIGIN") ||
          error.message.includes("STORAGE_DRIVER") ||
          error.message.includes("S3_"))
          ? error.message
          : "API server initialization failed.";
      res.end(JSON.stringify({ error: safePublicConfigHint }));
    }
  }
}
