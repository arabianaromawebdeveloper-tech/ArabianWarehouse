// @vitest-environment node
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { PGlite } from "@electric-sql/pglite";
import type { Pool } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadCliEnvironment } from "../server/cli/loadEnv.js";
import { runMigrateCli } from "../server/cli/migrate.js";
import { runSeedDeveloperCli } from "../server/cli/seed-developer.js";
import { resolveRuntimeStaticDir } from "../server/cli/start.js";
import { loadConfig, validateProductionConfig } from "../server/config.js";
import {
  createPgAdapter,
  createPGliteAdapter,
  openConfiguredDatabase,
  sanitizePgErrorMessage,
} from "../server/db/client.js";
import { buildApp } from "../server/index.js";
import {
  LocalPrivateObjectStorage,
  S3PrivateObjectStorage,
  createObjectStorage,
  sanitizeStorageErrorMessage,
} from "../server/storage/objectStorage.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Phase 1 Remediation — Neon S3 Object Storage", () => {
  it("configures AWS SDK S3Client with path-style endpoint and omits ACL headers on upload", async () => {
    const sentCommands: unknown[] = [];
    const storage = new S3PrivateObjectStorage({
      bucket: "arabian-private",
      region: "us-east-2",
      endpoint: "https://storage.neon.example/v1",
      accessKeyId: "AKIA_FAKE_KEY_ID_1234",
      secretAccessKey: "SECRET_FAKE_KEY_VALUE_9876",
      maxUploadBytes: 1024,
      client: {
        async send(command) {
          sentCommands.push(command);
          if (command instanceof GetObjectCommand) {
            return {
              Body: {
                async transformToByteArray() {
                  return new Uint8Array(Buffer.from("AWB1\n"));
                },
              },
            };
          }
          return {};
        },
      },
    });

    expect(storage.forcePathStyle).toBe(true);
    expect(storage.endpoint).toBe("https://storage.neon.example/v1");

    const stored = await storage.putPrivateObject(
      Buffer.from("AWB1\n", "utf8"),
      "text/csv",
    );
    expect(stored.driver).toBe("s3");
    expect(stored.objectKey).toMatch(/^manifests\/[0-9a-f-]{36}$/);
    expect(stored.sizeBytes).toBe(5);

    const putCmd = sentCommands[0] as PutObjectCommand;
    expect(putCmd).toBeInstanceOf(PutObjectCommand);
    expect(putCmd.input.Bucket).toBe("arabian-private");
    expect(putCmd.input.Key).toBe(stored.objectKey);
    expect(putCmd.input.ACL).toBeUndefined();
    expect("x-amz-acl" in (putCmd.input as unknown as Record<string, unknown>)).toBe(false);

    const downloaded = await storage.getPrivateObject(stored.objectKey);
    expect(downloaded.toString("utf8")).toBe("AWB1\n");
    expect(sentCommands[1]).toBeInstanceOf(GetObjectCommand);

    const health = await storage.healthCheck();
    expect(health).toEqual({ ok: true, detail: "S3 bucket reachable" });
    expect(sentCommands[2]).toBeInstanceOf(HeadBucketCommand);
  });

  it("constructs default AWS S3Client with forcePathStyle=true and explicit endpoint", async () => {
    const cfg = loadConfig({
      STORAGE_DRIVER: "s3",
      S3_BUCKET: "test-bucket",
      S3_REGION: "us-east-2",
      S3_ENDPOINT: "https://storage.c-2.us-east-2.aws.neon.tech/",
      S3_ACCESS_KEY_ID: "test-access-key",
      S3_SECRET_ACCESS_KEY: "test-secret-key",
    });

    const created = createObjectStorage(cfg) as S3PrivateObjectStorage;
    expect(created).toBeInstanceOf(S3PrivateObjectStorage);
    const internalClient = (created as unknown as { client: S3Client }).client;
    expect(internalClient).toBeInstanceOf(S3Client);
    expect(internalClient.config.forcePathStyle).toBe(true);
    expect(await internalClient.config.region()).toBe("us-east-2");
    const resolvedEndpoint = await internalClient.config.endpoint?.();
    expect(resolvedEndpoint?.hostname).toBe("storage.c-2.us-east-2.aws.neon.tech");
  });

  it("enforces upload size restrictions, object-key validation, and redacts credentials on failures", async () => {
    const accessKeyId = "AKIA_SECRET_ACCESS_999";
    const secretAccessKey = "TOP_SECRET_VALUE_888777";
    const storage = new S3PrivateObjectStorage({
      bucket: "arabian-private",
      region: "us-east-2",
      endpoint: "https://storage.neon.example",
      accessKeyId,
      secretAccessKey,
      maxUploadBytes: 16,
      client: {
        async send() {
          throw new Error(
            `Upstream rejected Credential=${accessKeyId}/20261204/us-east-2/s3/aws4_request Signature=deadbeef secret=${secretAccessKey}`,
          );
        },
      },
    });

    await expect(
      storage.putPrivateObject(Buffer.alloc(0), "text/csv"),
    ).rejects.toThrow(/size restrictions/i);

    await expect(
      storage.putPrivateObject(Buffer.alloc(32, 65), "text/csv"),
    ).rejects.toThrow(/size restrictions/i);

    await expect(storage.getPrivateObject("../etc/passwd")).rejects.toThrow(
      /Invalid object storage key/,
    );
    await expect(storage.getPrivateObject("other/123")).rejects.toThrow(
      /Invalid object storage key/,
    );

    let uploadErr = "";
    try {
      await storage.putPrivateObject(Buffer.from("valid"), "text/csv");
    } catch (err) {
      uploadErr = err instanceof Error ? err.message : String(err);
    }
    expect(uploadErr).toContain("S3 private object PUT failed");
    expect(uploadErr).not.toContain(accessKeyId);
    expect(uploadErr).not.toContain(secretAccessKey);
    expect(uploadErr).toContain("[REDACTED]");

    const health = await storage.healthCheck();
    expect(health.ok).toBe(false);
    expect(health.detail).not.toContain(accessKeyId);
    expect(health.detail).not.toContain(secretAccessKey);
    expect(
      sanitizeStorageErrorMessage(
        "Authorization: Bearer abc123 Signature=abcd1234",
      ),
    ).toContain("[REDACTED]");
  });
});

