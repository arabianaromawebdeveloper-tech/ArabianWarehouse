// @vitest-environment node
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it, vi } from "vitest";
import vercelHandler from "../api/index.js";
import { hashPassword } from "../server/auth/password.js";
import { loadConfig } from "../server/config.js";
import { createPGliteAdapter } from "../server/db/client.js";
import { runMigrations } from "../server/db/migrate.js";
import { buildApp } from "../server/index.js";
import {
  normalizeVercelRequestUrl,
  resetServerlessCacheForTest,
  setServerlessDbOverrideForTest,
} from "../server/serverless.js";
import { LocalPrivateObjectStorage } from "../server/storage/objectStorage.js";
import { extractApiErrorMessage } from "../src/app/auth/api.js";

const tempDirs: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  setServerlessDbOverrideForTest(null);
  await resetServerlessCacheForTest();
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Vercel Fastify Serverless Integration", () => {
  it("resolves Vercel production defaults (trustProxy, HTTPS APP_ORIGIN, bounded serverless pool) without breaking local dev", () => {
    const vercelProd = loadConfig({
      NODE_ENV: "production",
      VERCEL: "1",
      VERCEL_ENV: "production",
      VERCEL_PROJECT_PRODUCTION_URL: "arabian-warehouse.vercel.app",
    });
    expect(vercelProd.trustProxy).toBe(true);
    expect(vercelProd.appOrigin).toBe("https://arabian-warehouse.vercel.app");
    expect(vercelProd.pgPoolMax).toBe(5);

    const localDev = loadConfig({ NODE_ENV: "development" });
    expect(localDev.trustProxy).toBe(false);
    expect(localDev.appOrigin).toBe("https://localhost:5173");
    expect(localDev.pgPoolMax).toBe(10);
  });

  it("normalizes Vercel rewritten /api/index?__vercel_path=... URLs back to /api/... with query params intact", () => {
    expect(
      normalizeVercelRequestUrl("/api/index?__vercel_path=auth/login"),
    ).toBe("/api/auth/login");
    expect(
      normalizeVercelRequestUrl(
        "/api/index?__vercel_path=admin/reports/overview&date=2026-12-04",
      ),
    ).toBe("/api/admin/reports/overview?date=2026-12-04");
    expect(normalizeVercelRequestUrl("/api/auth/me")).toBe("/api/auth/me");
  });

  it("validates vercel.json buildCommand, app-dist outputDirectory, API rewrite ordering, and SPA fallback", () => {
    const raw = fs.readFileSync(
      path.resolve(process.cwd(), "vercel.json"),
      "utf8",
    );
    const parsed = JSON.parse(raw) as {
      buildCommand: string;
      outputDirectory: string;
      rewrites: Array<{ source: string; destination: string }>;
    };
    expect(parsed.buildCommand).toBe("npm run build:app");
    expect(parsed.outputDirectory).toBe("app-dist");
    expect(parsed.rewrites[0]?.source).toBe("/api/(.*)");
    expect(parsed.rewrites[0]?.destination).toContain("/api/index");
    expect(parsed.rewrites[1]?.destination).toBe("/index.html");
  });

  it("routes /api/health, /api/auth/me, and /api/auth/login cleanly through the Vercel serverless handler without app.listen()", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arabian-vercel-test-"));
    tempDirs.push(dir);

    const pg = new PGlite();
    const db = createPGliteAdapter(pg);
    await runMigrations(db);

    const pwHash = await hashPassword("WarehousePass1");
    await db.query(
      `INSERT INTO users (id, user_id, display_name, password_hash, role, is_active)
       VALUES ($1, 'DEV001', 'Lead Developer', $2, 'DEVELOPER', TRUE)`,
      [crypto.randomUUID(), pwHash],
    );

    setServerlessDbOverrideForTest(async () => ({
      db,
      mode: "postgres",
    }));

    const prevEnv = { ...process.env };
    process.env.NODE_ENV = "production";
    process.env.VERCEL = "1";
    process.env.DATABASE_URL =
      "postgresql://arabian_runtime:pw@db.example:5432/app?sslmode=verify-full";
    process.env.APP_ORIGIN = "https://arabian-warehouse.vercel.app";
    process.env.STORAGE_DRIVER = "s3";
    process.env.S3_BUCKET = "arabian-bucket";
    process.env.S3_REGION = "us-east-2";
    process.env.S3_ENDPOINT = "https://storage.example.com";
    process.env.S3_ACCESS_KEY_ID = "key123";
    process.env.S3_SECRET_ACCESS_KEY = "secret123";

    const server = http.createServer((req, res) => {
      void vercelHandler(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const healthRes = await fetch(
        `${baseUrl}/api/index?__vercel_path=health`,
      );
      expect(healthRes.status).toBe(200);
      expect((await healthRes.json()).status).toBe("ok");

      const meUnauth = await fetch(`${baseUrl}/api/auth/me`);
      expect(meUnauth.status).toBe(401);
      expect(await meUnauth.json()).toEqual({
        error: "Authentication required",
      });

      const csrfBlocked = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil-attacker.example",
        },
        body: JSON.stringify({ userId: "DEV001", password: "WarehousePass1" }),
      });
      expect(csrfBlocked.status).toBe(403);

      const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://arabian-warehouse.vercel.app",
        },
        body: JSON.stringify({ userId: "DEV001", password: "WrongPassword1" }),
      });
      expect(badLogin.status).toBe(401);
      expect(await badLogin.json()).toEqual({
        error: "Invalid User ID or password.",
      });

      const goodLogin = await fetch(
        `${baseUrl}/api/index?__vercel_path=auth/login`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "https://arabian-warehouse.vercel.app",
            "x-forwarded-proto": "https",
          },
          body: JSON.stringify({
            userId: "DEV001",
            password: "WarehousePass1",
          }),
        },
      );
      expect(goodLogin.status).toBe(200);
      const loginJson = (await goodLogin.json()) as {
        user: { userId: string; role: string };
      };
      expect(loginJson.user.userId).toBe("DEV001");
      expect(loginJson.user.role).toBe("DEVELOPER");

      const setCookie = goodLogin.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("Secure");
      expect(setCookie).toContain("SameSite=Lax");
      const cookiePair = setCookie.split(";")[0] ?? "";

      const meAuthed = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Cookie: cookiePair },
      });
      expect(meAuthed.status).toBe(200);
      expect((await meAuthed.json()).user.userId).toBe("DEV001");
    } finally {
      server.close();
      await resetServerlessCacheForTest();
      for (const k of Object.keys(process.env)) {
        if (!(k in prevEnv)) delete process.env[k];
      }
      Object.assign(process.env, prevEnv);
    }
  });

  it("formats meaningful client error messages for Fastify JSON, Vercel NOT_FOUND, and gateway errors", () => {
    const jsonErr = extractApiErrorMessage(
      { status: 401, headers: new Headers() },
      { error: "Invalid User ID or password." },
      "",
    );
    expect(jsonErr).toBe("Invalid User ID or password.");

    const vercelNotFound = extractApiErrorMessage(
      {
        status: 404,
        headers: new Headers({ "x-vercel-error": "NOT_FOUND" }),
      },
      {},
      "The page could not be found\nNOT_FOUND",
    );
    expect(vercelNotFound).toContain("API service unreachable (HTTP 404)");

    const gateway503 = extractApiErrorMessage(
      { status: 503, headers: new Headers() },
      {},
      "<html>503</html>",
    );
    expect(gateway503).toContain("Backend API temporarily unavailable (HTTP 503)");
  });

  it("prevents staticDir fallback in buildApp when serverless omits staticDir", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arabian-api-only-"));
    tempDirs.push(dir);
    const pg = new PGlite();
    const db = createPGliteAdapter(pg);
    const storage = new LocalPrivateObjectStorage(dir);
    const app = buildApp({
      db,
      storage,
      config: loadConfig({ NODE_ENV: "production" }),
      staticDir: undefined,
    });
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    const miss = await app.inject({ method: "GET", url: "/" });
    expect(miss.statusCode).toBe(404);
    await app.close();
    await db.close();
  });
});
