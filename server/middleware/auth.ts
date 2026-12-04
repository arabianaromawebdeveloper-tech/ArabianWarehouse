import type { FastifyReply, FastifyRequest } from "fastify";
import {
  type AuthenticatedUser,
  type UserRole,
  validateSessionToken,
} from "../auth/session.js";
import type { AppConfig } from "../config.js";
import type { DbAdapter } from "../db/types.js";
import { recordSecurityEvent } from "../services/securityLog.js";

declare module "fastify" {
  interface FastifyRequest {
    authUser?: AuthenticatedUser;
  }
}

export function getClientIp(request: FastifyRequest): string {
  return request.ip || "unknown";
}

function isAllowedOrigin(origin: string, config: AppConfig): boolean {
  const allowedOrigin = new URL(config.appOrigin).origin;
  if (origin === allowedOrigin) return true;

  // In non-production dev/test, only permit explicit localhost or RFC-1918 LAN HTTPS dev origins.
  if (config.nodeEnv !== "production") {
    try {
      const parsed = new URL(origin);
      if (parsed.protocol !== "https:") return false;
      const host = parsed.hostname;
      if (
        host === "localhost" ||
        host === "127.0.0.1" ||
        host.startsWith("192.168.") ||
        host.startsWith("10.") ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host)
      ) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

export function verifyCsrfOrigin(
  request: FastifyRequest,
  reply: FastifyReply,
  config: AppConfig,
  db: DbAdapter,
): boolean {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return true;
  }

  const originHeader = request.headers.origin;
  const refererHeader = request.headers.referer;

  if (originHeader) {
    if (isAllowedOrigin(originHeader, config)) return true;
    void recordSecurityEvent(db, {
      eventType: "CSRF_ORIGIN_BLOCKED",
      severity: "HIGH",
      actorUserId: request.authUser?.id ?? null,
      ipAddress: getClientIp(request),
      userAgent: String(request.headers["user-agent"] ?? ""),
      detail: { origin: originHeader, path: request.url },
    });
    void reply.code(403).send({ error: "Invalid request origin" });
    return false;
  }

  if (refererHeader) {
    try {
      const refOrigin = new URL(refererHeader).origin;
      if (isAllowedOrigin(refOrigin, config)) return true;
      void reply.code(403).send({ error: "Invalid request referer" });
      return false;
    } catch {
      void reply.code(403).send({ error: "Malformed request referer" });
      return false;
    }
  }

  // Non-browser test clients (.inject) omit Origin/Referer unless explicitly testing browser CSRF;
  // Require strict Origin when cookies are sent by a browser (`sec-fetch-site`).
  const secFetchSite = request.headers["sec-fetch-site"];
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    void reply.code(403).send({ error: "Cross-site state change blocked" });
    return false;
  }

  return true;
}

export async function authenticateRequest(
  request: FastifyRequest,
  reply: FastifyReply,
  db: DbAdapter,
  config: AppConfig,
): Promise<AuthenticatedUser | null> {
  const token = request.cookies?.[config.sessionCookieName];
  if (!token) {
    void reply.code(401).send({ error: "Authentication required" });
    return null;
  }

  const user = await validateSessionToken(db, token);
  if (!user) {
    reply.clearCookie(config.sessionCookieName, { path: "/" });
    void reply.code(401).send({ error: "Session expired or invalid" });
    return null;
  }

  request.authUser = user;
  return user;
}

export async function requireReadyAuth(
  request: FastifyRequest,
  reply: FastifyReply,
  db: DbAdapter,
  config: AppConfig,
): Promise<AuthenticatedUser | null> {
  const user = await authenticateRequest(request, reply, db, config);
  if (!user) return null;

  if (user.mustChangePassword) {
    void reply.code(403).send({
      error: "Password change required before continuing",
      code: "MUST_CHANGE_PASSWORD",
    });
    return null;
  }

  return user;
}

export async function requireRole(
  request: FastifyRequest,
  reply: FastifyReply,
  db: DbAdapter,
  config: AppConfig,
  allowedRoles: readonly UserRole[],
): Promise<AuthenticatedUser | null> {
  const user = await requireReadyAuth(request, reply, db, config);
  if (!user) return null;

  if (!allowedRoles.includes(user.role)) {
    await recordSecurityEvent(db, {
      eventType: "FORBIDDEN_ROLE_ACCESS",
      severity: "WARN",
      actorUserId: user.id,
      ipAddress: getClientIp(request),
      userAgent: String(request.headers["user-agent"] ?? ""),
      detail: { role: user.role, required: allowedRoles, path: request.url },
    });
    void reply.code(403).send({ error: "Insufficient permissions" });
    return null;
  }

  return user;
}

export async function rejectImmutableManifestMutation(
  request: FastifyRequest,
  reply: FastifyReply,
  db: DbAdapter,
  config: AppConfig,
  options: {
    requireAdminRole?: boolean;
    collectionMethodOnly?: boolean;
    errorForForbidden: string;
    errorForMethodNotAllowed?: string;
  },
): Promise<void> {
  const authUser = options.requireAdminRole
    ? await requireRole(request, reply, db, config, ["ADMIN", "DEVELOPER"])
    : await requireReadyAuth(request, reply, db, config);
  if (!authUser) return;

  const rawTarget = (request.params as { id?: string } | undefined)?.id;
  const safeTargetId =
    rawTarget && /^[0-9a-f-]{36}$/i.test(rawTarget) ? rawTarget : null;

  await recordSecurityEvent(db, {
    eventType: "MANIFEST_MUTATION_BLOCKED",
    severity: "WARN",
    actorUserId: authUser.id,
    ipAddress: getClientIp(request),
    userAgent: String(request.headers["user-agent"] ?? ""),
    detail: {
      method: request.method.toUpperCase(),
      route: request.routeOptions?.url ?? request.url.split("?")[0],
      role: authUser.role,
      targetId: safeTargetId,
    },
  });

  if (options.collectionMethodOnly || authUser.role === "DEVELOPER") {
    void reply.code(405).send({
      error:
        options.errorForMethodNotAllowed ??
        "Uploaded manifests are immutable; mutation HTTP methods are not permitted.",
    });
    return;
  }

  void reply.code(403).send({ error: options.errorForForbidden });
}