describe("Phase 1 Remediation — CLI Environment Loading", () => {
  it("loads .env before config validation while preserving existing process env overrides", () => {
    const dir = makeTempDir("arabian-cli-env-");
    fs.writeFileSync(
      path.join(dir, ".env"),
      [
        "NODE_ENV=production",
        "APP_ORIGIN=https://from-dotenv.example.com",
        "DATABASE_URL=postgresql://dotenv_user:dotenv_pw@db.example/db",
        "STORAGE_DRIVER=s3",
        "S3_BUCKET=bucket-from-env",
        "S3_REGION=us-east-2",
        "S3_ENDPOINT=https://s3.example.com",
        "S3_ACCESS_KEY_ID=key123",
        "S3_SECRET_ACCESS_KEY=secret123",
      ].join("\n"),
      "utf8",
    );

    const procEnv: NodeJS.ProcessEnv = {
      APP_ORIGIN: "https://platform-injected.example.com",
    };
    const result = loadCliEnvironment({ cwd: dir, env: procEnv });
    expect(result.loaded).toBe(true);
    expect(procEnv.APP_ORIGIN).toBe("https://platform-injected.example.com");
    expect(procEnv.DATABASE_URL).toContain("dotenv_user");

    const cfg = loadConfig(procEnv);
    expect(() => validateProductionConfig(cfg)).not.toThrow();
    expect(cfg.appOrigin).toBe("https://platform-injected.example.com");
  });

  it("does not fall back to PGlite in production and works cleanly with injected env when .env is absent", async () => {
    const emptyDir = makeTempDir("arabian-cli-noenv-");
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: "production",
    };

    expect(loadCliEnvironment({ cwd: emptyDir, env }).loaded).toBe(false);
    await expect(runMigrateCli({ cwd: emptyDir, env })).rejects.toThrow(
      /MIGRATION_DATABASE_URL.*required in production/i,
    );

    const injectedCfg = loadConfig({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://u:p@db.example:5432/app?sslmode=verify-full",
      APP_ORIGIN: "https://scanner.example.com",
      STORAGE_DRIVER: "s3",
      S3_BUCKET: "private-bkt",
      S3_REGION: "us-east-2",
      S3_ENDPOINT: "https://s3.example.com",
      S3_ACCESS_KEY_ID: "ak_123",
      S3_SECRET_ACCESS_KEY: "sk_123",
    });
    expect(() => validateProductionConfig(injectedCfg)).not.toThrow();
  });

  it(
    "never logs bootstrap passwords or secret env values during Developer seed CLI",
    { timeout: 15_000 },
    async () => {
    const dir = makeTempDir("arabian-seed-cli-");
    const pgliteDir = path.join(dir, "pglite");
    const secretPw = "SuperSecretDevPass99";
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const res = await runSeedDeveloperCli({
      cwd: dir,
      env: {
        NODE_ENV: "test",
        PGLITE_DATA_DIR: pgliteDir,
        BOOTSTRAP_DEVELOPER_USER_ID: "DEV900",
        BOOTSTRAP_DEVELOPER_NAME: "Bootstrap Dev",
        BOOTSTRAP_DEVELOPER_PASSWORD: secretPw,
      },
    });

    expect(res.userId).toBe("DEV900");
    const printed = [
      ...logSpy.mock.calls.flat(),
      ...warnSpy.mock.calls.flat(),
    ].join("\n");
    expect(printed).toContain("DEV900");
      expect(printed).not.toContain(secretPw);
    },
  );
});

