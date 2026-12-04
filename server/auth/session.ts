import crypto from "node:crypto";
import type { DbClient } from "../db/types.js";
import { generateOpaqueToken, sha256Hex } from "./password.js";

export type UserRole = "USER" | "ADMIN" | "DEVELOPER";

export interface AuthenticatedUser {
  id: string;
  userId: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  mustChangePassword: boolean;
  sessionId: string;
  sessionExpiresAt: string;
}

export async function createSession(
  db: DbClient,
  params: {
    userId: string;
    ttlHours: number;
    ipAddress: string;
    userAgent: string;
  },
): Promise<{ rawToken: string; sessionId: string; expiresAt: Date }> {
  const sessionId = crypto.randomUUID();
  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + params.ttlHours * 60 * 60 * 1000);

  await db.query(
    `INSERT INTO authentication_sessions
      (id, token_hash, user_id, expires_at, ip_address, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      sessionId,
      tokenHash,
      params.userId,
      expiresAt.toISOString(),
      params.ipAddress,
      params.userAgent.slice(0, 255),
    ],
  );

  return { rawToken, sessionId, expiresAt };
}

export async function validateSessionToken(
  db: DbClient,
  rawToken: string,
): Promise<AuthenticatedUser | null> {
  if (!rawToken || rawToken.length < 20) {
    return null;
  }

  const tokenHash = sha256Hex(rawToken);
  const result = await db.query<{
    session_id: string;
    expires_at: string | Date;
    revoked_at: string | Date | null;
    id: string;
    user_id: string;
    display_name: string;
    role: UserRole;
    is_active: boolean;
    must_change_password: boolean;
  }>(
    `SELECT
       s.id AS session_id,
       s.expires_at,
       s.revoked_at,
       u.id,
       u.user_id,
       u.display_name,
       u.role,
       u.is_active,
       u.must_change_password
     FROM authentication_sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1
     LIMIT 1`,
    [tokenHash],
  );

  const row = result.rows[0];
  if (!row) return null;
  if (row.revoked_at !== null) return null;
  if (!row.is_active) return null;

  const expiresMs = new Date(row.expires_at).getTime();
  if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
    return null;
  }

  await db.query(
    `UPDATE authentication_sessions SET last_seen_at = NOW() WHERE id = $1`,
    [row.session_id],
  );

  return {
    id: row.id,
    userId: row.user_id,
    displayName: row.display_name,
    role: row.role,
    isActive: row.is_active,
    mustChangePassword: row.must_change_password,
    sessionId: row.session_id,
    sessionExpiresAt: new Date(row.expires_at).toISOString(),
  };
}

export async function revokeSessionById(
  db: DbClient,
  sessionId: string,
  reason: string,
): Promise<void> {
  await db.query(
    `UPDATE authentication_sessions
     SET revoked_at = COALESCE(revoked_at, NOW()),
         revoked_reason = COALESCE(revoked_reason, $2)
     WHERE id = $1`,
    [sessionId, reason],
  );
}

export async function revokeAllUserSessions(
  db: DbClient,
  userId: string,
  reason: string,
  exceptSessionId?: string,
): Promise<void> {
  if (exceptSessionId) {
    await db.query(
      `UPDATE authentication_sessions
       SET revoked_at = NOW(), revoked_reason = $2
       WHERE user_id = $1 AND revoked_at IS NULL AND id <> $3`,
      [userId, reason, exceptSessionId],
    );
    return;
  }

  await db.query(
    `UPDATE authentication_sessions
     SET revoked_at = NOW(), revoked_reason = $2
     WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId, reason],
  );
}
