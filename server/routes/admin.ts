import crypto from "node:crypto";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import {
  generateOpaqueToken,
  hashPassword,
  sha256Hex,
  validatePasswordStrength,
} from "../auth/password.js";
import { revokeAllUserSessions, type UserRole } from "../auth/session.js";
import type { AppConfig } from "../config.js";
import type { DbAdapter } from "../db/types.js";
import {
  getClientIp,
  rejectImmutableManifestMutation,
  requireRole,
} from "../middleware/auth.js";
import { sanitizeOriginalFilename } from "../services/manifestParser.js";
import { recordAccountAudit, recordSecurityEvent } from "../services/securityLog.js";
import { formatReportDate, getStationTimezone } from "../services/timezone.js";
import type { ObjectStorage } from "../storage/objectStorage.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parsePortalSlotParam(raw: string | undefined): number | null {
  if (!raw || !/^[1-5]$/.test(raw.trim())) {
    return null;
  }
  return Number.parseInt(raw.trim(), 10);
}

function parseReportDateQuery(
  raw: string | undefined,
  tz: string,
): { ok: true; date: string } | { ok: false; error: string } {
  const value = raw?.trim();
  if (!value) {
    return { ok: true, date: formatReportDate(new Date(), tz) };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return { ok: false, error: "date query must match YYYY-MM-DD." };
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    return { ok: false, error: "date query is not a valid calendar date." };
  }
  return { ok: true, date: value };
}

function parseBoundedPagination(
  rawLimit: string | undefined,
  rawOffset: string | undefined,
  defaultLimit = 100,
): { ok: true; limit: number; offset: number } | { ok: false; error: string } {
  let limit = defaultLimit;
  if (rawLimit !== undefined && rawLimit.trim() !== "") {
    if (!/^\d+$/.test(rawLimit.trim())) {
      return { ok: false, error: "limit must be a positive integer." };
    }
    const parsedLimit = Number.parseInt(rawLimit.trim(), 10);
    if (parsedLimit < 1) {
      return { ok: false, error: "limit must be at least 1." };
    }
    limit = Math.min(200, parsedLimit);
  }

  let offset = 0;
  if (rawOffset !== undefined && rawOffset.trim() !== "") {
    if (!/^\d+$/.test(rawOffset.trim())) {
      return { ok: false, error: "offset must be a non-negative integer." };
    }
    offset = Number.parseInt(rawOffset.trim(), 10);
  }

  return { ok: true, limit, offset };
}

function escapeLikePattern(raw: string): string {
  return raw
    .trim()
    .slice(0, 64)
    .replaceAll("\\", "\\\\")
    .replaceAll("%", "\\%")
    .replaceAll("_", "\\_");
}

