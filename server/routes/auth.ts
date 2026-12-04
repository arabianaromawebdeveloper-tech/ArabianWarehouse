import type { FastifyInstance } from "fastify";
import {
  hashPassword,
  sha256Hex,
  validatePasswordStrength,
  verifyPassword,
} from "../auth/password.js";
import type { SlidingWindowRateLimiter } from "../auth/rateLimit.js";
import {
  createSession,
  revokeAllUserSessions,
  revokeSessionById,
  type UserRole,
} from "../auth/session.js";
import type { AppConfig } from "../config.js";
import type { DbAdapter } from "../db/types.js";
import { authenticateRequest, getClientIp } from "../middleware/auth.js";
import { recordAccountAudit, recordSecurityEvent } from "../services/securityLog.js";
import { getStationTimezone } from "../services/timezone.js";

function setSessionCookie(
  reply: {
    setCookie: (
      name: string,
      value: string,
      opts: Record<string, unknown>,
    ) => unknown;
  },
  config: AppConfig,
  rawToken: string,
  expiresAt: Date,
  isHttpsRequest: boolean,
): void {
  reply.setCookie(config.sessionCookieName, rawToken, {
    httpOnly: true,
    secure: config.nodeEnv === "production" || isHttpsRequest,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export function registerAuthRoutes(
  app: FastifyInstance,
  deps: {
    db: DbAdapter;
    config: AppConfig;
    loginRateLimiter: SlidingWindowRateLimiter;
  },
): void {
  const { db, config, loginRateLimiter } = deps;

  app.post<{
    Body: { userId?: string; password?: string };
  }>("/api/auth/login", async (request, reply) => {
    const ip = getClientIp(request);
    const ua = String(request.headers["user-agent"] ?? "");
    const rawUserId = String(request.body?.userId ?? "").trim();
    const rawPassword = String(request.body?.password ?? "");

    const ipRate = loginRateLimiter.consume(`ip:${ip}`);
    if (!ipRate.allowed) {
      await recordSecurityEvent(db, {
        eventType: "LOGIN_RATE_LIMITED",
        severity: "WARN",
        attemptedUserId: rawUserId || null,
        ipAddress: ip,
        userAgent: ua,
        detail: { scope: "ip" },
      });
      return reply
        .code(429)
        .header("Retry-After", String(ipRate.retryAfterSec))
        .send({ error: "Too many login attempts. Please wait and try again." });
    }

    if (!rawUserId || !rawPassword) {
      return reply.code(400).send({ error: "User ID and password are required." });
    }

    const userRate = loginRateLimiter.consume(`user:${ip}:${rawUserId.toUpperCase()}`);
    if (!userRate.allowed) {
      await recordSecurityEvent(db, {
        eventType: "LOGIN_RATE_LIMITED",
        severity: "WARN",
        attemptedUserId: rawUserId,
        ipAddress: ip,
        userAgent: ua,
        detail: { scope: "user" },
      });
      return reply
        .code(429)
        .header("Retry-After", String(userRate.retryAfterSec))
        .send({ error: "Too many login attempts. Please wait and try again." });
    }

    const userRes = await db.query<{
      id: string;
      user_id: string;
      display_name: string;
      password_hash: string;
      role: UserRole;
      is_active: boolean;
      must_change_password: boolean;
      failed_login_attempts: number;
      locked_until: string | Date | null;
    }>(
      `SELECT id, user_id, display_name, password_hash, role, is_active,
              must_change_password, failed_login_attempts, locked_until
       FROM users
       WHERE UPPER(user_id) = UPPER($1)
       LIMIT 1`,
      [rawUserId],
    );

    const user = userRes.rows[0];
    if (!user) {
      await recordSecurityEvent(db, {
        eventType: "LOGIN_FAILED",
        severity: "INFO",
        attemptedUserId: rawUserId,
        ipAddress: ip,
        userAgent: ua,
        detail: { reason: "unknown_user" },
      });
      return reply.code(401).send({ error: "Invalid User ID or password." });
    }

    if (
      user.locked_until &&
      new Date(user.locked_until).getTime() > Date.now()
    ) {
      await recordSecurityEvent(db, {
        eventType: "LOCKOUT_TRIGGERED",
        severity: "WARN",
        attemptedUserId: user.user_id,
        actorUserId: user.id,
        ipAddress: ip,
        userAgent: ua,
      });
      return reply.code(429).send({
        error: "Too many login attempts. Please wait and try again.",
      });
    }

    const validPassword = await verifyPassword(rawPassword, user.password_hash);
    if (!validPassword || !user.is_active) {
      if (!validPassword) {
        const nextAttempts = user.failed_login_attempts + 1;
        const shouldLock = nextAttempts >= config.lockoutThreshold;
        const lockUntil = shouldLock
          ? new Date(Date.now() + config.lockoutMinutes * 60 * 1000).toISOString()
          : null;

        await db.query(
          `UPDATE users
           SET failed_login_attempts = $2,
               locked_until = $3,
               updated_at = NOW()
           WHERE id = $1`,
          [user.id, nextAttempts, lockUntil],
        );

        await recordSecurityEvent(db, {
          eventType: shouldLock ? "LOCKOUT_TRIGGERED" : "LOGIN_FAILED",
          severity: shouldLock ? "HIGH" : "WARN",
          attemptedUserId: user.user_id,
          actorUserId: user.id,
          ipAddress: ip,
          userAgent: ua,
          detail: {
            reason: "bad_password",
            failedAttempts: nextAttempts,
          },
        });
      } else {
        await recordSecurityEvent(db, {
          eventType: "LOGIN_FAILED",
          severity: "WARN",
          attemptedUserId: user.user_id,
          actorUserId: user.id,
          ipAddress: ip,
          userAgent: ua,
          detail: { reason: "inactive_account" },
        });
      }

      return reply.code(401).send({ error: "Invalid User ID or password." });
    }

    // Revoke stale existing cookie session if present (session rotation on login)
    const oldToken = request.cookies?.[config.sessionCookieName];
    if (oldToken) {
      await db.query(
        `UPDATE authentication_sessions
         SET revoked_at = COALESCE(revoked_at, NOW()),
             revoked_reason = COALESCE(revoked_reason, 'LOGIN_ROTATION')
         WHERE token_hash = $1`,
        [sha256Hex(oldToken)],
      );
    }

    await db.query(
      `UPDATE users
       SET failed_login_attempts = 0, locked_until = NULL, updated_at = NOW()
       WHERE id = $1`,
      [user.id],
    );

    const session = await createSession(db, {
      userId: user.id,
      ttlHours: config.sessionTtlHours,
      ipAddress: ip,
      userAgent: ua,
    });

    await recordSecurityEvent(db, {
      eventType: "LOGIN_SUCCESS",
      severity: "INFO",
      attemptedUserId: user.user_id,
      actorUserId: user.id,
      ipAddress: ip,
      userAgent: ua,
    });

    const isHttps =
      request.protocol === "https" ||
      request.headers["x-forwarded-proto"] === "https";
    setSessionCookie(reply, config, session.rawToken, session.expiresAt, isHttps);

    const stationTimezone = await getStationTimezone(db, config.stationTimezone);

    return {
      user: {
        id: user.id,
        userId: user.user_id,
        displayName: user.display_name,
        role: user.role,
        mustChangePassword: user.must_change_password,
        sessionExpiresAt: session.expiresAt.toISOString(),
      },
      stationTimezone,
    };
  });

  app.get("/api/auth/me", async (request, reply) => {
    const authUser = await authenticateRequest(request, reply, db, config);
    if (!authUser) return;

    const stationTimezone = await getStationTimezone(db, config.stationTimezone);
    return {
      user: {
        id: authUser.id,
        userId: authUser.userId,
        displayName: authUser.displayName,
        role: authUser.role,
        mustChangePassword: authUser.mustChangePassword,
        sessionExpiresAt: authUser.sessionExpiresAt,
      },
      stationTimezone,
    };
  });

  app.post("/api/auth/logout", async (request, reply) => {
    const token = request.cookies?.[config.sessionCookieName];
    if (token) {
      const res = await db.query<{ id: string; user_id: string }>(
        `SELECT id, user_id FROM authentication_sessions
         WHERE token_hash = $1 AND revoked_at IS NULL LIMIT 1`,
        [sha256Hex(token)],
      );
      const session = res.rows[0];
      if (session) {
        await revokeSessionById(db, session.id, "LOGOUT");
        await recordSecurityEvent(db, {
          eventType: "LOGOUT",
          severity: "INFO",
          actorUserId: session.user_id,
          ipAddress: getClientIp(request),
          userAgent: String(request.headers["user-agent"] ?? ""),
        });
      }
    }

    reply.clearCookie(config.sessionCookieName, { path: "/" });
    return { ok: true };
  });

  app.post<{
    Body: { currentPassword?: string; newPassword?: string };
  }>("/api/auth/change-password", async (request, reply) => {
    const authUser = await authenticateRequest(request, reply, db, config);
    if (!authUser) return;

    const currentPassword = String(request.body?.currentPassword ?? "");
    const newPassword = String(request.body?.newPassword ?? "");

    const policyError = validatePasswordStrength(newPassword);
    if (policyError) {
      return reply.code(400).send({ error: policyError });
    }

    const userRes = await db.query<{ password_hash: string }>(
      "SELECT password_hash FROM users WHERE id = $1 LIMIT 1",
      [authUser.id],
    );
    const hash = userRes.rows[0]?.password_hash;
    if (!hash || !(await verifyPassword(currentPassword, hash))) {
      return reply.code(401).send({ error: "Current password is incorrect." });
    }

    const nextHash = await hashPassword(newPassword);
    const ip = getClientIp(request);
    const ua = String(request.headers["user-agent"] ?? "");

    await db.withTransaction(async (tx) => {
      await tx.query(
        `UPDATE users
         SET password_hash = $2,
             must_change_password = FALSE,
             failed_login_attempts = 0,
             locked_until = NULL,
             updated_at = NOW()
         WHERE id = $1`,
        [authUser.id, nextHash],
      );
      await revokeAllUserSessions(tx, authUser.id, "PASSWORD_CHANGED");
      await recordAccountAudit(tx, {
        actorUserId: authUser.id,
        targetUserId: authUser.id,
        action: "PASSWORD_CHANGED",
        ipAddress: ip,
      });
    });

    const newSession = await createSession(db, {
      userId: authUser.id,
      ttlHours: config.sessionTtlHours,
      ipAddress: ip,
      userAgent: ua,
    });

    const isHttps =
      request.protocol === "https" ||
      request.headers["x-forwarded-proto"] === "https";
    setSessionCookie(
      reply,
      config,
      newSession.rawToken,
      newSession.expiresAt,
      isHttps,
    );

    return {
      ok: true,
      user: {
        ...authUser,
        mustChangePassword: false,
        sessionExpiresAt: newSession.expiresAt.toISOString(),
      },
    };
  });

  app.post<{
    Body: { token?: string; newPassword?: string };
  }>("/api/auth/reset-password", async (request, reply) => {
    const rawToken = String(request.body?.token ?? "").trim();
    const newPassword = String(request.body?.newPassword ?? "");
    const ip = getClientIp(request);
    const ua = String(request.headers["user-agent"] ?? "");

    const resetRate = loginRateLimiter.consume(`reset:${ip}`);
    if (!resetRate.allowed) {
      await recordSecurityEvent(db, {
        eventType: "RESET_RATE_LIMITED",
        severity: "WARN",
        ipAddress: ip,
        userAgent: ua,
      });
      return reply
        .code(429)
        .header("Retry-After", String(resetRate.retryAfterSec))
        .send({ error: "Too many reset attempts. Please wait and try again." });
    }

    if (!rawToken || rawToken.length < 16) {
      return reply.code(400).send({ error: "Invalid reset token." });
    }

    const policyError = validatePasswordStrength(newPassword);
    if (policyError) {
      return reply.code(400).send({ error: policyError });
    }

    const tokenHash = sha256Hex(rawToken);
    const precheck = await db.query<{
      id: string;
      expires_at: string | Date;
      used_at: string | Date | null;
    }>(
      `SELECT id, expires_at, used_at
       FROM password_reset_tokens
       WHERE token_hash = $1
       LIMIT 1`,
      [tokenHash],
    );
    const existingToken = precheck.rows[0];
    if (
      !existingToken ||
      existingToken.used_at !== null ||
      new Date(existingToken.expires_at).getTime() <= Date.now()
    ) {
      return reply.code(400).send({
        error: "Reset token is invalid, expired, or already used.",
      });
    }

    const nextHash = await hashPassword(newPassword);

    const updatedUserId = await db.withTransaction(async (tx) => {
      const tokenRes = await tx.query<{
        id: string;
        user_id: string;
        expires_at: string | Date;
        used_at: string | Date | null;
      }>(
        `SELECT id, user_id, expires_at, used_at
         FROM password_reset_tokens
         WHERE token_hash = $1
         FOR UPDATE`,
        [tokenHash],
      );

      const row = tokenRes.rows[0];
      if (
        !row ||
        row.used_at !== null ||
        new Date(row.expires_at).getTime() <= Date.now()
      ) {
        return null;
      }

      await tx.query(
        "UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1",
        [row.id],
      );
      await tx.query(
        `UPDATE users
         SET password_hash = $2,
             must_change_password = FALSE,
             failed_login_attempts = 0,
             locked_until = NULL,
             updated_at = NOW()
         WHERE id = $1`,
        [row.user_id, nextHash],
      );
      await revokeAllUserSessions(tx, row.user_id, "PASSWORD_RESET_COMPLETED");
      await recordAccountAudit(tx, {
        actorUserId: row.user_id,
        targetUserId: row.user_id,
        action: "PASSWORD_RESET_COMPLETED",
        ipAddress: ip,
      });

      return row.user_id;
    });

    if (!updatedUserId) {
      return reply.code(400).send({
        error: "Reset token is invalid, expired, or already used.",
      });
    }

    return { ok: true };
  });
}
