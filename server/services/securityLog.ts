import type { DbClient } from "../db/types.js";

export type SecuritySeverity = "INFO" | "WARN" | "HIGH";

export async function recordSecurityEvent(
  db: DbClient,
  params: {
    eventType: string;
    severity: SecuritySeverity;
    attemptedUserId?: string | null;
    actorUserId?: string | null;
    ipAddress?: string;
    userAgent?: string;
    detail?: Record<string, unknown>;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO security_events
      (event_type, severity, attempted_user_id, actor_user_id, ip_address, user_agent, detail_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      params.eventType,
      params.severity,
      params.attemptedUserId ?? null,
      params.actorUserId ?? null,
      (params.ipAddress ?? "").slice(0, 64),
      (params.userAgent ?? "").slice(0, 255),
      params.detail ? JSON.stringify(params.detail) : null,
    ],
  );
}

export async function recordAccountAudit(
  db: DbClient,
  params: {
    actorUserId: string | null;
    targetUserId: string | null;
    action: string;
    oldValue?: Record<string, unknown> | null;
    newValue?: Record<string, unknown> | null;
    ipAddress?: string;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO account_audit_logs
      (actor_user_id, target_user_id, action, old_value_json, new_value_json, ip_address)
     VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)`,
    [
      params.actorUserId,
      params.targetUserId,
      params.action,
      params.oldValue ? JSON.stringify(params.oldValue) : null,
      params.newValue ? JSON.stringify(params.newValue) : null,
      (params.ipAddress ?? "").slice(0, 64),
    ],
  );
}
