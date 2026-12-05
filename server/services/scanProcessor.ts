import crypto from "node:crypto";
import type { AuthenticatedUser } from "../auth/session.js";
import type { DbAdapter, DbClient } from "../db/types.js";
import { cleanAwbCode, isValidAwb } from "./manifestParser.js";
import { recordSecurityEvent } from "./securityLog.js";

export type ScanSource = "hid" | "camera";
export type ScanOutcome = "accepted" | "duplicate" | "invalid" | "unknown";

export interface ScanRequestInput {
  clientEventId: string;
  awb: string;
  source: ScanSource;
  clientCapturedAt: string;
}

export interface SessionCounts {
  totalProducts: number;
  scannedCount: number;
  pendingCount: number;
  acceptedCount: number;
  duplicateCount: number;
  invalidCount: number;
  unknownCount: number;
}

export interface ScanProcessResponse {
  clientEventId: string;
  scanSessionId: string;
  awb: string;
  source: ScanSource;
  result: ScanOutcome;
  reason: string;
  serverRecordedAt: string;
  idempotentReplay: boolean;
  counts: SessionCounts;
}

export class ScanDomainError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "ScanDomainError";
  }
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sha256Payload(params: {
  userId: string;
  scanSessionId: string;
  awb: string;
  source: ScanSource;
}): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(params))
    .digest("hex");
}