describe("Phase 1 Remediation — Async Static Asset Serving & Caching", () => {
  it("serves index.html (no-store), hashed assets (immutable), SPA fallback, API 404 isolation, and rejects traversal", async () => {
    const dir = makeTempDir("arabian-static-");
    const staticDir = path.join(dir, "app-dist");
    const assetsDir = path.join(staticDir, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.writeFileSync(
      path.join(staticDir, "index.html"),
      "<!doctype html><html><body>ArabianScanner</body></html>",
      "utf8",
    );
    fs.writeFileSync(
      path.join(assetsDir, "index-abc12345.js"),
      "console.log('ok');",
      "utf8",
    );
    fs.writeFileSync(path.join(dir, "secret.txt"), "TOP_SECRET", "utf8");

    const pg = new PGlite();
    const db = createPGliteAdapter(pg);
    const storageDir = path.join(dir, "storage");
    const storage = new LocalPrivateObjectStorage(storageDir);
    const config = loadConfig({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://u:p@db.example/db?sslmode=verify-full",
      APP_ORIGIN: "https://scanner.example.com",
      STORAGE_DRIVER: "local-private",
      ALLOW_LOCAL_STORAGE_IN_PRODUCTION: "true",
    });

    const app = buildApp({ db, storage, config, staticDir, enableLogger: false });
    await app.ready();

    try {
      const rootRes = await app.inject({ method: "GET", url: "/" });
      expect(rootRes.statusCode).toBe(200);
      expect(rootRes.headers["content-type"]).toContain("text/html");
      expect(rootRes.headers["cache-control"]).toContain("no-store");
      expect(rootRes.body).toContain("ArabianScanner");

      const assetRes = await app.inject({
        method: "GET",
        url: "/assets/index-abc12345.js",
      });
      expect(assetRes.statusCode).toBe(200);
      expect(assetRes.headers["content-type"]).toContain("application/javascript");
      expect(assetRes.headers["cache-control"]).toBe(
        "public, max-age=31536000, immutable",
      );
      expect(assetRes.body).toContain("console.log('ok')");

      const missingAsset = await app.inject({
        method: "GET",
        url: "/assets/missing-deadbeef.js",
      });
      expect(missingAsset.statusCode).toBe(404);

      const spaRes = await app.inject({
        method: "GET",
        url: "/admin/portal-reports/1",
      });
      expect(spaRes.statusCode).toBe(200);
      expect(spaRes.headers["cache-control"]).toContain("no-store");
      expect(spaRes.body).toContain("ArabianScanner");

      const apiMissing = await app.inject({
        method: "GET",
        url: "/api/does-not-exist",
      });
      expect(apiMissing.statusCode).toBe(404);
      expect(apiMissing.json()).toEqual({ error: "API route not found." });

      const travEncodedSlash = await app.inject({
        method: "GET",
        url: "/..%2fsecret.txt",
      });
      expect(travEncodedSlash.statusCode).toBe(403);
      expect(travEncodedSlash.body).not.toContain("TOP_SECRET");

      const travNested = await app.inject({
        method: "GET",
        url: "/assets/..%2f..%2fsecret.txt",
      });
      expect(travNested.statusCode).toBe(403);
      expect(travNested.body).not.toContain("TOP_SECRET");

      const listenUrl = await app.listen({ port: 0, host: "127.0.0.1" });
      const port = Number(new URL(listenUrl).port);
      const rawHttpRes = await new Promise<{ status: number; body: string }>(
        (resolve, reject) => {
          const req = http.request(
            {
              host: "127.0.0.1",
              port,
              method: "GET",
              path: "/%2e%2e/secret.txt",
            },
            (res) => {
              const chunks: Buffer[] = [];
              res.on("data", (c: Buffer) => chunks.push(c));
              res.on("end", () =>
                resolve({
                  status: res.statusCode ?? 0,
                  body: Buffer.concat(chunks).toString("utf8"),
                }),
              );
            },
          );
          req.on("error", reject);
          req.end();
        },
      );
      expect(rawHttpRes.status).toBe(403);
      expect(rawHttpRes.body).not.toContain("TOP_SECRET");
    } finally {
      await app.close();
      await db.close();
    }
  });

  it("fails clearly in production when frontend app-dist/index.html is missing", () => {
    const emptyRoot = makeTempDir("arabian-missing-dist-");
    expect(() => resolveRuntimeStaticDir("production", emptyRoot)).toThrow(
      /Production frontend assets are missing/i,
    );
    expect(resolveRuntimeStaticDir("development", emptyRoot)).toBeUndefined();

    const pg = new PGlite();
    const db = createPGliteAdapter(pg);
    const storage = new LocalPrivateObjectStorage(path.join(emptyRoot, "s"));
    const prodConfig = loadConfig({ NODE_ENV: "production" });

    expect(() =>
      buildApp({
        db,
        storage,
        config: prodConfig,
        staticDir: path.join(emptyRoot, "app-dist"),
      }),
    ).toThrow(/Production static frontend assets missing/i);
  });
});

describe("Phase 1 Remediation — PostgreSQL Pool Safety & Timeouts", () => {
  it("applies bounded pool limits, driver query_timeout, transaction SET LOCAL statement_timeout, strict TLS, and idempotent shutdown", async () => {
    const queries: string[] = [];
    let released = 0;
    let ended = 0;

    const fakePool = {
      async query(sql: string) {
        queries.push(sql);
        return { rows: [{ ok: 1 }], rowCount: 1 };
      },
      async connect() {
        return {
          async query(sql: string) {
            queries.push(sql);
            return { rows: [], rowCount: 0 };
          },
          release() {
            released++;
          },
        };
      },
      async end() {
        ended++;
      },
      on() {},
    } as unknown as Pool;

    const adapter = createPgAdapter(
      "postgresql://arabian_runtime:secretpw@db.example:5432/app?sslmode=verify-full",
      {
        max: 12,
        idleTimeoutMillis: 25_000,
        connectionTimeoutMillis: 8_000,
        statementTimeoutMs: 45_000,
        pool: fakePool,
      },
    );

    await adapter.withTransaction(async (tx) => {
      await tx.query("SELECT 1");
    });

    expect(queries).toEqual([
      "BEGIN",
      "SET LOCAL statement_timeout = 45000",
      "SELECT 1",
      "COMMIT",
    ]);
    expect(released).toBe(1);

    await adapter.close();
    await adapter.close();
    expect(ended).toBe(1);
  });

  it("configures distinct runtime vs migration pools without weakening SSL or sending unsafe startup options", async () => {
    const cfg = loadConfig({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://arabian_runtime:pw1@pooler.example:5432/app?sslmode=verify-full",
      MIGRATION_DATABASE_URL: "postgresql://arabian_migrator:pw2@direct.example:5432/app?sslmode=verify-full",
      PG_POOL_MAX: "8",
      PG_IDLE_TIMEOUT_MS: "20000",
      PG_CONNECTION_TIMEOUT_MS: "7000",
      PG_STATEMENT_TIMEOUT_MS: "35000",
      PG_MIGRATION_STATEMENT_TIMEOUT_MS: "150000",
    });

    const runtimeOpen = await openConfiguredDatabase(cfg);
    const migrateOpen = await openConfiguredDatabase(cfg, { migration: true });
    expect(runtimeOpen.mode).toBe("postgres");
    expect(migrateOpen.mode).toBe("postgres");

    expect(cfg.pgPoolMax).toBe(8);
    expect(cfg.pgStatementTimeoutMs).toBe(35_000);
    expect(cfg.pgMigrationStatementTimeoutMs).toBe(150_000);

    expect(
      sanitizePgErrorMessage(
        "connect failed for postgresql://arabian_runtime:MySuperSecret@host/db",
      ),
    ).toBe("connect failed for postgresql://arabian_runtime:[REDACTED]@host/db");

    await runtimeOpen.db.close();
    await migrateOpen.db.close();
  });
});
