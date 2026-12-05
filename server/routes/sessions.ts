import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { AppConfig } from "../config.js";
import type { DbAdapter } from "../db/types.js";
import {
  getClientIp,
  rejectImmutableManifestMutation,
  requireReadyAuth,
} from "../middleware/auth.js";
import { buildSafeCsv, sanitizeDownloadFilename } from "../services/csvExporter.js";
import {
  ManifestValidationError,
  type ParsedManifest,
  parseUploadedManifest,
} from "../services/manifestParser.js";
import { allocateDailyReferenceId } from "../services/referenceId.js";
import {
  getAuthoritativeCounts,
  processServerScanEvent,
  ScanDomainError,
  type ScanRequestInput,
} from "../services/scanProcessor.js";
import { recordAccountAudit, recordSecurityEvent } from "../services/securityLog.js";
import { formatReportDate, getStationTimezone } from "../services/timezone.js";
import type { ObjectStorage } from "../storage/objectStorage.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function registerSessionRoutes(
  app: FastifyInstance,
  deps: { db: DbAdapter; storage: ObjectStorage; config: AppConfig },
): void {
  const { db, storage, config } = deps;

  app.post("/api/manifest-uploads", async (request, reply) => {
    const authUser = await requireReadyAuth(request, reply, db, config);
    if (!authUser) return;

    const ip = getClientIp(request);
    const ua = String(request.headers["user-agent"] ?? "");

    let portalSlotRaw: string | undefined;
    let clientRequestIdRaw: string | undefined;
    let conflictingTargetId = false;
    let fileBuffer: Buffer | null = null;
    let filename = "";
    let mimeType = "";

    try {
      const parts = request.parts();
      for await (const part of parts) {
        if (part.type === "field" && part.fieldname === "portalSlot") {
          portalSlotRaw = String(part.value ?? "").trim();
        } else if (part.type === "field" && part.fieldname === "clientRequestId") {
          clientRequestIdRaw = String(part.value ?? "").trim();
        } else if (
          part.type === "field" &&
          (part.fieldname === "scanSessionId" ||
            part.fieldname === "sessionId" ||
            part.fieldname === "manifestId") &&
          String(part.value ?? "").trim().length > 0
        ) {
          conflictingTargetId = true;
        } else if (part.type === "file" && part.fieldname === "file") {
          filename = part.filename ?? "";
          mimeType = part.mimetype ?? "";
          fileBuffer = await part.toBuffer();
        }
      }
    } catch (error) {
      await recordSecurityEvent(db, {
        eventType: "INVALID_UPLOAD_REJECTED",
        severity: "WARN",
        actorUserId: authUser.id,
        ipAddress: ip,
        userAgent: ua,
        detail: { reason: "MULTIPART_LIMIT_OR_ERROR" },
      });
      return reply.code(413).send({
        error:
          error instanceof Error
            ? error.message
            : "Uploaded file exceeded maximum size limit.",
      });
    }

    if (conflictingTargetId) {
      await recordSecurityEvent(db, {
        eventType: "MANIFEST_MUTATION_BLOCKED",
        severity: "WARN",
        actorUserId: authUser.id,
        ipAddress: ip,
        userAgent: ua,
        detail: {
          method: request.method,
          path: request.url,
          reason: "SECOND_MANIFEST_OR_REPLACEMENT_BLOCKED",
        },
      });
      return reply.code(409).send({
        error:
          "Each scanning session accepts exactly one immutable manifest; replacing or attaching a second manifest is prohibited.",
      });
    }

    const portalSlot = Number.parseInt(portalSlotRaw ?? "", 10);
    if (!Number.isInteger(portalSlot) || portalSlot < 1 || portalSlot > 5) {
      return reply
        .code(400)
        .send({ error: "Select an active portal (slots 1–5) before uploading." });
    }

    if (!fileBuffer || !filename) {
      return reply.code(400).send({ error: "Manifest file is required." });
    }

    let uploadClientRequestId: string | null = null;
    if (clientRequestIdRaw) {
      if (!UUID_REGEX.test(clientRequestIdRaw)) {
        return reply
          .code(400)
          .send({ error: "clientRequestId must be a valid UUID." });
      }
      uploadClientRequestId = clientRequestIdRaw;
    }

    const portalRes = await db.query<{
      slot_number: number;
      code: string;
      name: string;
      is_active: boolean;
    }>(
      `SELECT slot_number, code, name, is_active
       FROM portals WHERE slot_number = $1 LIMIT 1`,
      [portalSlot],
    );
    const portal = portalRes.rows[0];
    if (!portal?.is_active) {
      return reply.code(400).send({
        error: "Selected portal is inactive. Only active portals accept uploads.",
      });
    }

    let parsed: ParsedManifest;
    try {
      parsed = await parseUploadedManifest({
        buffer: fileBuffer,
        filename,
        mimeType,
        maxUploadBytes: config.maxUploadBytes,
        maxRows: config.maxManifestRows,
        maxXlsxUncompressedBytes: config.maxXlsxUncompressedBytes,
      });
    } catch (error) {
      if (error instanceof ManifestValidationError) {
        await recordSecurityEvent(db, {
          eventType: "INVALID_UPLOAD_REJECTED",
          severity: error.statusCode === 413 ? "WARN" : "INFO",
          actorUserId: authUser.id,
          ipAddress: ip,
          userAgent: ua,
          detail: { reason: error.reason, filename },
        });
        return reply.code(error.statusCode).send({ error: error.message });
      }
      throw error;
    }

    const payloadSha256 = crypto
      .createHash("sha256")
      .update(fileBuffer)
      .digest("hex");
    const stationTimezone = await getStationTimezone(db, config.stationTimezone);
    const now = new Date();
    const reportDate = formatReportDate(now, stationTimezone);

    const txOutcome = await db.withTransaction(async (tx) => {
      if (uploadClientRequestId) {
        const replayRes = await tx.query<{
          manifest_id: string;
          reference_id: string;
          portal_slot: number;
          portal_name_snapshot: string;
          portal_code_snapshot: string;
          file_sha256: string;
          original_filename: string;
          total_awbs: number;
          manifest_duplicates_ignored: number;
          manifest_invalid_ignored: number;
          uploaded_at: string | Date;
          report_date: string | Date;
          session_id: string;
          session_status: "ACTIVE" | "COMPLETED";
        }>(
          `SELECT
             m.id AS manifest_id,
             m.reference_id,
             m.portal_slot,
             m.portal_name_snapshot,
             m.portal_code_snapshot,
             m.file_sha256,
             m.original_filename,
             m.total_awbs,
             m.manifest_duplicates_ignored,
             m.manifest_invalid_ignored,
             m.uploaded_at,
             m.report_date,
             s.id AS session_id,
             s.status AS session_status
           FROM manifest_uploads m
           INNER JOIN scan_sessions s ON s.manifest_id = m.id
           WHERE m.uploaded_by = $1 AND m.client_request_id = $2
           LIMIT 1`,
          [authUser.id, uploadClientRequestId],
        );

        const existing = replayRes.rows[0];
        if (existing) {
          if (
            existing.portal_slot !== portal.slot_number ||
            existing.file_sha256 !== payloadSha256
          ) {
            return {
              kind: "conflict" as const,
              error:
                "Idempotency key already used for a different manifest upload.",
            };
          }

          const awbsRes = await tx.query<{ awb: string }>(
            `SELECT awb FROM scan_session_items
             WHERE scan_session_id = $1
             ORDER BY line_order ASC`,
            [existing.session_id],
          );
          const replayCounts = await getAuthoritativeCounts(
            tx,
            existing.session_id,
          );
          const replayDate =
            existing.report_date instanceof Date
              ? existing.report_date.toISOString().slice(0, 10)
              : String(existing.report_date).slice(0, 10);

          return {
            kind: "replay" as const,
            manifestId: existing.manifest_id,
            sessionId: existing.session_id,
            referenceId: existing.reference_id,
            fileName: existing.original_filename,
            totalAwbs: Number(existing.total_awbs),
            duplicatesIgnored: Number(existing.manifest_duplicates_ignored),
            invalidIgnored: Number(existing.manifest_invalid_ignored),
            sha256: existing.file_sha256,
            uploadedAt: new Date(existing.uploaded_at).toISOString(),
            reportDate: replayDate,
            portalSlot: existing.portal_slot,
            portalName: existing.portal_name_snapshot,
            portalCode: existing.portal_code_snapshot,
            status: existing.session_status,
            awbs: awbsRes.rows.map((r) => r.awb),
            counts: replayCounts,
          };
        }
      }

      const manifestId = crypto.randomUUID();
      const scanSessionId = crypto.randomUUID();
      const allocated = await allocateDailyReferenceId(tx, {
        portalSlot: portal.slot_number,
        portalCode: portal.code,
        portalName: portal.name,
        reportDate,
      });

      const stored = await storage.putPrivateObject(
        fileBuffer,
        mimeType || "application/octet-stream",
        { objectKey: `manifests/${allocated.referenceId}` },
      );

      await tx.query(
        `INSERT INTO manifest_uploads (
           id, reference_id, client_request_id,
           portal_slot, portal_name_snapshot, portal_code_snapshot,
           original_filename, mime_type, file_size_bytes, file_sha256,
           storage_driver, storage_object_key, total_awbs,
           manifest_duplicates_ignored, manifest_invalid_ignored,
           uploaded_by, uploaded_by_user_id_snapshot, uploaded_at, report_date
         ) VALUES (
           $1, $2, $3,
           $4, $5, $6,
           $7, $8, $9, $10,
           $11, $12, $13,
           $14, $15,
           $16, $17, $18, $19
         )`,
        [
          manifestId,
          allocated.referenceId,
          uploadClientRequestId,
          portal.slot_number,
          portal.name,
          portal.code,
          parsed.sanitizedFilename,
          mimeType || "application/octet-stream",
          stored.sizeBytes,
          stored.sha256,
          stored.driver,
          stored.objectKey,
          parsed.awbs.length,
          parsed.duplicates,
          parsed.invalid,
          authUser.id,
          authUser.userId,
          now.toISOString(),
          reportDate,
        ],
      );

      // Batch insert manifest_awbs and scan_session_items in chunks of 1000
      const chunkSize = 1000;
      for (let offset = 0; offset < parsed.awbs.length; offset += chunkSize) {
        const chunk = parsed.awbs.slice(offset, offset + chunkSize);
        const placeholders: string[] = [];
        const values: unknown[] = [];
        chunk.forEach((awb, idx) => {
          const base = idx * 3;
          placeholders.push(`($${base + 1}, $${base + 2}, $${base + 3})`);
          values.push(manifestId, awb, offset + idx + 1);
        });
        await tx.query(
          `INSERT INTO manifest_awbs (manifest_id, awb, line_order) VALUES ${placeholders.join(",")}`,
          values,
        );
      }

      await tx.query(
        `INSERT INTO scan_sessions (
           id, reference_id, manifest_id, portal_slot, portal_name_snapshot, portal_code_snapshot,
           report_date, created_by, created_by_user_id_snapshot, status, started_at, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'ACTIVE', $10, $10)`,
        [
          scanSessionId,
          allocated.referenceId,
          manifestId,
          portal.slot_number,
          portal.name,
          portal.code,
          reportDate,
          authUser.id,
          authUser.userId,
          now.toISOString(),
        ],
      );

      for (let offset = 0; offset < parsed.awbs.length; offset += chunkSize) {
        const chunk = parsed.awbs.slice(offset, offset + chunkSize);
        const placeholders: string[] = [];
        const values: unknown[] = [];
        chunk.forEach((awb, idx) => {
          const base = idx * 3;
          placeholders.push(`($${base + 1}, $${base + 2}, $${base + 3})`);
          values.push(scanSessionId, awb, offset + idx + 1);
        });
        await tx.query(
          `INSERT INTO scan_session_items (scan_session_id, awb, line_order) VALUES ${placeholders.join(",")}`,
          values,
        );
      }

      const freshCounts = await getAuthoritativeCounts(tx, scanSessionId);

      return {
        kind: "created" as const,
        manifestId,
        sessionId: scanSessionId,
        referenceId: allocated.referenceId,
        objectKey: stored.objectKey,
        sha256: stored.sha256,
        counts: freshCounts,
      };
    });

    if (txOutcome.kind === "conflict") {
      return reply.code(409).send({ error: txOutcome.error });
    }

    if (txOutcome.kind === "replay") {
      return reply.code(200).send({
        idempotentReplay: true,
        referenceId: txOutcome.referenceId,
        manifest: {
          id: txOutcome.manifestId,
          referenceId: txOutcome.referenceId,
          fileName: txOutcome.fileName,
          totalAwbs: txOutcome.totalAwbs,
          duplicatesIgnored: txOutcome.duplicatesIgnored,
          invalidIgnored: txOutcome.invalidIgnored,
          sha256: txOutcome.sha256,
          uploadedAt: txOutcome.uploadedAt,
          reportDate: txOutcome.reportDate,
        },
        session: {
          id: txOutcome.sessionId,
          referenceId: txOutcome.referenceId,
          portalSlot: txOutcome.portalSlot,
          portalName: txOutcome.portalName,
          portalCode: txOutcome.portalCode,
          status: txOutcome.status,
          reportDate: txOutcome.reportDate,
          awbs: txOutcome.awbs,
          counts: txOutcome.counts,
        },
      });
    }

    await recordAccountAudit(db, {
      actorUserId: authUser.id,
      targetUserId: null,
      action: "MANIFEST_UPLOADED",
      newValue: {
        referenceId: txOutcome.referenceId,
        manifestId: txOutcome.manifestId,
        scanSessionId: txOutcome.sessionId,
        portalSlot: portal.slot_number,
        portalCode: portal.code,
        storageObjectKey: txOutcome.objectKey,
        totalAwbs: parsed.awbs.length,
        originalFilename: parsed.sanitizedFilename,
      },
      ipAddress: ip,
    });

    return reply.code(201).send({
      idempotentReplay: false,
      referenceId: txOutcome.referenceId,
      manifest: {
        id: txOutcome.manifestId,
        referenceId: txOutcome.referenceId,
        fileName: parsed.sanitizedFilename,
        totalAwbs: parsed.awbs.length,
        duplicatesIgnored: parsed.duplicates,
        invalidIgnored: parsed.invalid,
        sha256: txOutcome.sha256,
        uploadedAt: now.toISOString(),
        reportDate,
      },
      session: {
        id: txOutcome.sessionId,
        referenceId: txOutcome.referenceId,
        portalSlot: portal.slot_number,
        portalName: portal.name,
        portalCode: portal.code,
        status: "ACTIVE",
        reportDate,
        awbs: parsed.awbs,
        counts: txOutcome.counts,
      },
    });
  });

  for (const method of ["DELETE", "PUT", "PATCH"] as const) {
    app.route({
      method,
      url: "/api/manifest-uploads",
      handler: async (request, reply) =>
        rejectImmutableManifestMutation(request, reply, db, config, {
          collectionMethodOnly: true,
          errorForForbidden:
            "Uploaded manifest files cannot be deleted or replaced.",
          errorForMethodNotAllowed:
            "Manifest uploads are immutable; only POST creation is permitted.",
        }),
    });

    app.route({
      method,
      url: "/api/manifest-uploads/:id",
      handler: async (request, reply) =>
        rejectImmutableManifestMutation(request, reply, db, config, {
          errorForForbidden:
            "Uploaded manifest files are permanent and cannot be deleted or replaced.",
        }),
    });

    app.route({
      method,
      url: "/api/scan-sessions/:id",
      handler: async (request, reply) =>
        rejectImmutableManifestMutation(request, reply, db, config, {
          errorForForbidden:
            "Scan sessions and uploaded manifest records cannot be deleted or replaced.",
        }),
    });
  }

  for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
    for (const url of [
      "/api/scan-sessions/:id/manifest",
      "/api/scan-sessions/:id/manifests",
    ]) {
      app.route<{ Params: { id: string } }>({
        method,
        url,
        handler: async (request, reply) => {
          const authUser = await requireReadyAuth(request, reply, db, config);
          if (!authUser) return;
          await recordSecurityEvent(db, {
            eventType: "MANIFEST_MUTATION_BLOCKED",
            severity: "WARN",
            actorUserId: authUser.id,
            ipAddress: getClientIp(request),
            userAgent: String(request.headers["user-agent"] ?? ""),
            detail: {
              method: request.method,
              path: request.url,
              reason: "SESSION_MANIFEST_IMMUTABLE",
            },
          });
          return reply.code(409).send({
            error:
              "Each scanning session already has an immutable manifest; replacing or uploading another manifest is prohibited.",
          });
        },
      });
    }
  }

  app.get("/api/scan-sessions", async (request, reply) => {
    const authUser = await requireReadyAuth(request, reply, db, config);
    if (!authUser) return;

    const isPrivileged =
      authUser.role === "ADMIN" || authUser.role === "DEVELOPER";

    const res = await db.query<{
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
      total_awbs: number;
      scanned_count: string | number;
      latest_task_status: string | null;
      latest_task_reason: string | null;
      latest_task_remarks: string | null;
      latest_task_recorded_at: string | Date | null;
      latest_task_by_user_id: string | null;
      latest_task_by_display_name: string | null;
    }>(
      `SELECT
         s.id, s.reference_id, s.manifest_id, s.portal_slot, s.portal_name_snapshot, s.portal_code_snapshot,
         s.report_date, s.created_by_user_id_snapshot, s.status, s.started_at, s.completed_at, s.created_at,
         m.original_filename, m.total_awbs,
         (SELECT COUNT(*)::int FROM scan_session_items i WHERE i.scan_session_id = s.id AND i.status = 'SCANNED') AS scanned_count,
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
       ${isPrivileged ? "" : "WHERE s.created_by = $1"}
       ORDER BY s.created_at DESC
       LIMIT 50`,
      isPrivileged ? [] : [authUser.id],
    );

    return {
      sessions: res.rows.map((r) => ({
        id: r.id,
        referenceId: r.reference_id,
        manifestId: r.manifest_id,
        portalSlot: r.portal_slot,
        portalName: r.portal_name_snapshot,
        portalCode: r.portal_code_snapshot,
        reportDate:
          r.report_date instanceof Date
            ? r.report_date.toISOString().slice(0, 10)
            : String(r.report_date).slice(0, 10),
        createdByUserId: r.created_by_user_id_snapshot,
        status: r.status,
        startedAt: r.started_at ? new Date(r.started_at).toISOString() : null,
        completedAt: r.completed_at
          ? new Date(r.completed_at).toISOString()
          : null,
        createdAt: new Date(r.created_at).toISOString(),
        fileName: r.original_filename,
        totalAwbs: Number(r.total_awbs),
        scannedCount: Number(r.scanned_count),
        latestTaskOutcome: r.latest_task_status as "COMPLETED" | null,
        latestTaskReason: r.latest_task_reason,
        latestTaskRemarks: r.latest_task_remarks,
        latestTaskRecordedAt: r.latest_task_recorded_at
          ? new Date(r.latest_task_recorded_at).toISOString()
          : null,
        latestTaskByUserId: r.latest_task_by_user_id,
        latestTaskByDisplayName: r.latest_task_by_display_name,
      })),
    };
  });

  app.get<{ Params: { id: string } }>(
    "/api/scan-sessions/:id",
    async (request, reply) => {
      const authUser = await requireReadyAuth(request, reply, db, config);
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
        created_by: string;
        created_by_user_id_snapshot: string;
        status: "ACTIVE" | "COMPLETED";
        started_at: string | Date | null;
        completed_at: string | Date | null;
        created_at: string | Date;
        original_filename: string;
        manifest_duplicates_ignored: number;
        manifest_invalid_ignored: number;
      }>(
        `SELECT s.*, m.original_filename, m.manifest_duplicates_ignored, m.manifest_invalid_ignored
         FROM scan_sessions s
         INNER JOIN manifest_uploads m ON m.id = s.manifest_id
         WHERE s.id = $1 LIMIT 1`,
        [sessionId],
      );

      const session = sessRes.rows[0];
      if (!session) {
        return reply.code(404).send({ error: "Scan session not found." });
      }

      if (authUser.role === "USER" && session.created_by !== authUser.id) {
        return reply.code(403).send({ error: "Insufficient permissions." });
      }

      const itemsRes = await db.query<{
        awb: string;
        status: "PENDING" | "SCANNED";
      }>(
        `SELECT awb, status FROM scan_session_items
         WHERE scan_session_id = $1
         ORDER BY line_order ASC`,
        [sessionId],
      );

      const eventsRes = await db.query<{
        client_event_id: string;
        awb: string;
        result: string;
        reason: string;
        source: string;
        server_recorded_at: string | Date;
      }>(
        `SELECT client_event_id, awb, result, reason, source, server_recorded_at
         FROM scan_events
         WHERE scan_session_id = $1
         ORDER BY server_recorded_at DESC, id DESC
         LIMIT 100`,
        [sessionId],
      );

      const taskEventsRes = await db.query<{
        id: string;
        task_status: "COMPLETED";
        reason: string;
        remarks: string;
        actor_user_id_snapshot: string;
        actor_display_name_snapshot: string;
        recorded_at: string | Date;
      }>(
        `SELECT id, task_status, reason, remarks, actor_user_id_snapshot,
                actor_display_name_snapshot, recorded_at
         FROM scan_session_task_events
         WHERE scan_session_id = $1 AND task_status = 'COMPLETED'
         ORDER BY recorded_at DESC, id DESC
         LIMIT 50`,
        [sessionId],
      );
      const latestTask = taskEventsRes.rows[0] ?? null;

      const counts = await getAuthoritativeCounts(db, sessionId);

      return {
        session: {
          id: session.id,
          referenceId: session.reference_id,
          manifestId: session.manifest_id,
          portalSlot: session.portal_slot,
          portalName: session.portal_name_snapshot,
          portalCode: session.portal_code_snapshot,
          reportDate:
            session.report_date instanceof Date
              ? session.report_date.toISOString().slice(0, 10)
              : String(session.report_date).slice(0, 10),
          createdByUserId: session.created_by_user_id_snapshot,
          status: session.status,
          startedAt: session.started_at
            ? new Date(session.started_at).toISOString()
            : null,
          completedAt: session.completed_at
            ? new Date(session.completed_at).toISOString()
            : null,
          createdAt: new Date(session.created_at).toISOString(),
          fileName: session.original_filename,
          manifestDuplicatesIgnored: session.manifest_duplicates_ignored,
          manifestInvalidIgnored: session.manifest_invalid_ignored,
          counts,
          latestTaskOutcome: latestTask ? latestTask.task_status : null,
          latestTaskReason: latestTask ? latestTask.reason : null,
          latestTaskRemarks: latestTask ? latestTask.remarks : null,
          latestTaskRecordedAt: latestTask
            ? new Date(latestTask.recorded_at).toISOString()
            : null,
          latestTaskByUserId: latestTask
            ? latestTask.actor_user_id_snapshot
            : null,
          latestTaskByDisplayName: latestTask
            ? latestTask.actor_display_name_snapshot
            : null,
          taskEvents: taskEventsRes.rows.map((te) => ({
            id: te.id,
            taskStatus: te.task_status,
            reason: te.reason,
            remarks: te.remarks,
            actorUserId: te.actor_user_id_snapshot,
            actorDisplayName: te.actor_display_name_snapshot,
            recordedAt: new Date(te.recorded_at).toISOString(),
          })),
          manifestAwbs: itemsRes.rows.map((i) => i.awb),
          scannedAwbs: itemsRes.rows
            .filter((i) => i.status === "SCANNED")
            .map((i) => i.awb),
          recentEvents: eventsRes.rows.map((e) => ({
            clientEventId: e.client_event_id,
            awb: e.awb,
            result: e.result,
            reason: e.reason,
            source: e.source,
            serverRecordedAt: new Date(e.server_recorded_at).toISOString(),
          })),
        },
      };
    },
  );

  app.post<{
    Params: { id: string };
    Body: { events?: ScanRequestInput[] } & Partial<ScanRequestInput>;
  }>("/api/scan-sessions/:id/scans", async (request, reply) => {
    const authUser = await requireReadyAuth(request, reply, db, config);
    if (!authUser) return;

    const ip = getClientIp(request);
    const ua = String(request.headers["user-agent"] ?? "");

    const body = request.body ?? {};
    const eventsInput: ScanRequestInput[] = Array.isArray(body.events)
      ? body.events
      : [
          {
            clientEventId: String(body.clientEventId ?? ""),
            awb: String(body.awb ?? ""),
            source: body.source as ScanRequestInput["source"],
            clientCapturedAt: String(
              body.clientCapturedAt ?? new Date().toISOString(),
            ),
          },
        ];

    if (!eventsInput.length || eventsInput.length > 100) {
      return reply
        .code(400)
        .send({ error: "Provide between 1 and 100 scan events per request." });
    }

    const results = [];
    try {
      for (const item of eventsInput) {
        const processed = await processServerScanEvent(db, {
          authUser,
          scanSessionId: request.params.id,
          input: item,
          ipAddress: ip,
          userAgent: ua,
        });
        results.push(processed);
      }
    } catch (error) {
      if (error instanceof ScanDomainError) {
        return reply.code(error.statusCode).send({ error: error.message });
      }
      throw error;
    }

    const latest = results[results.length - 1];
    return {
      result: latest,
      results,
      counts: latest?.counts,
    };
  });

  async function submitValidatedTaskCompletion(params: {
    sessionId: string;
    rawStatus?: unknown;
    rawReason: unknown;
    rawRemarks?: unknown;
    rawClientRequestId?: unknown;
    authUser: NonNullable<Awaited<ReturnType<typeof requireReadyAuth>>>;
  }) {
    const {
      sessionId,
      rawStatus,
      rawReason,
      rawRemarks,
      rawClientRequestId,
      authUser,
    } = params;

    if (!UUID_REGEX.test(sessionId)) {
      return {
        statusCode: 400 as const,
        body: { error: "Invalid scan session ID." },
      };
    }

    if (rawStatus !== undefined && rawStatus !== "COMPLETED") {
      return {
        statusCode: 400 as const,
        body: {
          error: "Only COMPLETED task completion submissions are supported.",
        },
      };
    }

    const trimmedReason =
      typeof rawReason === "string" ? rawReason.trim() : "";
    if (!trimmedReason || trimmedReason.length > 1000) {
      return {
        statusCode: 400 as const,
        body: {
          error:
            "A mandatory completion reason (1 to 1000 characters) is required before submission.",
        },
      };
    }

    if (rawRemarks !== undefined && rawRemarks !== null && typeof rawRemarks !== "string") {
      return {
        statusCode: 400 as const,
        body: { error: "Remarks must be plain text." },
      };
    }
    const trimmedRemarks =
      typeof rawRemarks === "string" ? rawRemarks.trim() : "";
    if (trimmedRemarks.length > 2000) {
      return {
        statusCode: 400 as const,
        body: { error: "Remarks must be at most 2000 characters." },
      };
    }

    let clientRequestId: string | null = null;
    if (
      rawClientRequestId !== undefined &&
      rawClientRequestId !== null &&
      String(rawClientRequestId).trim() !== ""
    ) {
      const candidate = String(rawClientRequestId).trim();
      if (!UUID_REGEX.test(candidate)) {
        return {
          statusCode: 400 as const,
          body: { error: "clientRequestId must be a valid UUID." },
        };
      }
      clientRequestId = candidate;
    }

    const txResult = await db.withTransaction(async (tx) => {
      const sessRes = await tx.query<{
        id: string;
        reference_id: string;
        created_by: string;
        portal_slot: number;
        portal_name_snapshot: string;
        portal_code_snapshot: string;
        original_filename: string;
        status: "ACTIVE" | "COMPLETED";
        completed_at: string | Date | null;
      }>(
        `SELECT s.id, s.reference_id, s.created_by, s.portal_slot, s.portal_name_snapshot, s.portal_code_snapshot,
                m.original_filename, s.status, s.completed_at
         FROM scan_sessions s
         INNER JOIN manifest_uploads m ON m.id = s.manifest_id
         WHERE s.id = $1
         FOR UPDATE OF s`,
        [sessionId],
      );

      const sessionRow = sessRes.rows[0];
      if (!sessionRow) {
        return { kind: "error" as const, statusCode: 404 as const, error: "Scan session not found." };
      }

      if (authUser.role === "USER" && sessionRow.created_by !== authUser.id) {
        return {
          kind: "error" as const,
          statusCode: 403 as const,
          error: "Insufficient permissions.",
        };
      }

      if (clientRequestId) {
        const existingEvent = await tx.query<{
          id: string;
          scan_session_id: string;
          portal_slot: number;
          portal_name_snapshot: string;
          portal_code_snapshot: string;
          task_status: "COMPLETED";
          reason: string;
          remarks: string;
          actor_user_id_snapshot: string;
          actor_display_name_snapshot: string;
          recorded_at: string | Date;
        }>(
          `SELECT id, scan_session_id, portal_slot, portal_name_snapshot, portal_code_snapshot,
                  task_status, reason, remarks, actor_user_id_snapshot,
                  actor_display_name_snapshot, recorded_at
           FROM scan_session_task_events
           WHERE client_request_id = $1
           LIMIT 1`,
          [clientRequestId],
        );
        const replay = existingEvent.rows[0];
        if (replay) {
          if (replay.scan_session_id !== sessionId) {
            return {
              kind: "error" as const,
              statusCode: 409 as const,
              error: "Idempotency key already used for a different scan session.",
            };
          }
          return {
            kind: "ok" as const,
            idempotentReplay: true,
            sessionStatus: sessionRow.status,
            completedAt: sessionRow.completed_at
              ? new Date(sessionRow.completed_at).toISOString()
              : null,
            taskEvent: {
              id: replay.id,
              referenceId: sessionRow.reference_id,
              scanSessionId: replay.scan_session_id,
              fileName: sessionRow.original_filename,
              portalSlot: replay.portal_slot,
              portalNameSnapshot: replay.portal_name_snapshot,
              portalCodeSnapshot: replay.portal_code_snapshot,
              taskStatus: replay.task_status,
              reason: replay.reason,
              remarks: replay.remarks,
              actorUserId: replay.actor_user_id_snapshot,
              actorDisplayName: replay.actor_display_name_snapshot,
              recordedAt: new Date(replay.recorded_at).toISOString(),
            },
          };
        }
      }

      if (sessionRow.status === "COMPLETED") {
        return {
          kind: "error" as const,
          statusCode: 409 as const,
          error:
            "This task session is already completed and permanently locked against reopening or duplicate submission.",
        };
      }

      const eventId = crypto.randomUUID();
      const inserted = await tx.query<{ recorded_at: string | Date }>(
        `INSERT INTO scan_session_task_events (
           id, client_request_id, scan_session_id, reference_id, portal_slot,
           portal_name_snapshot, portal_code_snapshot,
           task_status, reason, remarks,
           actor_user_id, actor_user_id_snapshot, actor_display_name_snapshot
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'COMPLETED', $8, $9, $10, $11, $12)
         RETURNING recorded_at`,
        [
          eventId,
          clientRequestId,
          sessionId,
          sessionRow.reference_id,
          sessionRow.portal_slot,
          sessionRow.portal_name_snapshot,
          sessionRow.portal_code_snapshot,
          trimmedReason,
          trimmedRemarks,
          authUser.id,
          authUser.userId,
          authUser.displayName,
        ],
      );

      const upd = await tx.query<{ completed_at: string | Date }>(
        `UPDATE scan_sessions
         SET status = 'COMPLETED',
             completed_at = NOW(),
             completed_by = $2
         WHERE id = $1
         RETURNING completed_at`,
        [sessionId, authUser.id],
      );
      const completedAtIso = new Date(
        upd.rows[0]?.completed_at ?? Date.now(),
      ).toISOString();

      return {
        kind: "ok" as const,
        idempotentReplay: false,
        sessionStatus: "COMPLETED" as const,
        completedAt: completedAtIso,
        taskEvent: {
          id: eventId,
          referenceId: sessionRow.reference_id,
          scanSessionId: sessionId,
          fileName: sessionRow.original_filename,
          portalSlot: sessionRow.portal_slot,
          portalNameSnapshot: sessionRow.portal_name_snapshot,
          portalCodeSnapshot: sessionRow.portal_code_snapshot,
          taskStatus: "COMPLETED" as const,
          reason: trimmedReason,
          remarks: trimmedRemarks,
          actorUserId: authUser.userId,
          actorDisplayName: authUser.displayName,
          recordedAt: new Date(
            inserted.rows[0]?.recorded_at ?? Date.now(),
          ).toISOString(),
        },
      };
    });

    if (txResult.kind === "error") {
      return {
        statusCode: txResult.statusCode,
        body: { error: txResult.error },
      };
    }

    const counts = await getAuthoritativeCounts(db, sessionId);
    return {
      statusCode: 200 as const,
      body: {
        ok: true,
        idempotentReplay: txResult.idempotentReplay,
        status: txResult.sessionStatus,
        taskStatus: txResult.taskEvent.taskStatus,
        completedAt: txResult.completedAt,
        taskEvent: txResult.taskEvent,
        counts,
      },
    };
  }

  app.post<{
    Params: { id: string };
    Body: {
      status?: string;
      reason?: string;
      remarks?: string;
      clientRequestId?: string;
    };
  }>("/api/scan-sessions/:id/task-outcome", async (request, reply) => {
    const authUser = await requireReadyAuth(request, reply, db, config);
    if (!authUser) return;

    const outcome = await submitValidatedTaskCompletion({
      sessionId: request.params.id,
      rawStatus: request.body?.status,
      rawReason: request.body?.reason,
      rawRemarks: request.body?.remarks,
      rawClientRequestId: request.body?.clientRequestId,
      authUser,
    });
    return reply.code(outcome.statusCode).send(outcome.body);
  });

  app.post<{
    Params: { id: string };
    Body: { reason?: string; remarks?: string; clientRequestId?: string };
  }>("/api/scan-sessions/:id/complete", async (request, reply) => {
    const authUser = await requireReadyAuth(request, reply, db, config);
    if (!authUser) return;

    const outcome = await submitValidatedTaskCompletion({
      sessionId: request.params.id,
      rawStatus: "COMPLETED",
      rawReason: request.body?.reason,
      rawRemarks: request.body?.remarks,
      rawClientRequestId: request.body?.clientRequestId,
      authUser,
    });
    return reply.code(outcome.statusCode).send(outcome.body);
  });

  app.post<{
    Params: { id: string };
    Body: { exportType?: "MISSING_CSV" | "FULL_SESSION_CSV" };
  }>("/api/scan-sessions/:id/exports", async (request, reply) => {
    const authUser = await requireReadyAuth(request, reply, db, config);
    if (!authUser) return;

    const sessionId = request.params.id;
    if (!UUID_REGEX.test(sessionId)) {
      return reply.code(400).send({ error: "Invalid scan session ID." });
    }

    const exportType =
      request.body?.exportType === "FULL_SESSION_CSV"
        ? "FULL_SESSION_CSV"
        : "MISSING_CSV";

    const sessRes = await db.query<{
      id: string;
      reference_id: string;
      created_by: string;
      portal_code_snapshot: string;
      report_date: string | Date;
    }>(
      `SELECT id, reference_id, created_by, portal_code_snapshot, report_date
       FROM scan_sessions WHERE id = $1 LIMIT 1`,
      [sessionId],
    );

    const session = sessRes.rows[0];
    if (!session) {
      return reply.code(404).send({ error: "Scan session not found." });
    }
    if (authUser.role === "USER" && session.created_by !== authUser.id) {
      return reply.code(403).send({ error: "Insufficient permissions." });
    }

    const itemsRes = await db.query<{
      awb: string;
      status: string;
      first_scanned_at: string | Date | null;
    }>(
      exportType === "MISSING_CSV"
        ? `SELECT awb, status, first_scanned_at
           FROM scan_session_items
           WHERE scan_session_id = $1 AND status = 'PENDING'
           ORDER BY line_order ASC`
        : `SELECT awb, status, first_scanned_at
           FROM scan_session_items
           WHERE scan_session_id = $1
           ORDER BY line_order ASC`,
      [sessionId],
    );

    const dateStr =
      session.report_date instanceof Date
        ? session.report_date.toISOString().slice(0, 10)
        : String(session.report_date).slice(0, 10);

    const refBase =
      session.reference_id ||
      `arabian-scanner-${session.portal_code_snapshot.toLowerCase()}-${dateStr}`;
    const fileName = sanitizeDownloadFilename(
      `${refBase}-${exportType === "MISSING_CSV" ? "missing" : "all"}.csv`,
    );

    const csv =
      exportType === "MISSING_CSV"
        ? buildSafeCsv(
            ["AWB"],
            itemsRes.rows.map((r) => [r.awb]),
          )
        : buildSafeCsv(
            ["AWB", "Status", "ScannedAtUTC"],
            itemsRes.rows.map((r) => [
              r.awb,
              r.status,
              r.first_scanned_at
                ? new Date(r.first_scanned_at).toISOString()
                : "",
            ]),
          );

    const exportId = crypto.randomUUID();
    const ins = await db.query<{ exported_at: string | Date }>(
      `INSERT INTO export_logs
        (id, scan_session_id, reference_id, exported_by, exported_by_user_id_snapshot, export_type, file_name, row_count)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING exported_at`,
      [
        exportId,
        sessionId,
        session.reference_id,
        authUser.id,
        authUser.userId,
        exportType,
        fileName,
        itemsRes.rows.length,
      ],
    );

    return {
      exportId,
      referenceId: session.reference_id,
      fileName,
      exportType,
      rowCount: itemsRes.rows.length,
      exportedAt: new Date(
        ins.rows[0]?.exported_at ?? Date.now(),
      ).toISOString(),
      csv,
    };
  });
}
