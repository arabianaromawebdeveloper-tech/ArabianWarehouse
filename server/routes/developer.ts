import type { FastifyInstance } from "fastify";
import { isValidTimezone, type AppConfig } from "../config.js";
import type { DbAdapter } from "../db/types.js";
import { getClientIp, requireRole } from "../middleware/auth.js";
import { recordAccountAudit } from "../services/securityLog.js";
import type { ObjectStorage } from "../storage/objectStorage.js";

export function registerDeveloperRoutes(
  app: FastifyInstance,
  deps: {
    db: DbAdapter;
    storage: ObjectStorage;
    config: AppConfig;
    recentErrors: Array<{ time: string; route: string; message: string }>;
  },
): void {
  const { db, storage, config, recentErrors } = deps;

  app.get("/api/developer/diagnostics", async (request, reply) => {
    const authUser = await requireRole(request, reply, db, config, ["DEVELOPER"]);
    if (!authUser) return;

    const dbStart = Date.now();
    let dbOk = false;
    try {
      await db.query("SELECT 1");
      dbOk = true;
    } catch {
      dbOk = false;
    }
    const dbLatencyMs = Date.now() - dbStart;

    const migrationsRes = await db.query<{
      version: string;
      applied_at: string | Date;
    }>("SELECT version, applied_at FROM schema_migrations ORDER BY version ASC");

    const statsRes = await db.query<{
      users_total: string | number;
      users_active: string | number;
      active_auth_sessions: string | number;
      manifest_uploads: string | number;
      scan_sessions_total: string | number;
      scan_sessions_active: string | number;
      scan_events_total: string | number;
      security_events_total: string | number;
    }>(`
      SELECT
        (SELECT COUNT(*)::int FROM users) AS users_total,
        (SELECT COUNT(*)::int FROM users WHERE is_active = TRUE) AS users_active,
        (SELECT COUNT(*)::int FROM authentication_sessions WHERE revoked_at IS NULL AND expires_at > NOW()) AS active_auth_sessions,
        (SELECT COUNT(*)::int FROM manifest_uploads) AS manifest_uploads,
        (SELECT COUNT(*)::int FROM scan_sessions) AS scan_sessions_total,
        (SELECT COUNT(*)::int FROM scan_sessions WHERE status = 'ACTIVE') AS scan_sessions_active,
        (SELECT COUNT(*)::int FROM scan_events) AS scan_events_total,
        (SELECT COUNT(*)::int FROM security_events) AS security_events_total
    `);

    const storageHealth = await storage.healthCheck();
    const s = statsRes.rows[0] ?? {};

    return {
      appVersion: config.appVersion,
      nodeVersion: process.version,
      nodeEnv: config.nodeEnv,
      uptimeSeconds: Math.floor(process.uptime()),
      database: { ok: dbOk, latencyMs: dbLatencyMs },
      storage: {
        driver: storage.driver,
        ok: storageHealth.ok,
        detail: storageHealth.detail,
      },
      migrations: migrationsRes.rows.map((m) => ({
        version: m.version,
        appliedAt: new Date(m.applied_at).toISOString(),
      })),
      counts: {
        usersTotal: Number(s.users_total ?? 0),
        usersActive: Number(s.users_active ?? 0),
        activeAuthSessions: Number(s.active_auth_sessions ?? 0),
        manifestUploads: Number(s.manifest_uploads ?? 0),
        scanSessionsTotal: Number(s.scan_sessions_total ?? 0),
        scanSessionsActive: Number(s.scan_sessions_active ?? 0),
        scanEventsTotal: Number(s.scan_events_total ?? 0),
        securityEventsTotal: Number(s.security_events_total ?? 0),
      },
      recentErrors: recentErrors.slice(-25).reverse(),
    };
  });

  app.get("/api/developer/config", async (request, reply) => {
    const authUser = await requireRole(request, reply, db, config, ["DEVELOPER"]);
    if (!authUser) return;

    const res = await db.query<{
      key: string;
      value_json: unknown;
      updated_at: string | Date;
    }>("SELECT key, value_json, updated_at FROM app_config ORDER BY key ASC");

    return {
      config: res.rows.map((r) => ({
        key: r.key,
        value: r.value_json,
        updatedAt: new Date(r.updated_at).toISOString(),
      })),
    };
  });

  app.patch<{
    Body: {
      stationTimezone?: string;
      maxUploadBytes?: number;
      maxManifestRows?: number;
      sessionTtlHours?: number;
      lockoutThreshold?: number;
      lockoutMinutes?: number;
    };
  }>("/api/developer/config", async (request, reply) => {
    const authUser = await requireRole(request, reply, db, config, ["DEVELOPER"]);
    if (!authUser) return;

    const updates: Array<[string, unknown]> = [];

    if (request.body?.stationTimezone !== undefined) {
      const tz = request.body.stationTimezone.trim();
      if (!isValidTimezone(tz)) {
        return reply.code(400).send({ error: "Invalid IANA timezone." });
      }
      updates.push(["station_timezone", tz]);
    }

    const intChecks: Array<[string, number | undefined, number, number]> = [
      ["max_upload_bytes", request.body?.maxUploadBytes, 1024 * 1024, 50 * 1024 * 1024],
      ["max_manifest_rows", request.body?.maxManifestRows, 100, 200_000],
      ["session_ttl_hours", request.body?.sessionTtlHours, 1, 72],
      ["lockout_threshold", request.body?.lockoutThreshold, 3, 20],
      ["lockout_minutes", request.body?.lockoutMinutes, 1, 1440],
    ];

    for (const [key, val, min, max] of intChecks) {
      if (val !== undefined) {
        if (!Number.isInteger(val) || val < min || val > max) {
          return reply
            .code(400)
            .send({ error: `${key} must be an integer between ${min} and ${max}.` });
        }
        updates.push([key, val]);
      }
    }

    if (!updates.length) {
      return reply.code(400).send({ error: "No configuration fields provided." });
    }

    const ip = getClientIp(request);

    await db.withTransaction(async (tx) => {
      for (const [key, value] of updates) {
        await tx.query(
          `INSERT INTO app_config (key, value_json, updated_by, updated_at)
           VALUES ($1, $2::jsonb, $3, NOW())
           ON CONFLICT (key) DO UPDATE
           SET value_json = EXCLUDED.value_json,
               updated_by = EXCLUDED.updated_by,
               updated_at = NOW()`,
          [key, JSON.stringify(value), authUser.id],
        );
      }

      await recordAccountAudit(tx, {
        actorUserId: authUser.id,
        targetUserId: null,
        action: "CONFIG_UPDATED",
        newValue: Object.fromEntries(updates),
        ipAddress: ip,
      });
    });

    const refreshed = await db.query<{
      key: string;
      value_json: unknown;
      updated_at: string | Date;
    }>("SELECT key, value_json, updated_at FROM app_config ORDER BY key ASC");

    return {
      config: refreshed.rows.map((r) => ({
        key: r.key,
        value: r.value_json,
        updatedAt: new Date(r.updated_at).toISOString(),
      })),
    };
  });

  app.get<{ Querystring: { severity?: string; limit?: string } }>(
    "/api/developer/security-events",
    async (request, reply) => {
      const authUser = await requireRole(request, reply, db, config, [
        "DEVELOPER",
      ]);
      if (!authUser) return;

      const severity =
        request.query?.severity === "INFO" ||
        request.query?.severity === "WARN" ||
        request.query?.severity === "HIGH"
          ? request.query.severity
          : null;
      const limit = Math.min(
        200,
        Math.max(1, Number.parseInt(request.query?.limit ?? "100", 10) || 100),
      );

      const res = await db.query<{
        id: string | number;
        event_type: string;
        severity: string;
        attempted_user_id: string | null;
        actor_user_id: string | null;
        actor_user_id_str: string | null;
        ip_address: string;
        user_agent: string;
        detail_json: unknown;
        created_at: string | Date;
      }>(
        `SELECT
           e.id, e.event_type, e.severity, e.attempted_user_id, e.actor_user_id,
           u.user_id AS actor_user_id_str,
           e.ip_address, e.user_agent, e.detail_json, e.created_at
         FROM security_events e
         LEFT JOIN users u ON u.id = e.actor_user_id
         ${severity ? "WHERE e.severity = $1" : ""}
         ORDER BY e.created_at DESC, e.id DESC
         LIMIT $${severity ? 2 : 1}`,
        severity ? [severity, limit] : [limit],
      );

      return {
        events: res.rows.map((e) => ({
          id: Number(e.id),
          eventType: e.event_type,
          severity: e.severity,
          attemptedUserId: e.attempted_user_id,
          actorUserId: e.actor_user_id_str,
          ipAddress: e.ip_address,
          userAgent: e.user_agent,
          detail: e.detail_json,
          createdAt: new Date(e.created_at).toISOString(),
        })),
      };
    },
  );
}