async function querySessionCounts(
  db: { query: DbAdapter["query"] },
  scanSessionId: string,
): Promise<SessionCounts> {
  const itemsRes = await db.query<{
    total_products: string | number;
    scanned_count: string | number;
    pending_count: string | number;
  }>(
    `SELECT
       COUNT(*)::int AS total_products,
       COUNT(*) FILTER (WHERE status = 'SCANNED')::int AS scanned_count,
       COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending_count
     FROM scan_session_items
     WHERE scan_session_id = $1`,
    [scanSessionId],
  );

  const eventsRes = await db.query<{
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
     FROM scan_events
     WHERE scan_session_id = $1`,
    [scanSessionId],
  );

  const itemRow = itemsRes.rows[0] ?? {};
  const evRow = eventsRes.rows[0] ?? {};

  return {
    totalProducts: Number(itemRow.total_products ?? 0),
    scannedCount: Number(itemRow.scanned_count ?? 0),
    pendingCount: Number(itemRow.pending_count ?? 0),
    acceptedCount: Number(evRow.accepted_count ?? 0),
    duplicateCount: Number(evRow.duplicate_count ?? 0),
    invalidCount: Number(evRow.invalid_count ?? 0),
    unknownCount: Number(evRow.unknown_count ?? 0),
  };
}

export async function processServerScanEvent(
  db: DbAdapter,
  params: {
    authUser: AuthenticatedUser;
    scanSessionId: string;
    input: ScanRequestInput;
    ipAddress: string;
    userAgent: string;
  },
): Promise<ScanProcessResponse> {
  const { authUser, scanSessionId, input } = params;

  if (!UUID_REGEX.test(scanSessionId)) {
    throw new ScanDomainError("Invalid scan session ID", 400);
  }
  if (!UUID_REGEX.test(input.clientEventId)) {
    throw new ScanDomainError("clientEventId must be a valid UUID", 400);
  }
  if (input.source !== "hid" && input.source !== "camera") {
    throw new ScanDomainError("Scanner source must be 'hid' or 'camera'", 400);
  }

  const normalizedAwb = cleanAwbCode(input.awb);
  if (!normalizedAwb || normalizedAwb.length > 128) {
    throw new ScanDomainError("AWB value is empty or too long", 400);
  }

  const capturedDate = new Date(input.clientCapturedAt);
  const clientCapturedIso = Number.isNaN(capturedDate.getTime())
    ? new Date().toISOString()
    : capturedDate.toISOString();

  const payloadHash = sha256Payload({
    userId: authUser.id,
    scanSessionId,
    awb: normalizedAwb,
    source: input.source,
  });

  // Compute deterministic 32-bit advisory lock key from clientEventId to serialize exact-ID concurrency cleanly
  const lockDigest = crypto
    .createHash("sha256")
    .update(input.clientEventId.toLowerCase())
    .digest();
  const lockKey = lockDigest.readInt32BE(0);

  let conflictDetected = false;
  let response: ScanProcessResponse | null = null;

  await db.withTransaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [lockKey]);

    // 1. Strict idempotency check
    const existingIdem = await tx.query<{
      payload_hash: string;
      response_body_json: ScanProcessResponse;
    }>(
      `SELECT payload_hash, response_body_json
       FROM idempotency_records
       WHERE client_event_id = $1`,
      [input.clientEventId],
    );

    const idemRow = existingIdem.rows[0];
    if (idemRow) {
      if (idemRow.payload_hash !== payloadHash) {
        conflictDetected = true;
        return;
      }

      const freshCounts = await querySessionCounts(tx, scanSessionId);
      response = {
        ...idemRow.response_body_json,
        idempotentReplay: true,
        counts: freshCounts,
      };
      return;
    }

    // 2. Lock session row and verify ownership & ACTIVE state
    const sessionRes = await tx.query<{
      id: string;
      manifest_id: string;
      portal_slot: number;
      created_by: string;
      status: "ACTIVE" | "COMPLETED";
      started_at: string | Date | null;
    }>(
      `SELECT id, manifest_id, portal_slot, created_by, status, started_at
       FROM scan_sessions
       WHERE id = $1
       FOR UPDATE`,
      [scanSessionId],
    );

    const session = sessionRes.rows[0];
    if (!session) {
      throw new ScanDomainError("Scan session not found", 404);
    }

    if (authUser.role === "USER" && session.created_by !== authUser.id) {
      throw new ScanDomainError(
        "You do not have permission to scan into another user's session",
        403,
      );
    }

    if (session.status === "COMPLETED") {
      throw new ScanDomainError("Completed scan session cannot accept scans", 409);
    }

    if (session.started_at === null) {
      await tx.query(
        `UPDATE scan_sessions
         SET started_at = NOW()
         WHERE id = $1 AND started_at IS NULL`,
        [scanSessionId],
      );
    }

    // 3. Evaluate AWB atomically against scan_session_items
    let result: ScanOutcome;
    let reason: string;

    if (!isValidAwb(normalizedAwb)) {
      result = "invalid";
      reason = "INVALID_AWB_FORMAT";
    } else {
      const updateItem = await tx.query<{ id: number }>(
        `UPDATE scan_session_items
         SET status = 'SCANNED',
             first_scanned_at = NOW(),
             first_scanned_by = $3
         WHERE scan_session_id = $1
           AND awb = $2
           AND status = 'PENDING'
         RETURNING id`,
        [scanSessionId, normalizedAwb, authUser.id],
      );

      if (updateItem.rowCount === 1) {
        result = "accepted";
        reason = "ACCEPTED";
      } else {
        const existsItem = await tx.query<{ status: string }>(
          `SELECT status
           FROM scan_session_items
           WHERE scan_session_id = $1 AND awb = $2
           LIMIT 1`,
          [scanSessionId, normalizedAwb],
        );

        if (existsItem.rows[0]) {
          result = "duplicate";
          reason = "ALREADY_SCANNED";
        } else {
          result = "unknown";
          reason = "NOT_IN_MANIFEST";
        }
      }
    }

    // 4. Append immutable scan event
    const eventInsert = await tx.query<{ server_recorded_at: string | Date }>(
      `INSERT INTO scan_events
        (client_event_id, scan_session_id, manifest_id, portal_slot, user_id, user_id_snapshot, awb, result, reason, source, client_captured_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING server_recorded_at`,
      [
        input.clientEventId,
        scanSessionId,
        session.manifest_id,
        session.portal_slot,
        authUser.id,
        authUser.userId,
        normalizedAwb,
        result,
        reason,
        input.source,
        clientCapturedIso,
      ],
    );

    const serverRecordedAt = new Date(
      eventInsert.rows[0]?.server_recorded_at ?? Date.now(),
    ).toISOString();

    const counts = await querySessionCounts(tx, scanSessionId);

    const freshResponse: ScanProcessResponse = {
      clientEventId: input.clientEventId,
      scanSessionId,
      awb: normalizedAwb,
      source: input.source,
      result,
      reason,
      serverRecordedAt,
      idempotentReplay: false,
      counts,
    };

    // 5. Persist idempotency snapshot
    await tx.query(
      `INSERT INTO idempotency_records
        (client_event_id, user_id, scan_session_id, awb, source, payload_hash, response_status, response_body_json)
       VALUES ($1, $2, $3, $4, $5, $6, 200, $7::jsonb)`,
      [
        input.clientEventId,
        authUser.id,
        scanSessionId,
        normalizedAwb,
        input.source,
        payloadHash,
        JSON.stringify(freshResponse),
      ],
    );

    response = freshResponse;
  });

  if (conflictDetected) {
    await recordSecurityEvent(db, {
      eventType: "IDEMPOTENCY_CONFLICT",
      severity: "HIGH",
      actorUserId: authUser.id,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      detail: {
        clientEventId: input.clientEventId,
        scanSessionId,
        awb: normalizedAwb,
      },
    });
    throw new ScanDomainError(
      "Idempotency key reused with mismatched payload, user, or session",
      409,
    );
  }

  if (!response) {
    throw new ScanDomainError("Failed to record scan event", 500);
  }

  return response;
}

export async function getAuthoritativeCounts(
  db: DbClient,
  scanSessionId: string,
): Promise<SessionCounts> {
  return querySessionCounts(db, scanSessionId);
}