export function registerAdminRoutes(
  app: FastifyInstance,
  deps: { db: DbAdapter; storage: ObjectStorage; config: AppConfig },
): void {
  const { db, storage, config } = deps;

  app.get<{
    Querystring: { date?: string };
  }>("/api/admin/reports/overview", async (request, reply) => {
    const authUser = await requireRole(request, reply, db, config, [
      "ADMIN",
      "DEVELOPER",
    ]);
    if (!authUser) return;

    const tz = await getStationTimezone(db, config.stationTimezone);
    const rawDate = request.query?.date?.trim() ?? "";
    let selectedDate: string | null = null;
    if (rawDate.length > 0) {
      const parsedDate = parseReportDateQuery(rawDate, tz);
      if (!parsedDate.ok) {
        return reply.code(400).send({ error: parsedDate.error });
      }
      selectedDate = parsedDate.date;
    }

    const sessionWhere = selectedDate ? "WHERE s.report_date = $1" : "";
    const params: unknown[] = selectedDate ? [selectedDate] : [];

    const portalsRes = await db.query<{
      slot_number: number;
      code: string;
      name: string;
      is_active: boolean;
    }>(
      "SELECT slot_number, code, name, is_active FROM portals ORDER BY slot_number ASC",
    );

    const kpiRes = await db.query<{
      total_sessions: string | number;
      active_sessions: string | number;
      completed_sessions: string | number;
      total_awbs: string | number;
      scanned_total: string | number;
      pending_total: string | number;
    }>(
      `SELECT
         COUNT(*)::int AS total_sessions,
         COUNT(*) FILTER (WHERE s.status = 'ACTIVE')::int AS active_sessions,
         COUNT(*) FILTER (WHERE s.status = 'COMPLETED')::int AS completed_sessions,
         COALESCE(SUM(m.total_awbs), 0)::int AS total_awbs,
         COALESCE((
           SELECT COUNT(*)::int
           FROM scan_session_items i
           INNER JOIN scan_sessions s2 ON s2.id = i.scan_session_id
           ${selectedDate ? "WHERE s2.report_date = $1 AND i.status = 'SCANNED'" : "WHERE i.status = 'SCANNED'"}
         ), 0) AS scanned_total,
         COALESCE((
           SELECT COUNT(*)::int
           FROM scan_session_items i
           INNER JOIN scan_sessions s2 ON s2.id = i.scan_session_id
           ${selectedDate ? "WHERE s2.report_date = $1 AND i.status = 'PENDING'" : "WHERE i.status = 'PENDING'"}
         ), 0) AS pending_total
       FROM scan_sessions s
       INNER JOIN manifest_uploads m ON m.id = s.manifest_id
       ${sessionWhere}`,
      params,
    );

    const evAggRes = await db.query<{
      accepted_total: string | number;
      duplicate_total: string | number;
      invalid_total: string | number;
      unknown_total: string | number;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE e.result = 'accepted')::int AS accepted_total,
         COUNT(*) FILTER (WHERE e.result = 'duplicate')::int AS duplicate_total,
         COUNT(*) FILTER (WHERE e.result = 'invalid')::int AS invalid_total,
         COUNT(*) FILTER (WHERE e.result = 'unknown')::int AS unknown_total
       FROM scan_events e
       INNER JOIN scan_sessions s ON s.id = e.scan_session_id
       ${sessionWhere}`,
      params,
    );

    const portalAggRes = await db.query<{
      portal_slot: number;
      session_count: string | number;
      total_awbs: string | number;
      scanned_count: string | number;
      pending_count: string | number;
    }>(
      `SELECT
         s.portal_slot,
         COUNT(DISTINCT s.id)::int AS session_count,
         COALESCE((
           SELECT SUM(m2.total_awbs)::int
           FROM scan_sessions s2
           INNER JOIN manifest_uploads m2 ON m2.id = s2.manifest_id
           WHERE s2.portal_slot = s.portal_slot
           ${selectedDate ? "AND s2.report_date = $1" : ""}
         ), 0) AS total_awbs,
         COUNT(i.id) FILTER (WHERE i.status = 'SCANNED')::int AS scanned_count,
         COUNT(i.id) FILTER (WHERE i.status = 'PENDING')::int AS pending_count
       FROM scan_sessions s
       LEFT JOIN scan_session_items i ON i.scan_session_id = s.id
       ${sessionWhere}
       GROUP BY s.portal_slot`,
      params,
    );

    const portalAggMap = new Map(
      portalAggRes.rows.map((r) => [r.portal_slot, r]),
    );

    const sessionsQuery = `SELECT
         s.id,
         s.reference_id,
         s.manifest_id,
         s.portal_slot,
         s.portal_name_snapshot,
         s.portal_code_snapshot,
         s.report_date,
         m.original_filename,
         m.uploaded_by_user_id_snapshot,
         m.uploaded_at,
         s.created_by_user_id_snapshot,
         s.status,
         s.started_at,
         s.completed_at,
         m.total_awbs,
         m.manifest_duplicates_ignored,
         m.manifest_invalid_ignored,
         (SELECT COUNT(*)::int FROM scan_session_items i WHERE i.scan_session_id = s.id AND i.status = 'SCANNED') AS scanned_count,
         (SELECT COUNT(*)::int FROM scan_session_items i WHERE i.scan_session_id = s.id AND i.status = 'PENDING') AS pending_count,
         (SELECT COUNT(*)::int FROM scan_events e WHERE e.scan_session_id = s.id AND e.result = 'accepted') AS accepted_count,
         (SELECT COUNT(*)::int FROM scan_events e WHERE e.scan_session_id = s.id AND e.result = 'duplicate') AS duplicate_count,
         (SELECT COUNT(*)::int FROM scan_events e WHERE e.scan_session_id = s.id AND e.result = 'invalid') AS invalid_count,
         (SELECT COUNT(*)::int FROM scan_events e WHERE e.scan_session_id = s.id AND e.result = 'unknown') AS unknown_count,
         (SELECT COUNT(*)::int FROM export_logs x WHERE x.scan_session_id = s.id) AS export_count,
         (SELECT ARRAY_AGG(DISTINCT e.user_id_snapshot) FROM scan_events e WHERE e.scan_session_id = s.id) AS scanning_users,
         lt.task_status AS latest_task_status,
         lt.reason AS latest_task_reason,
         lt.remarks AS latest_task_remarks,
         lt.recorded_at AS latest_task_recorded_at,
         lt.actor_user_id_snapshot AS latest_task_by_user_id,
         lt.actor_display_name_snapshot AS latest_task_by_display_name
       FROM scan_sessions s
       INNER JOIN manifest_uploads m ON m.id = s.manifest_id
       LEFT JOIN LATERAL (
         SELECT task_status, reason, remarks, recorded_at, actor_user_id_snapshot, actor_display_name_snapshot
         FROM scan_session_task_events te
         WHERE te.scan_session_id = s.id AND te.task_status = 'COMPLETED'
         ORDER BY te.recorded_at DESC, te.id DESC
         LIMIT 1
       ) lt ON TRUE
       ${sessionWhere}
       ORDER BY m.uploaded_at DESC, s.created_at DESC
       ${selectedDate ? "" : "LIMIT 200"}`;

    const sessionsRes = await db.query<{
      id: string;
      reference_id: string;
      manifest_id: string;
      portal_slot: number;
      portal_name_snapshot: string;
      portal_code_snapshot: string;
      report_date: string | Date;
      original_filename: string;
      uploaded_by_user_id_snapshot: string;
      uploaded_at: string | Date;
      created_by_user_id_snapshot: string;
      status: string;
      started_at: string | Date | null;
      completed_at: string | Date | null;
      total_awbs: number;
      manifest_duplicates_ignored: number;
      manifest_invalid_ignored: number;
      scanned_count: string | number;
      pending_count: string | number;
      accepted_count: string | number;
      duplicate_count: string | number;
      invalid_count: string | number;
      unknown_count: string | number;
      export_count: string | number;
      scanning_users: string[] | null;
      latest_task_status: string | null;
      latest_task_reason: string | null;
      latest_task_remarks: string | null;
      latest_task_recorded_at: string | Date | null;
      latest_task_by_user_id: string | null;
      latest_task_by_display_name: string | null;
    }>(sessionsQuery, params);

    const taskHistoryRes = await db.query<{
      id: string;
      reference_id: string;
      scan_session_id: string;
      portal_slot: number;
      portal_name_snapshot: string;
      portal_code_snapshot: string;
      current_portal_name: string;
      task_status: "COMPLETED";
      reason: string;
      remarks: string;
      actor_user_id_snapshot: string;
      actor_display_name_snapshot: string;
      recorded_at: string | Date;
      report_date: string | Date;
      original_filename: string;
      session_status: "ACTIVE" | "COMPLETED";
      total_awbs: number;
      scanned_count: string | number;
    }>(
      `SELECT
         t.id,
         s.reference_id,
         t.scan_session_id,
         t.portal_slot,
         t.portal_name_snapshot,
         t.portal_code_snapshot,
         p.name AS current_portal_name,
         t.task_status,
         t.reason,
         t.remarks,
         t.actor_user_id_snapshot,
         t.actor_display_name_snapshot,
         t.recorded_at,
         s.report_date,
         m.original_filename,
         s.status AS session_status,
         m.total_awbs,
         (SELECT COUNT(*)::int FROM scan_session_items i WHERE i.scan_session_id = s.id AND i.status = 'SCANNED') AS scanned_count
       FROM scan_session_task_events t
       INNER JOIN scan_sessions s ON s.id = t.scan_session_id
       INNER JOIN manifest_uploads m ON m.id = s.manifest_id
       INNER JOIN portals p ON p.slot_number = t.portal_slot
       WHERE t.task_status = 'COMPLETED'
       ${selectedDate ? "AND s.report_date = $1" : ""}
       ORDER BY t.recorded_at DESC, t.id DESC
       ${selectedDate ? "" : "LIMIT 200"}`,
      params,
    );

    const kpi = kpiRes.rows[0];
    const ev = evAggRes.rows[0];

    const allMappedSessions = sessionsRes.rows.map((s) => ({
      id: s.id,
      referenceId: s.reference_id,
      manifestId: s.manifest_id,
      portalSlot: s.portal_slot,
      portalNameAtUpload: s.portal_name_snapshot,
      portalCodeAtUpload: s.portal_code_snapshot,
      reportDate:
        s.report_date instanceof Date
          ? s.report_date.toISOString().slice(0, 10)
          : String(s.report_date).slice(0, 10),
      fileName: s.original_filename,
      uploadedByUserId: s.uploaded_by_user_id_snapshot,
      uploadedAt: new Date(s.uploaded_at).toISOString(),
      createdByUserId: s.created_by_user_id_snapshot,
      scanningUserIds: s.scanning_users ?? [],
      status: s.status,
      startedAt: s.started_at ? new Date(s.started_at).toISOString() : null,
      completedAt: s.completed_at
        ? new Date(s.completed_at).toISOString()
        : null,
      totalAwbs: Number(s.total_awbs),
      manifestDuplicatesIgnored: Number(s.manifest_duplicates_ignored),
      manifestInvalidIgnored: Number(s.manifest_invalid_ignored),
      scannedCount: Number(s.scanned_count),
      pendingCount: Number(s.pending_count),
      acceptedCount: Number(s.accepted_count),
      duplicateCount: Number(s.duplicate_count),
      invalidCount: Number(s.invalid_count),
      unknownCount: Number(s.unknown_count),
      exportCount: Number(s.export_count),
      latestTaskOutcome: s.latest_task_status,
      latestTaskReason: s.latest_task_reason,
      latestTaskRemarks: s.latest_task_remarks,
      latestTaskRecordedAt: s.latest_task_recorded_at
        ? new Date(s.latest_task_recorded_at).toISOString()
        : null,
      latestTaskByUserId: s.latest_task_by_user_id,
      latestTaskByDisplayName: s.latest_task_by_display_name,
    }));

    return {
      mode: selectedDate ? "date" : "full",
      date: selectedDate,
      stationTimezone: tz,
      summary: {
        totalSessions: Number(kpi?.total_sessions ?? 0),
        activeSessions: Number(kpi?.active_sessions ?? 0),
        completedSessions: Number(kpi?.completed_sessions ?? 0),
        totalAwbs: Number(kpi?.total_awbs ?? 0),
        scannedCount: Number(kpi?.scanned_total ?? 0),
        pendingCount: Number(kpi?.pending_total ?? 0),
        acceptedCount: Number(ev?.accepted_total ?? 0),
        duplicateCount: Number(ev?.duplicate_total ?? 0),
        invalidCount: Number(ev?.invalid_total ?? 0),
        unknownCount: Number(ev?.unknown_total ?? 0),
      },
      portals: portalsRes.rows.map((p) => {
        const agg = portalAggMap.get(p.slot_number);
        return {
          slotNumber: p.slot_number,
          code: p.code,
          currentName: p.name,
          isActive: p.is_active,
          sessionCount: Number(agg?.session_count ?? 0),
          totalAwbs: Number(agg?.total_awbs ?? 0),
          scannedCount: Number(agg?.scanned_count ?? 0),
          pendingCount: Number(agg?.pending_count ?? 0),
          sessions: allMappedSessions.filter(
            (s) => s.portalSlot === p.slot_number,
          ),
        };
      }),
      sessions: allMappedSessions,
      taskHistory: taskHistoryRes.rows.map((t) => ({
        id: t.id,
        referenceId: t.reference_id,
        scanSessionId: t.scan_session_id,
        portalSlot: t.portal_slot,
        portalNameSnapshot: t.portal_name_snapshot,
        portalCodeSnapshot: t.portal_code_snapshot,
        currentPortalName: t.current_portal_name,
        taskStatus: t.task_status,
        reason: t.reason,
        remarks: t.remarks,
        actorUserId: t.actor_user_id_snapshot,
        actorDisplayName: t.actor_display_name_snapshot,
        recordedAt: new Date(t.recorded_at).toISOString(),
        reportDate:
          t.report_date instanceof Date
            ? t.report_date.toISOString().slice(0, 10)
            : String(t.report_date).slice(0, 10),
        fileName: t.original_filename,
        sessionStatus: t.session_status,
        totalAwbs: Number(t.total_awbs),
        scannedCount: Number(t.scanned_count),
      })),
    };
  });

  app.get<{
    Querystring: {
      date?: string;
      portalSlot?: string;
      status?: string;
      userId?: string;
      limit?: string;
      offset?: string;
    };
  }>("/api/admin/reports/task-history", async (request, reply) => {
    const authUser = await requireRole(request, reply, db, config, [
      "ADMIN",
      "DEVELOPER",
    ]);
    if (!authUser) return;

    const tz = await getStationTimezone(db, config.stationTimezone);
    const rawDate = request.query?.date?.trim() ?? "";
    let selectedDate: string | null = null;
    if (rawDate.length > 0) {
      const parsedDate = parseReportDateQuery(rawDate, tz);
      if (!parsedDate.ok) {
        return reply.code(400).send({ error: parsedDate.error });
      }
      selectedDate = parsedDate.date;
    }

    const rawSlot = request.query?.portalSlot?.trim() ?? "";
    let portalSlot: number | null = null;
    if (rawSlot.length > 0) {
      const parsedSlot = parsePortalSlotParam(rawSlot);
      if (parsedSlot === null) {
        return reply
          .code(400)
          .send({ error: "portalSlot must be an integer between 1 and 5." });
      }
      portalSlot = parsedSlot;
    }

    const rawStatus = request.query?.status?.trim() ?? "";
    if (rawStatus && rawStatus !== "COMPLETED") {
      return reply.code(400).send({
        error: "status must be COMPLETED when supplied.",
      });
    }

    const page = parseBoundedPagination(
      request.query?.limit,
      request.query?.offset,
      100,
    );
    if (!page.ok) {
      return reply.code(400).send({ error: page.error });
    }

    const whereParts: string[] = ["t.task_status = 'COMPLETED'"];
    const params: unknown[] = [];

    if (selectedDate) {
      params.push(selectedDate);
      whereParts.push(`s.report_date = $${params.length}`);
    }
    if (portalSlot !== null) {
      params.push(portalSlot);
      whereParts.push(`t.portal_slot = $${params.length}`);
    }
    if (rawStatus) {
      params.push(rawStatus);
      whereParts.push(`t.task_status = $${params.length}`);
    }
    const rawUserId = request.query?.userId?.trim() ?? "";
    if (rawUserId) {
      params.push(rawUserId.toUpperCase());
      whereParts.push(`UPPER(t.actor_user_id_snapshot) = $${params.length}`);
    }

    const whereSql = `WHERE ${whereParts.join(" AND ")}`;

    const totalRes = await db.query<{ total_count: string | number }>(
      `SELECT COUNT(*)::int AS total_count
       FROM scan_session_task_events t
       INNER JOIN scan_sessions s ON s.id = t.scan_session_id
       ${whereSql}`,
      params,
    );

    const rowsParams = [...params, page.limit, page.offset];
    const limitParam = `$${rowsParams.length - 1}`;
    const offsetParam = `$${rowsParams.length}`;

    const rowsRes = await db.query<{
      id: string;
      reference_id: string;
      scan_session_id: string;
      portal_slot: number;
      portal_name_snapshot: string;
      portal_code_snapshot: string;
      current_portal_name: string;
      task_status: "COMPLETED";
      reason: string;
      remarks: string;
      actor_user_id_snapshot: string;
      actor_display_name_snapshot: string;
      recorded_at: string | Date;
      report_date: string | Date;
      original_filename: string;
      session_status: "ACTIVE" | "COMPLETED";
      total_awbs: number;
      scanned_count: string | number;
    }>(
      `SELECT
         t.id,
         s.reference_id,
         t.scan_session_id,
         t.portal_slot,
         t.portal_name_snapshot,
         t.portal_code_snapshot,
         p.name AS current_portal_name,
         t.task_status,
         t.reason,
         t.remarks,
         t.actor_user_id_snapshot,
         t.actor_display_name_snapshot,
         t.recorded_at,
         s.report_date,
         m.original_filename,
         s.status AS session_status,
         m.total_awbs,
         (SELECT COUNT(*)::int FROM scan_session_items i WHERE i.scan_session_id = s.id AND i.status = 'SCANNED') AS scanned_count
       FROM scan_session_task_events t
       INNER JOIN scan_sessions s ON s.id = t.scan_session_id
       INNER JOIN manifest_uploads m ON m.id = s.manifest_id
       INNER JOIN portals p ON p.slot_number = t.portal_slot
       ${whereSql}
       ORDER BY t.recorded_at DESC, t.id DESC
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      rowsParams,
    );

    return {
      date: selectedDate,
      stationTimezone: tz,
      limit: page.limit,
      offset: page.offset,
      totalCount: Number(totalRes.rows[0]?.total_count ?? 0),
      items: rowsRes.rows.map((t) => ({
        id: t.id,
        referenceId: t.reference_id,
        scanSessionId: t.scan_session_id,
        portalSlot: t.portal_slot,
        portalNameSnapshot: t.portal_name_snapshot,
        portalCodeSnapshot: t.portal_code_snapshot,
        currentPortalName: t.current_portal_name,
        taskStatus: t.task_status,
        reason: t.reason,
        remarks: t.remarks,
        actorUserId: t.actor_user_id_snapshot,
        actorDisplayName: t.actor_display_name_snapshot,
        recordedAt: new Date(t.recorded_at).toISOString(),
        reportDate:
          t.report_date instanceof Date
            ? t.report_date.toISOString().slice(0, 10)
            : String(t.report_date).slice(0, 10),
        fileName: t.original_filename,
        sessionStatus: t.session_status,
        totalAwbs: Number(t.total_awbs),
        scannedCount: Number(t.scanned_count),
      })),
    };
  });

  app.get<{
    Querystring: {
      date?: string;
      portalSlot?: string;
      userId?: string;
      status?: string;
      limit?: string;
      offset?: string;
    };
  }>("/api/admin/reports/daily", async (request, reply) => {
    const authUser = await requireRole(request, reply, db, config, [
      "ADMIN",
      "DEVELOPER",
    ]);
    if (!authUser) return;

    const tz = await getStationTimezone(db, config.stationTimezone);
    const requestedDate = request.query?.date?.trim() || formatReportDate(new Date(), tz);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) {
      return reply
        .code(400)
        .send({ error: "date query must match YYYY-MM-DD." });
    }

    const filterPortalSlot = request.query?.portalSlot
      ? Number.parseInt(request.query.portalSlot, 10)
      : null;
    const filterUserId = request.query?.userId?.trim() || null;
    const filterStatus =
      request.query?.status === "ACTIVE" || request.query?.status === "COMPLETED"
        ? request.query.status
        : null;
    const limit = Math.min(
      200,
      Math.max(1, Number.parseInt(request.query?.limit ?? "100", 10) || 100),
    );
    const offset = Math.max(
      0,
      Number.parseInt(request.query?.offset ?? "0", 10) || 0,
    );

    const portalsRes = await db.query<{
      slot_number: number;
      code: string;
      name: string;
      is_active: boolean;
    }>("SELECT slot_number, code, name, is_active FROM portals ORDER BY slot_number ASC");

    const whereParts: string[] = ["s.report_date = $1"];
    const params: unknown[] = [requestedDate];

    if (filterPortalSlot !== null && Number.isInteger(filterPortalSlot)) {
      params.push(filterPortalSlot);
      whereParts.push(`s.portal_slot = $${params.length}`);
    }
    if (filterUserId) {
      params.push(filterUserId.toUpperCase());
      whereParts.push(
        `(UPPER(s.created_by_user_id_snapshot) = $${params.length} OR UPPER(m.uploaded_by_user_id_snapshot) = $${params.length})`,
      );
    }
    if (filterStatus) {
      params.push(filterStatus);
      whereParts.push(`s.status = $${params.length}`);
    }

    params.push(limit, offset);
    const limitParam = `$${params.length - 1}`;
    const offsetParam = `$${params.length}`;

    const sessionsRes = await db.query<{
      id: string;
      reference_id: string;
      manifest_id: string;
      portal_slot: number;
      portal_name_snapshot: string;
      portal_code_snapshot: string;
      original_filename: string;
      uploaded_by_user_id_snapshot: string;
      uploaded_at: string | Date;
      created_by_user_id_snapshot: string;
      status: string;
      started_at: string | Date | null;
      completed_at: string | Date | null;
      total_awbs: number;
      manifest_duplicates_ignored: number;
      manifest_invalid_ignored: number;
      accepted_count: string | number;
      duplicate_count: string | number;
      invalid_count: string | number;
      unknown_count: string | number;
      scanned_count: string | number;
      pending_count: string | number;
      export_count: string | number;
      scanning_users: string[] | null;
      latest_task_status: string | null;
      latest_task_reason: string | null;
      latest_task_remarks: string | null;
      latest_task_recorded_at: string | Date | null;
      latest_task_by_user_id: string | null;
      latest_task_by_display_name: string | null;
    }>(
      `SELECT
         s.id,
         s.reference_id,
         s.manifest_id,
         s.portal_slot,
         s.portal_name_snapshot,
         s.portal_code_snapshot,
         m.original_filename,
         m.uploaded_by_user_id_snapshot,
         m.uploaded_at,
         s.created_by_user_id_snapshot,
         s.status,
         s.started_at,
         s.completed_at,
         m.total_awbs,
         m.manifest_duplicates_ignored,
         m.manifest_invalid_ignored,
         (SELECT COUNT(*)::int FROM scan_session_items i WHERE i.scan_session_id = s.id AND i.status = 'SCANNED') AS scanned_count,
         (SELECT COUNT(*)::int FROM scan_session_items i WHERE i.scan_session_id = s.id AND i.status = 'PENDING') AS pending_count,
         (SELECT COUNT(*)::int FROM scan_events e WHERE e.scan_session_id = s.id AND e.result = 'accepted') AS accepted_count,
         (SELECT COUNT(*)::int FROM scan_events e WHERE e.scan_session_id = s.id AND e.result = 'duplicate') AS duplicate_count,
         (SELECT COUNT(*)::int FROM scan_events e WHERE e.scan_session_id = s.id AND e.result = 'invalid') AS invalid_count,
         (SELECT COUNT(*)::int FROM scan_events e WHERE e.scan_session_id = s.id AND e.result = 'unknown') AS unknown_count,
         (SELECT COUNT(*)::int FROM export_logs x WHERE x.scan_session_id = s.id) AS export_count,
         (SELECT ARRAY_AGG(DISTINCT e.user_id_snapshot) FROM scan_events e WHERE e.scan_session_id = s.id) AS scanning_users,
         lt.task_status AS latest_task_status,
         lt.reason AS latest_task_reason,
         lt.remarks AS latest_task_remarks,
         lt.recorded_at AS latest_task_recorded_at,
         lt.actor_user_id_snapshot AS latest_task_by_user_id,
         lt.actor_display_name_snapshot AS latest_task_by_display_name
       FROM scan_sessions s
       INNER JOIN manifest_uploads m ON m.id = s.manifest_id
       LEFT JOIN LATERAL (
         SELECT task_status, reason, remarks, recorded_at, actor_user_id_snapshot, actor_display_name_snapshot
         FROM scan_session_task_events te
         WHERE te.scan_session_id = s.id AND te.task_status = 'COMPLETED'
         ORDER BY te.recorded_at DESC, te.id DESC
         LIMIT 1
       ) lt ON TRUE
       WHERE ${whereParts.join(" AND ")}
       ORDER BY s.portal_slot ASC, m.uploaded_at DESC
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      params,
    );

    const folders = portalsRes.rows.map((p) => {
      const portalSessions = sessionsRes.rows
        .filter((s) => s.portal_slot === p.slot_number)
        .map((s) => ({
          id: s.id,
          referenceId: s.reference_id,
          manifestId: s.manifest_id,
          portalSlot: s.portal_slot,
          portalNameAtUpload: s.portal_name_snapshot,
          portalCodeAtUpload: s.portal_code_snapshot,
          fileName: s.original_filename,
          uploadedByUserId: s.uploaded_by_user_id_snapshot,
          uploadedAt: new Date(s.uploaded_at).toISOString(),
          createdByUserId: s.created_by_user_id_snapshot,
          scanningUserIds: s.scanning_users ?? [],
          status: s.status,
          startedAt: s.started_at ? new Date(s.started_at).toISOString() : null,
          completedAt: s.completed_at
            ? new Date(s.completed_at).toISOString()
            : null,
          totalAwbs: Number(s.total_awbs),
          manifestDuplicatesIgnored: Number(s.manifest_duplicates_ignored),
          manifestInvalidIgnored: Number(s.manifest_invalid_ignored),
          scannedCount: Number(s.scanned_count),
          pendingCount: Number(s.pending_count),
          acceptedCount: Number(s.accepted_count),
          duplicateCount: Number(s.duplicate_count),
          invalidCount: Number(s.invalid_count),
          unknownCount: Number(s.unknown_count),
          exportCount: Number(s.export_count),
          latestTaskOutcome: s.latest_task_status,
          latestTaskReason: s.latest_task_reason,
          latestTaskRemarks: s.latest_task_remarks,
          latestTaskRecordedAt: s.latest_task_recorded_at
            ? new Date(s.latest_task_recorded_at).toISOString()
            : null,
          latestTaskByUserId: s.latest_task_by_user_id,
          latestTaskByDisplayName: s.latest_task_by_display_name,
        }));

      return {
        slotNumber: p.slot_number,
        code: p.code,
        currentName: p.name,
        isActive: p.is_active,
        sessionCount: portalSessions.length,
        totalAwbs: portalSessions.reduce((sum, s) => sum + s.totalAwbs, 0),
        scannedCount: portalSessions.reduce((sum, s) => sum + s.scannedCount, 0),
        pendingCount: portalSessions.reduce((sum, s) => sum + s.pendingCount, 0),
        sessions: portalSessions,
      };
    });

    return {
      date: requestedDate,
      stationTimezone: tz,
      portals: folders,
    };
  });

  app.get<{
    Params: { id: string };
    Querystring: { awbLimit?: string; awbOffset?: string; eventLimit?: string };
  }>("/api/admin/reports/sessions/:id", async (request, reply) => {
    const authUser = await requireRole(request, reply, db, config, [
      "ADMIN",
      "DEVELOPER",
    ]);
    if (!authUser) return;

    const sessionId = request.params.id;
    if (!UUID_REGEX.test(sessionId)) {
      return reply.code(400).send({ error: "Invalid scan session ID." });
    }

    const sessRes = await db.query<{
      id: string;
      reference_id: string;
      manifest_id: string;
      portal_slot: number;
      portal_name_snapshot: string;
      portal_code_snapshot: string;
      report_date: string | Date;
      created_by_user_id_snapshot: string;
      status: string;
      started_at: string | Date | null;
      completed_at: string | Date | null;
      created_at: string | Date;
      original_filename: string;
      mime_type: string;
      file_size_bytes: number;
      file_sha256: string;
      uploaded_by_user_id_snapshot: string;
      uploaded_at: string | Date;
      total_awbs: number;
      manifest_duplicates_ignored: number;
      manifest_invalid_ignored: number;
    }>(
      `SELECT
         s.*,
         m.original_filename,
         m.mime_type,
         m.file_size_bytes,
         m.file_sha256,
         m.uploaded_by_user_id_snapshot,
         m.uploaded_at,
         m.total_awbs,
         m.manifest_duplicates_ignored,
         m.manifest_invalid_ignored
       FROM scan_sessions s
       INNER JOIN manifest_uploads m ON m.id = s.manifest_id
       WHERE s.id = $1 LIMIT 1`,
      [sessionId],
    );

    const s = sessRes.rows[0];
    if (!s) {
      return reply.code(404).send({ error: "Scan session not found." });
    }

    const awbLimit = Math.min(
      1000,
      Math.max(1, Number.parseInt(request.query?.awbLimit ?? "500", 10) || 500),
    );
    const awbOffset = Math.max(
      0,
      Number.parseInt(request.query?.awbOffset ?? "0", 10) || 0,
    );
    const eventLimit = Math.min(
      500,
      Math.max(1, Number.parseInt(request.query?.eventLimit ?? "200", 10) || 200),
    );

    const itemsRes = await db.query<{
      awb: string;
      line_order: number;
      status: string;
      first_scanned_at: string | Date | null;
      first_scanned_by_user_id: string | null;
    }>(
      `SELECT i.awb, i.line_order, i.status, i.first_scanned_at,
              u.user_id AS first_scanned_by_user_id
       FROM scan_session_items i
       LEFT JOIN users u ON u.id = i.first_scanned_by
       WHERE i.scan_session_id = $1
       ORDER BY i.line_order ASC
       LIMIT $2 OFFSET $3`,
      [sessionId, awbLimit, awbOffset],
    );

    const eventsRes = await db.query<{
      client_event_id: string;
      user_id_snapshot: string;
      awb: string;
      result: string;
      reason: string;
      source: string;
      client_captured_at: string | Date;
      server_recorded_at: string | Date;
    }>(
      `SELECT client_event_id, user_id_snapshot, awb, result, reason, source,
              client_captured_at, server_recorded_at
       FROM scan_events
       WHERE scan_session_id = $1
       ORDER BY server_recorded_at DESC, id DESC
       LIMIT $2`,
      [sessionId, eventLimit],
    );

    const exportsRes = await db.query<{
      id: string;
      exported_by_user_id_snapshot: string;
      export_type: string;
      file_name: string;
      row_count: number;
      exported_at: string | Date;
    }>(
      `SELECT id, exported_by_user_id_snapshot, export_type, file_name, row_count, exported_at
       FROM export_logs
       WHERE scan_session_id = $1
       ORDER BY exported_at DESC`,
      [sessionId],
    );

    const countsRes = await db.query<{
      scanned_count: string | number;
      pending_count: string | number;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'SCANNED')::int AS scanned_count,
         COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending_count
       FROM scan_session_items WHERE scan_session_id = $1`,
      [sessionId],
    );

    const evCountsRes = await db.query<{
      accepted_count: string | number;
      duplicate_count: string | number;
      invalid_count: string | number;
      unknown_count: string | number;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE result = 'accepted')::int AS accepted_count,
         COUNT(*) FILTER (WHERE result = 'duplicate')::int AS duplicate_count,
         COUNT(*) FILTER (WHERE result = 'invalid')::int AS invalid_count,
         COUNT(*) FILTER (WHERE result = 'unknown')::int AS unknown_count
       FROM scan_events WHERE scan_session_id = $1`,
      [sessionId],
    );

    const taskEventsRes = await db.query<{
      id: string;
      task_status: string;
      reason: string;
      remarks: string;
      actor_user_id_snapshot: string;
      actor_display_name_snapshot: string;
      portal_slot: number;
      portal_name_snapshot: string;
      portal_code_snapshot: string;
      recorded_at: string | Date;
    }>(
      `SELECT id, task_status, reason, remarks, actor_user_id_snapshot,
              actor_display_name_snapshot, portal_slot,
              portal_name_snapshot, portal_code_snapshot, recorded_at
       FROM scan_session_task_events
       WHERE scan_session_id = $1 AND task_status = 'COMPLETED'
       ORDER BY recorded_at DESC, id DESC`,
      [sessionId],
    );
    const latestTaskEvent = taskEventsRes.rows[0] ?? null;

    return {
      session: {
        id: s.id,
        referenceId: s.reference_id,
        manifestId: s.manifest_id,
        portalSlot: s.portal_slot,
        portalNameSnapshot: s.portal_name_snapshot,
        portalCodeSnapshot: s.portal_code_snapshot,
        reportDate:
          s.report_date instanceof Date
            ? s.report_date.toISOString().slice(0, 10)
            : String(s.report_date).slice(0, 10),
        createdByUserId: s.created_by_user_id_snapshot,
        status: s.status,
        startedAt: s.started_at ? new Date(s.started_at).toISOString() : null,
        completedAt: s.completed_at
          ? new Date(s.completed_at).toISOString()
          : null,
        latestTaskOutcome: latestTaskEvent ? latestTaskEvent.task_status : null,
        latestTaskReason: latestTaskEvent ? latestTaskEvent.reason : null,
        latestTaskRemarks: latestTaskEvent ? latestTaskEvent.remarks : null,
        latestTaskRecordedAt: latestTaskEvent
          ? new Date(latestTaskEvent.recorded_at).toISOString()
          : null,
        latestTaskByUserId: latestTaskEvent
          ? latestTaskEvent.actor_user_id_snapshot
          : null,
        latestTaskByDisplayName: latestTaskEvent
          ? latestTaskEvent.actor_display_name_snapshot
          : null,
        taskEvents: taskEventsRes.rows.map((te) => ({
          id: te.id,
          taskStatus: te.task_status,
          reason: te.reason,
          remarks: te.remarks,
          actorUserId: te.actor_user_id_snapshot,
          actorDisplayName: te.actor_display_name_snapshot,
          portalSlot: te.portal_slot,
          portalNameSnapshot: te.portal_name_snapshot,
          portalCodeSnapshot: te.portal_code_snapshot,
          recordedAt: new Date(te.recorded_at).toISOString(),
        })),
        manifest: {
          id: s.manifest_id,
          referenceId: s.reference_id,
          fileName: s.original_filename,
          mimeType: s.mime_type,
          fileSizeBytes: Number(s.file_size_bytes),
          sha256: s.file_sha256,
          uploadedByUserId: s.uploaded_by_user_id_snapshot,
          uploadedAt: new Date(s.uploaded_at).toISOString(),
          totalAwbs: Number(s.total_awbs),
          duplicatesIgnored: Number(s.manifest_duplicates_ignored),
          invalidIgnored: Number(s.manifest_invalid_ignored),
        },
        counts: {
          totalAwbs: Number(s.total_awbs),
          scannedCount: Number(countsRes.rows[0]?.scanned_count ?? 0),
          pendingCount: Number(countsRes.rows[0]?.pending_count ?? 0),
          acceptedCount: Number(evCountsRes.rows[0]?.accepted_count ?? 0),
          duplicateCount: Number(evCountsRes.rows[0]?.duplicate_count ?? 0),
          invalidCount: Number(evCountsRes.rows[0]?.invalid_count ?? 0),
          unknownCount: Number(evCountsRes.rows[0]?.unknown_count ?? 0),
        },
        items: itemsRes.rows.map((i) => ({
          lineOrder: i.line_order,
          awb: i.awb,
          status: i.status,
          firstScannedAt: i.first_scanned_at
            ? new Date(i.first_scanned_at).toISOString()
            : null,
          firstScannedByUserId: i.first_scanned_by_user_id,
        })),
        events: eventsRes.rows.map((e) => ({
          clientEventId: e.client_event_id,
          userId: e.user_id_snapshot,
          awb: e.awb,
          result: e.result,
          reason: e.reason,
          source: e.source,
          clientCapturedAt: new Date(e.client_captured_at).toISOString(),
          serverRecordedAt: new Date(e.server_recorded_at).toISOString(),
        })),
        exports: exportsRes.rows.map((x) => ({
          id: x.id,
          exportedByUserId: x.exported_by_user_id_snapshot,
          exportType: x.export_type,
          fileName: x.file_name,
          rowCount: Number(x.row_count),
          exportedAt: new Date(x.exported_at).toISOString(),
        })),
      },
    };
  });

  app.get<{
    Params: { slotNumber: string };
    Querystring: {
      date?: string;
      status?: string;
      search?: string;
      sessionId?: string;
      limit?: string;
      offset?: string;
    };
  }>("/api/admin/reports/portals/:slotNumber/awbs", async (request, reply) => {
    const authUser = await requireRole(request, reply, db, config, [
      "ADMIN",
      "DEVELOPER",
    ]);
    if (!authUser) return;

    const slotNumber = parsePortalSlotParam(request.params.slotNumber);
    if (slotNumber === null) {
      return reply
        .code(400)
        .send({ error: "Portal slot must be an integer between 1 and 5." });
    }

    const tz = await getStationTimezone(db, config.stationTimezone);
    const parsedDate = parseReportDateQuery(request.query?.date, tz);
    if (!parsedDate.ok) {
      return reply.code(400).send({ error: parsedDate.error });
    }

    const rawStatus = request.query?.status?.trim();
    if (rawStatus && rawStatus !== "PENDING" && rawStatus !== "SCANNED") {
      return reply
        .code(400)
        .send({ error: "status must be PENDING or SCANNED." });
    }

    const rawSessionId = request.query?.sessionId?.trim();
    if (rawSessionId && !UUID_REGEX.test(rawSessionId)) {
      return reply.code(400).send({ error: "Invalid scan session ID." });
    }

    const page = parseBoundedPagination(
      request.query?.limit,
      request.query?.offset,
      100,
    );
    if (!page.ok) {
      return reply.code(400).send({ error: page.error });
    }

    const portalRes = await db.query<{
      slot_number: number;
      code: string;
      name: string;
      is_active: boolean;
    }>(
      "SELECT slot_number, code, name, is_active FROM portals WHERE slot_number = $1 LIMIT 1",
      [slotNumber],
    );
    const portal = portalRes.rows[0];
    if (!portal) {
      return reply.code(404).send({ error: "Portal slot not found." });
    }

    const baseWhereParts: string[] = [
      "s.portal_slot = $1",
      "s.report_date = $2",
    ];
    const baseParams: unknown[] = [slotNumber, parsedDate.date];
    if (rawSessionId) {
      baseParams.push(rawSessionId);
      baseWhereParts.push(`s.id = $${baseParams.length}`);
    }
    const baseWhereSql = baseWhereParts.join(" AND ");

    const summaryRes = await db.query<{
      session_count: string | number;
      total_awbs: string | number;
      scanned_count: string | number;
      pending_count: string | number;
    }>(
      `SELECT
         COUNT(DISTINCT s.id)::int AS session_count,
         COUNT(i.id)::int AS total_awbs,
         COUNT(i.id) FILTER (WHERE i.status = 'SCANNED')::int AS scanned_count,
         COUNT(i.id) FILTER (WHERE i.status = 'PENDING')::int AS pending_count
       FROM scan_sessions s
       LEFT JOIN scan_session_items i ON i.scan_session_id = s.id
       WHERE ${baseWhereSql}`,
      baseParams,
    );

    const whereParts: string[] = [...baseWhereParts];
    const params: unknown[] = [...baseParams];

    if (rawStatus) {
      params.push(rawStatus);
      whereParts.push(`i.status = $${params.length}`);
    }

    const searchRaw = request.query?.search?.trim() ?? "";
    if (searchRaw.length > 0) {
      params.push(`%${escapeLikePattern(searchRaw)}%`);
      const p = `$${params.length}`;
      whereParts.push(
        `(i.awb ILIKE ${p} ESCAPE '\\' OR m.reference_id ILIKE ${p} ESCAPE '\\' OR m.original_filename ILIKE ${p} ESCAPE '\\' OR m.uploaded_by_user_id_snapshot ILIKE ${p} ESCAPE '\\' OR COALESCE(u.user_id, '') ILIKE ${p} ESCAPE '\\')`,
      );
    }

    const whereSql = whereParts.join(" AND ");
    const countRes = await db.query<{ total_count: string | number }>(
      `SELECT COUNT(*)::int AS total_count
       FROM scan_session_items i
       INNER JOIN scan_sessions s ON s.id = i.scan_session_id
       INNER JOIN manifest_uploads m ON m.id = s.manifest_id
       LEFT JOIN users u ON u.id = i.first_scanned_by
       WHERE ${whereSql}`,
      params,
    );

    const listParams = [...params, page.limit, page.offset];
    const itemsRes = await db.query<{
      manifest_id: string;
      reference_id: string;
      session_id: string;
      session_status: "ACTIVE" | "COMPLETED";
      portal_name_snapshot: string;
      portal_code_snapshot: string;
      original_filename: string;
      uploaded_by_user_id_snapshot: string;
      uploaded_at: string | Date;
      line_order: number;
      awb: string;
      status: "PENDING" | "SCANNED";
      first_scanned_at: string | Date | null;
      first_scanned_by_user_id: string | null;
    }>(
      `SELECT
         s.manifest_id,
         s.reference_id,
         s.id AS session_id,
         s.status AS session_status,
         s.portal_name_snapshot,
         s.portal_code_snapshot,
         m.original_filename,
         m.uploaded_by_user_id_snapshot,
         m.uploaded_at,
         i.line_order,
         i.awb,
         i.status,
         i.first_scanned_at,
         u.user_id AS first_scanned_by_user_id
       FROM scan_session_items i
       INNER JOIN scan_sessions s ON s.id = i.scan_session_id
       INNER JOIN manifest_uploads m ON m.id = s.manifest_id
       LEFT JOIN users u ON u.id = i.first_scanned_by
       WHERE ${whereSql}
       ORDER BY s.created_at DESC, i.line_order ASC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams,
    );

    const summaryRow = summaryRes.rows[0];
    return {
      portal: {
        slotNumber: portal.slot_number,
        code: portal.code,
        currentName: portal.name,
        isActive: portal.is_active,
      },
      date: parsedDate.date,
      stationTimezone: tz,
      limit: page.limit,
      offset: page.offset,
      totalCount: Number(countRes.rows[0]?.total_count ?? 0),
      summary: {
        sessionCount: Number(summaryRow?.session_count ?? 0),
        totalAwbs: Number(summaryRow?.total_awbs ?? 0),
        scannedCount: Number(summaryRow?.scanned_count ?? 0),
        pendingCount: Number(summaryRow?.pending_count ?? 0),
      },
      items: itemsRes.rows.map((r) => ({
        manifestId: r.manifest_id,
        referenceId: r.reference_id,
        sessionId: r.session_id,
        sessionStatus: r.session_status,
        portalNameSnapshot: r.portal_name_snapshot,
        portalCodeSnapshot: r.portal_code_snapshot,
        fileName: r.original_filename,
        uploadedByUserId: r.uploaded_by_user_id_snapshot,
        uploadedAt: new Date(r.uploaded_at).toISOString(),
        lineOrder: r.line_order,
        awb: r.awb,
        status: r.status,
        firstScannedAt: r.first_scanned_at
          ? new Date(r.first_scanned_at).toISOString()
          : null,
        firstScannedByUserId: r.first_scanned_by_user_id,
      })),
    };
  });

  app.get<{
    Params: { slotNumber: string };
    Querystring: {
      date?: string;
      result?: string;
      source?: string;
      search?: string;
      sessionId?: string;
      limit?: string;
      offset?: string;
    };
  }>("/api/admin/reports/portals/:slotNumber/events", async (request, reply) => {
    const authUser = await requireRole(request, reply, db, config, [
      "ADMIN",
      "DEVELOPER",
    ]);
    if (!authUser) return;

    const slotNumber = parsePortalSlotParam(request.params.slotNumber);
    if (slotNumber === null) {
      return reply
        .code(400)
        .send({ error: "Portal slot must be an integer between 1 and 5." });
    }

    const tz = await getStationTimezone(db, config.stationTimezone);
    const parsedDate = parseReportDateQuery(request.query?.date, tz);
    if (!parsedDate.ok) {
      return reply.code(400).send({ error: parsedDate.error });
    }

    const rawResult = request.query?.result?.trim();
    if (
      rawResult &&
      rawResult !== "accepted" &&
      rawResult !== "duplicate" &&
      rawResult !== "invalid" &&
      rawResult !== "unknown"
    ) {
      return reply.code(400).send({
        error: "result must be accepted, duplicate, invalid, or unknown.",
      });
    }

    const rawSource = request.query?.source?.trim();
    if (rawSource && rawSource !== "hid" && rawSource !== "camera") {
      return reply
        .code(400)
        .send({ error: "source must be hid or camera." });
    }

    const rawSessionId = request.query?.sessionId?.trim();
    if (rawSessionId && !UUID_REGEX.test(rawSessionId)) {
      return reply.code(400).send({ error: "Invalid scan session ID." });
    }

    const page = parseBoundedPagination(
      request.query?.limit,
      request.query?.offset,
      100,
    );
    if (!page.ok) {
      return reply.code(400).send({ error: page.error });
    }

    const portalRes = await db.query<{
      slot_number: number;
      code: string;
      name: string;
      is_active: boolean;
    }>(
      "SELECT slot_number, code, name, is_active FROM portals WHERE slot_number = $1 LIMIT 1",
      [slotNumber],
    );
    const portal = portalRes.rows[0];
    if (!portal) {
      return reply.code(404).send({ error: "Portal slot not found." });
    }

    const baseWhereParts: string[] = [
      "s.portal_slot = $1",
      "s.report_date = $2",
    ];
    const baseParams: unknown[] = [slotNumber, parsedDate.date];
    if (rawSessionId) {
      baseParams.push(rawSessionId);
      baseWhereParts.push(`s.id = $${baseParams.length}`);
    }
    const baseWhereSql = baseWhereParts.join(" AND ");

    const countsRes = await db.query<{
      total_events: string | number;
      accepted_count: string | number;
      duplicate_count: string | number;
      invalid_count: string | number;
      unknown_count: string | number;
    }>(
      `SELECT
         COUNT(*)::int AS total_events,
         COUNT(*) FILTER (WHERE e.result = 'accepted')::int AS accepted_count,
         COUNT(*) FILTER (WHERE e.result = 'duplicate')::int AS duplicate_count,
         COUNT(*) FILTER (WHERE e.result = 'invalid')::int AS invalid_count,
         COUNT(*) FILTER (WHERE e.result = 'unknown')::int AS unknown_count
       FROM scan_events e
       INNER JOIN scan_sessions s ON s.id = e.scan_session_id
       WHERE ${baseWhereSql}`,
      baseParams,
    );

    const whereParts: string[] = [...baseWhereParts];
    const params: unknown[] = [...baseParams];

    if (rawResult) {
      params.push(rawResult);
      whereParts.push(`e.result = $${params.length}`);
    }
    if (rawSource) {
      params.push(rawSource);
      whereParts.push(`e.source = $${params.length}`);
    }

    const searchRaw = request.query?.search?.trim() ?? "";
    if (searchRaw.length > 0) {
      params.push(`%${escapeLikePattern(searchRaw)}%`);
      const p = `$${params.length}`;
      whereParts.push(
        `(e.awb ILIKE ${p} ESCAPE '\\' OR m.reference_id ILIKE ${p} ESCAPE '\\' OR e.user_id_snapshot ILIKE ${p} ESCAPE '\\' OR m.original_filename ILIKE ${p} ESCAPE '\\')`,
      );
    }

    const whereSql = whereParts.join(" AND ");
    const countRes = await db.query<{ total_count: string | number }>(
      `SELECT COUNT(*)::int AS total_count
       FROM scan_events e
       INNER JOIN scan_sessions s ON s.id = e.scan_session_id
       INNER JOIN manifest_uploads m ON m.id = e.manifest_id
       WHERE ${whereSql}`,
      params,
    );

    const listParams = [...params, page.limit, page.offset];
    const eventsRes = await db.query<{
      id: string | number;
      reference_id: string;
      client_event_id: string;
      scan_session_id: string;
      manifest_id: string;
      portal_slot: number;
      portal_name_snapshot: string;
      portal_code_snapshot: string;
      original_filename: string;
      user_id_snapshot: string;
      awb: string;
      result: "accepted" | "duplicate" | "invalid" | "unknown";
      reason: string;
      source: "hid" | "camera";
      client_captured_at: string | Date;
      server_recorded_at: string | Date;
    }>(
      `SELECT
         e.id,
         s.reference_id,
         e.client_event_id,
         e.scan_session_id,
         e.manifest_id,
         s.portal_slot,
         s.portal_name_snapshot,
         s.portal_code_snapshot,
         m.original_filename,
         e.user_id_snapshot,
         e.awb,
         e.result,
         e.reason,
         e.source,
         e.client_captured_at,
         e.server_recorded_at
       FROM scan_events e
       INNER JOIN scan_sessions s ON s.id = e.scan_session_id
       INNER JOIN manifest_uploads m ON m.id = e.manifest_id
       WHERE ${whereSql}
       ORDER BY e.server_recorded_at DESC, e.id DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams,
    );

    const cRow = countsRes.rows[0];
    return {
      portal: {
        slotNumber: portal.slot_number,
        code: portal.code,
        currentName: portal.name,
        isActive: portal.is_active,
      },
      date: parsedDate.date,
      stationTimezone: tz,
      limit: page.limit,
      offset: page.offset,
      totalCount: Number(countRes.rows[0]?.total_count ?? 0),
      counts: {
        totalEvents: Number(cRow?.total_events ?? 0),
        accepted: Number(cRow?.accepted_count ?? 0),
        duplicate: Number(cRow?.duplicate_count ?? 0),
        invalid: Number(cRow?.invalid_count ?? 0),
        unknown: Number(cRow?.unknown_count ?? 0),
      },
      events: eventsRes.rows.map((e) => ({
        id: Number(e.id),
        referenceId: e.reference_id,
        clientEventId: e.client_event_id,
        scanSessionId: e.scan_session_id,
        manifestId: e.manifest_id,
        portalSlot: e.portal_slot,
        portalNameSnapshot: e.portal_name_snapshot,
        portalCodeSnapshot: e.portal_code_snapshot,
        fileName: e.original_filename,
        userId: e.user_id_snapshot,
        awb: e.awb,
        result: e.result,
        reason: e.reason,
        source: e.source,
        clientCapturedAt: new Date(e.client_captured_at).toISOString(),
        serverRecordedAt: new Date(e.server_recorded_at).toISOString(),
      })),
    };
  });

  app.get<{ Params: { id: string } }>(
    "/api/admin/manifests/:id/download",
    async (request, reply) => {
      const authUser = await requireRole(request, reply, db, config, [
        "ADMIN",
        "DEVELOPER",
      ]);
      if (!authUser) return;

      const manifestId = request.params.id;
      if (!UUID_REGEX.test(manifestId)) {
        return reply.code(400).send({ error: "Invalid manifest ID." });
      }

      const res = await db.query<{
        reference_id: string;
        original_filename: string;
        mime_type: string;
        storage_object_key: string;
      }>(
        `SELECT reference_id, original_filename, mime_type, storage_object_key
         FROM manifest_uploads WHERE id = $1 LIMIT 1`,
        [manifestId],
      );

      const manifest = res.rows[0];
      if (!manifest) {
        return reply.code(404).send({ error: "Manifest upload not found." });
      }

      const bytes = await storage.getPrivateObject(manifest.storage_object_key);
      await recordAccountAudit(db, {
        actorUserId: authUser.id,
        targetUserId: null,
        action: "MANIFEST_DOWNLOADED",
        newValue: {
          manifestId,
          referenceId: manifest.reference_id,
          originalFilename: manifest.original_filename,
        },
        ipAddress: getClientIp(request),
      });

      const sanitizedOrig = sanitizeOriginalFilename(manifest.original_filename);
      const ext = path.extname(sanitizedOrig).toLowerCase();
      const safeExt =
        ext === ".csv" || ext === ".txt" || ext === ".xlsx" ? ext : ".csv";
      const safeName = sanitizeOriginalFilename(
        manifest.reference_id ? `${manifest.reference_id}${safeExt}` : sanitizedOrig,
      );
      return reply
        .header("X-Content-Type-Options", "nosniff")
        .header(
          "Content-Disposition",
          `attachment; filename="${safeName}"`,
        )
        .type("application/octet-stream")
        .send(bytes);
    },
  );

  for (const method of ["DELETE", "PUT", "PATCH"] as const) {
    app.route({
      method,
      url: "/api/admin/manifests/:id",
      handler: async (request, reply) =>
        rejectImmutableManifestMutation(request, reply, db, config, {
          requireAdminRole: true,
          errorForForbidden:
            "Admins cannot delete or replace uploaded manifests.",
        }),
    });

    app.route({
      method,
      url: "/api/admin/manifests/:id/download",
      handler: async (request, reply) =>
        rejectImmutableManifestMutation(request, reply, db, config, {
          requireAdminRole: true,
          collectionMethodOnly: true,
          errorForForbidden:
            "Admins cannot delete or replace uploaded manifests.",
          errorForMethodNotAllowed:
            "Manifest download endpoint is strictly read-only.",
        }),
    });
  }

  app.get<{ Querystring: { limit?: string } }>(
    "/api/admin/audit-logs",
    async (request, reply) => {
      const authUser = await requireRole(request, reply, db, config, [
        "ADMIN",
        "DEVELOPER",
      ]);
      if (!authUser) return;

      const limit = Math.min(
        200,
        Math.max(1, Number.parseInt(request.query?.limit ?? "100", 10) || 100),
      );

      const res = await db.query<{
        id: string | number;
        action: string;
        old_value_json: unknown;
        new_value_json: unknown;
        ip_address: string;
        created_at: string | Date;
        actor_user_id_str: string | null;
        target_user_id_str: string | null;
      }>(
        `SELECT
           l.id, l.action, l.old_value_json, l.new_value_json, l.ip_address, l.created_at,
           a.user_id AS actor_user_id_str,
           t.user_id AS target_user_id_str
         FROM account_audit_logs l
         LEFT JOIN users a ON a.id = l.actor_user_id
         LEFT JOIN users t ON t.id = l.target_user_id
         ORDER BY l.created_at DESC, l.id DESC
         LIMIT $1`,
        [limit],
      );

      return {
        logs: res.rows.map((r) => ({
          id: Number(r.id),
          action: r.action,
          actorUserId: r.actor_user_id_str,
          targetUserId: r.target_user_id_str,
          oldValue: r.old_value_json,
          newValue: r.new_value_json,
          ipAddress: r.ip_address,
          createdAt: new Date(r.created_at).toISOString(),
        })),
      };
    },
  );

  app.get("/api/admin/users", async (request, reply) => {
    const authUser = await requireRole(request, reply, db, config, [
      "ADMIN",
      "DEVELOPER",
    ]);
    if (!authUser) return;

    const includeDevelopers = authUser.role === "DEVELOPER";
    const res = await db.query<{
      id: string;
      user_id: string;
      display_name: string;
      role: UserRole;
      is_active: boolean;
      must_change_password: boolean;
      created_at: string | Date;
      updated_at: string | Date;
      creator_user_id: string | null;
    }>(
      `SELECT
         u.id, u.user_id, u.display_name, u.role, u.is_active,
         u.must_change_password, u.created_at, u.updated_at,
         c.user_id AS creator_user_id
       FROM users u
       LEFT JOIN users c ON c.id = u.created_by
       ${includeDevelopers ? "" : "WHERE u.role IN ('USER', 'ADMIN')"}
       ORDER BY u.created_at DESC`,
    );

    return {
      users: res.rows.map((u) => ({
        id: u.id,
        userId: u.user_id,
        displayName: u.display_name,
        role: u.role,
        isActive: u.is_active,
        mustChangePassword: u.must_change_password,
        createdByUserId: u.creator_user_id,
        createdAt: new Date(u.created_at).toISOString(),
        updatedAt: new Date(u.updated_at).toISOString(),
      })),
    };
  });

  app.post<{
    Body: {
      userId?: string;
      displayName?: string;
      password?: string;
      role?: string;
    };
  }>("/api/admin/users", async (request, reply) => {
    const authUser = await requireRole(request, reply, db, config, [
      "ADMIN",
      "DEVELOPER",
    ]);
    if (!authUser) return;

    const ip = getClientIp(request);
    const ua = String(request.headers["user-agent"] ?? "");
    const userId = String(request.body?.userId ?? "").trim();
    const displayName = String(request.body?.displayName ?? "").trim();
    const password = String(request.body?.password ?? "");
    const role = String(request.body?.role ?? "USER").trim().toUpperCase();

    if (!/^[A-Za-z0-9._-]{3,32}$/.test(userId)) {
      return reply.code(400).send({
        error: "User ID must be 3–32 characters (letters, numbers, ., _, -).",
      });
    }
    if (!displayName || displayName.length > 80) {
      return reply
        .code(400)
        .send({ error: "Display name must be 1–80 characters." });
    }
    if (role !== "USER" && role !== "ADMIN" && role !== "DEVELOPER") {
      return reply.code(400).send({ error: "Invalid role." });
    }

    if (role === "DEVELOPER" && authUser.role !== "DEVELOPER") {
      await recordSecurityEvent(db, {
        eventType: "PRIVILEGE_ESCALATION_BLOCKED",
        severity: "HIGH",
        actorUserId: authUser.id,
        attemptedUserId: userId,
        ipAddress: ip,
        userAgent: ua,
        detail: { action: "CREATE_DEVELOPER_BY_ADMIN" },
      });
      return reply.code(403).send({
        error: "Admins cannot create Developer accounts.",
      });
    }

    const pwError = validatePasswordStrength(password);
    if (pwError) {
      return reply.code(400).send({ error: pwError });
    }

    const passwordHash = await hashPassword(password);
    const newId = crypto.randomUUID();

    try {
      const created = await db.withTransaction(async (tx) => {
        const res = await tx.query<{
          id: string;
          user_id: string;
          display_name: string;
          role: UserRole;
          is_active: boolean;
          created_at: string | Date;
        }>(
          `INSERT INTO users
            (id, user_id, display_name, password_hash, role, is_active, created_by)
           VALUES ($1, $2, $3, $4, $5, TRUE, $6)
           RETURNING id, user_id, display_name, role, is_active, created_at`,
          [newId, userId, displayName, passwordHash, role, authUser.id],
        );

        await recordAccountAudit(tx, {
          actorUserId: authUser.id,
          targetUserId: newId,
          action: "USER_CREATED",
          newValue: { userId, displayName, role, isActive: true },
          ipAddress: ip,
        });

        return res.rows[0];
      });

      return reply.code(201).send({
        user: {
          id: created.id,
          userId: created.user_id,
          displayName: created.display_name,
          role: created.role,
          isActive: created.is_active,
          createdAt: new Date(created.created_at).toISOString(),
        },
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "";
      if (msg.includes("unique") || msg.includes("duplicate")) {
        return reply.code(409).send({ error: "User ID already exists." });
      }
      throw error;
    }
  });

  app.patch<{
    Params: { id: string };
    Body: { displayName?: string; role?: string; isActive?: boolean };
  }>("/api/admin/users/:id", async (request, reply) => {
    const authUser = await requireRole(request, reply, db, config, [
      "ADMIN",
      "DEVELOPER",
    ]);
    if (!authUser) return;

    const targetId = request.params.id;
    if (!UUID_REGEX.test(targetId)) {
      return reply.code(400).send({ error: "Invalid user ID." });
    }

    const ip = getClientIp(request);
    const ua = String(request.headers["user-agent"] ?? "");
    const nextRole =
      request.body?.role !== undefined
        ? String(request.body.role).trim().toUpperCase()
        : undefined;
    const nextDisplayName =
      request.body?.displayName !== undefined
        ? request.body.displayName.trim()
        : undefined;
    const nextActive = request.body?.isActive;

    if (
      nextRole !== undefined &&
      nextRole !== "USER" &&
      nextRole !== "ADMIN" &&
      nextRole !== "DEVELOPER"
    ) {
      return reply.code(400).send({ error: "Invalid role." });
    }
    if (
      nextDisplayName !== undefined &&
      (nextDisplayName.length < 1 || nextDisplayName.length > 80)
    ) {
      return reply
        .code(400)
        .send({ error: "Display name must be 1–80 characters." });
    }
    if (nextActive !== undefined && typeof nextActive !== "boolean") {
      return reply.code(400).send({ error: "isActive must be boolean." });
    }
    if (targetId === authUser.id && nextActive === false) {
      return reply
        .code(400)
        .send({ error: "You cannot deactivate your own active account." });
    }

    const currentRes = await db.query<{
      id: string;
      user_id: string;
      display_name: string;
      role: UserRole;
      is_active: boolean;
    }>(
      "SELECT id, user_id, display_name, role, is_active FROM users WHERE id = $1 LIMIT 1",
      [targetId],
    );
    const target = currentRes.rows[0];
    if (!target) {
      return reply.code(404).send({ error: "User not found." });
    }

    if (
      (target.role === "DEVELOPER" || nextRole === "DEVELOPER") &&
      authUser.role !== "DEVELOPER"
    ) {
      await recordSecurityEvent(db, {
        eventType: "PRIVILEGE_ESCALATION_BLOCKED",
        severity: "HIGH",
        actorUserId: authUser.id,
        attemptedUserId: target.user_id,
        ipAddress: ip,
        userAgent: ua,
        detail: {
          action: "ADMIN_TARGETED_DEVELOPER",
          targetRole: target.role,
          requestedRole: nextRole ?? null,
        },
      });
      return reply.code(403).send({
        error: "Admins cannot modify, promote, or deactivate Developer accounts.",
      });
    }

    const finalRole = (nextRole ?? target.role) as UserRole;
    const finalName = nextDisplayName ?? target.display_name;
    const finalActive = nextActive ?? target.is_active;

    await db.withTransaction(async (tx) => {
      await tx.query(
        `UPDATE users
         SET display_name = $2, role = $3, is_active = $4, updated_at = NOW()
         WHERE id = $1`,
        [targetId, finalName, finalRole, finalActive],
      );

      if (!finalActive || finalRole !== target.role) {
        await revokeAllUserSessions(
          tx,
          targetId,
          !finalActive ? "ACCOUNT_DEACTIVATED" : "ROLE_CHANGED",
        );
      }

      await recordAccountAudit(tx, {
        actorUserId: authUser.id,
        targetUserId: targetId,
        action:
          finalActive !== target.is_active
            ? finalActive
              ? "USER_ACTIVATED"
              : "USER_DEACTIVATED"
            : finalRole !== target.role
              ? "ROLE_CHANGED"
              : "USER_UPDATED",
        oldValue: {
          displayName: target.display_name,
          role: target.role,
          isActive: target.is_active,
        },
        newValue: {
          displayName: finalName,
          role: finalRole,
          isActive: finalActive,
        },
        ipAddress: ip,
      });

      if (!finalActive && target.is_active) {
        await recordSecurityEvent(tx, {
          eventType: "USER_DEACTIVATED",
          severity: "INFO",
          actorUserId: authUser.id,
          attemptedUserId: target.user_id,
          ipAddress: ip,
          userAgent: ua,
        });
      }
    });

    return {
      user: {
        id: targetId,
        userId: target.user_id,
        displayName: finalName,
        role: finalRole,
        isActive: finalActive,
      },
    };
  });

  app.post<{ Params: { id: string } }>(
    "/api/admin/users/:id/reset-password",
    async (request, reply) => {
      const authUser = await requireRole(request, reply, db, config, [
        "ADMIN",
        "DEVELOPER",
      ]);
      if (!authUser) return;

      const targetId = request.params.id;
      if (!UUID_REGEX.test(targetId)) {
        return reply.code(400).send({ error: "Invalid user ID." });
      }

      const ip = getClientIp(request);
      const ua = String(request.headers["user-agent"] ?? "");

      const targetRes = await db.query<{
        id: string;
        user_id: string;
        role: UserRole;
      }>("SELECT id, user_id, role FROM users WHERE id = $1 LIMIT 1", [targetId]);
      const target = targetRes.rows[0];
      if (!target) {
        return reply.code(404).send({ error: "User not found." });
      }

      if (target.role === "DEVELOPER" && authUser.role !== "DEVELOPER") {
        await recordSecurityEvent(db, {
          eventType: "PRIVILEGE_ESCALATION_BLOCKED",
          severity: "HIGH",
          actorUserId: authUser.id,
          attemptedUserId: target.user_id,
          ipAddress: ip,
          userAgent: ua,
          detail: { action: "RESET_DEVELOPER_PASSWORD_BY_ADMIN" },
        });
        return reply.code(403).send({
          error: "Admins cannot reset Developer passwords.",
        });
      }

      const resetToken = generateOpaqueToken(24);
      const tokenHash = sha256Hex(resetToken);
      const expiresAt = new Date(
        Date.now() + config.resetTokenTtlMinutes * 60 * 1000,
      );

      await db.withTransaction(async (tx) => {
        // Invalidate previous unused reset tokens for this user
        await tx.query(
          `UPDATE password_reset_tokens
           SET used_at = NOW()
           WHERE user_id = $1 AND used_at IS NULL`,
          [targetId],
        );

        await tx.query(
          `INSERT INTO password_reset_tokens (id, token_hash, user_id, issued_by, expires_at)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            crypto.randomUUID(),
            tokenHash,
            targetId,
            authUser.id,
            expiresAt.toISOString(),
          ],
        );

        await revokeAllUserSessions(tx, targetId, "PASSWORD_RESET_ISSUED");
        await recordAccountAudit(tx, {
          actorUserId: authUser.id,
          targetUserId: targetId,
          action: "PASSWORD_RESET_ISSUED",
          newValue: { expiresAt: expiresAt.toISOString() },
          ipAddress: ip,
        });
      });

      return {
        resetToken,
        userId: target.user_id,
        expiresAt: expiresAt.toISOString(),
      };
    },
  );
}
