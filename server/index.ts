import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";
import fastifyCookie from "@fastify/cookie";
import fastifyMultipart from "@fastify/multipart";
import Fastify, { type FastifyInstance } from "fastify";
import { SlidingWindowRateLimiter } from "./auth/rateLimit.js";
import type { AppConfig } from "./config.js";
import type { DbAdapter } from "./db/types.js";
import { verifyCsrfOrigin } from "./middleware/auth.js";
import { registerAdminRoutes } from "./routes/admin.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerDeveloperRoutes } from "./routes/developer.js";
import { registerHealthRoutes } from "./routes/health.js";
import { registerPortalRoutes } from "./routes/portals.js";
import { registerSessionRoutes } from "./routes/sessions.js";
import type { ObjectStorage } from "./storage/objectStorage.js";

const MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const HASHED_ASSET_RE = /(?:^|\/)assets\/.+-[A-Za-z0-9_-]{6,}\.[a-z0-9]+$/i;

function isTraversalAttempt(rawPath: string, decodedPath: string): boolean {
  if (rawPath.includes("\0") || decodedPath.includes("\0")) return true;
  if (rawPath.includes("\\") || decodedPath.includes("\\")) return true;
  const rawSegments = rawPath.split("/");
  const decodedSegments = decodedPath.split("/");
  return (
    rawSegments.some((seg) => seg === ".." || seg.toLowerCase() === "%2e%2e") ||
    decodedSegments.some((seg) => seg === "..")
  );
}

function cacheControlForAsset(cleanRelativePath: string): string {
  if (cleanRelativePath === "index.html") {
    return "no-store, no-cache, must-revalidate";
  }
  if (HASHED_ASSET_RE.test(cleanRelativePath)) {
    return "public, max-age=31536000, immutable";
  }
  return "public, max-age=3600";
}

export interface BuildAppOptions {
  db: DbAdapter;
  storage: ObjectStorage;
  config: AppConfig;
  staticDir?: string;
  enableLogger?: boolean;
}

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const { db, storage, config, staticDir, enableLogger = false } = options;

  const app = Fastify({
    trustProxy: config.trustProxy,
    logger: enableLogger
      ? {
          level: "info",
          redact: {
            paths: [
              "req.headers.cookie",
              "req.headers.authorization",
              "*.password",
              "*.currentPassword",
              "*.newPassword",
              "*.passwordHash",
              "*.resetToken",
            ],
            censor: "[REDACTED]",
          },
        }
      : false,
  });

  const loginRateLimiter = new SlidingWindowRateLimiter(
    config.rateLimitWindowMs,
    config.rateLimitMaxAttempts,
  );
  const recentErrors: Array<{ time: string; route: string; message: string }> =
    [];

  app.register(fastifyCookie);
  app.register(fastifyMultipart, {
    limits: {
      fileSize: config.maxUploadBytes + 4096,
      files: 1,
      fields: 5,
    },
  });

  app.addHook("onSend", async (request, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("Permissions-Policy", "camera=(self), microphone=()");
    reply.header(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' blob: data:",
        "connect-src 'self'",
        "media-src 'self' blob:",
        "object-src 'none'",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join("; "),
    );
    if (
      config.nodeEnv === "production" ||
      request.protocol === "https" ||
      request.headers["x-forwarded-proto"] === "https"
    ) {
      reply.header(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubDomains",
      );
    }
    return payload;
  });

  app.addHook("onRequest", async (request, reply) => {
    if (request.url.startsWith("/api/")) {
      const ok = verifyCsrfOrigin(request, reply, config, db);
      if (!ok) return reply;
    }
  });

  app.setErrorHandler((error, request, reply) => {
    const err = error as { statusCode?: number; message?: string };
    const statusCode =
      typeof err.statusCode === "number" && err.statusCode >= 400
        ? err.statusCode
        : 500;
    const message =
      statusCode >= 500
        ? "Internal server error."
        : err.message || "Request error.";

    if (statusCode >= 500) {
      recentErrors.push({
        time: new Date().toISOString(),
        route: request.url.split("?")[0] ?? "/",
        message: err.message || "Unhandled error",
      });
      if (recentErrors.length > 50) {
        recentErrors.shift();
      }
      if (app.log) {
        app.log.error({ err: error, route: request.url }, "Server error");
      }
    }

    return reply.code(statusCode).send({ error: message });
  });

  registerHealthRoutes(app, { db, storage, config });
  registerAuthRoutes(app, { db, config, loginRateLimiter });
  registerPortalRoutes(app, { db, config });
  registerSessionRoutes(app, { db, storage, config });
  registerAdminRoutes(app, { db, storage, config });
  registerDeveloperRoutes(app, { db, storage, config, recentErrors });

  if (staticDir) {
    const resolvedStatic = path.resolve(staticDir);
    const indexHtmlPath = path.join(resolvedStatic, "index.html");
    const hasStaticBundle = fs.existsSync(indexHtmlPath);

    if (config.nodeEnv === "production" && !hasStaticBundle) {
      throw new Error(
        `Production static frontend assets missing at ${indexHtmlPath}`,
      );
    }

    if (hasStaticBundle) {
      app.get("/*", async (request, reply) => {
        const rawTarget = (request.raw.url ?? request.url).split("?")[0] ?? "/";
        const rawPath = request.url.split("?")[0] ?? "/";
        if (rawPath === "/api" || rawPath.startsWith("/api/")) {
          return reply.code(404).send({ error: "API route not found." });
        }

        let decodedTarget: string;
        let decodedPath: string;
        try {
          decodedTarget = decodeURIComponent(rawTarget);
          decodedPath = decodeURIComponent(rawPath);
        } catch {
          return reply.code(400).send({ error: "Malformed request path." });
        }

        if (
          isTraversalAttempt(rawTarget, decodedTarget) ||
          isTraversalAttempt(rawPath, decodedPath)
        ) {
          return reply.code(403).send({ error: "Invalid asset path." });
        }

        const cleanUrl = decodedPath.replace(/^\/+/, "");
        if (cleanUrl) {
          const candidate = path.resolve(resolvedStatic, cleanUrl);
          if (
            candidate !== resolvedStatic &&
            !candidate.startsWith(resolvedStatic + path.sep)
          ) {
            return reply.code(403).send({ error: "Invalid asset path." });
          }

          try {
            const stat = await fsPromises.stat(candidate);
            if (stat.isFile()) {
              const ext = path.extname(candidate).toLowerCase();
              const mime = MIME_BY_EXT[ext] ?? "application/octet-stream";
              return reply
                .type(mime)
                .header("Cache-Control", cacheControlForAsset(cleanUrl))
                .send(fs.createReadStream(candidate));
            }
          } catch {
            // Fall through cleanly to asset 404 or SPA index.html
          }

          if (cleanUrl.startsWith("assets/")) {
            return reply.code(404).send({ error: "Asset not found." });
          }
        }

        try {
          const indexStat = await fsPromises.stat(indexHtmlPath);
          if (indexStat.isFile()) {
            return reply
              .type("text/html; charset=utf-8")
              .header("Cache-Control", "no-store, no-cache, must-revalidate")
              .send(fs.createReadStream(indexHtmlPath));
          }
        } catch {
          // Fall through to 404
        }
        return reply.code(404).send({ error: "Not found." });
      });
    }
  }

  return app;
}
