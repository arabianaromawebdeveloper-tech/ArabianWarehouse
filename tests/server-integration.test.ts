// @vitest-environment node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { PGlite } from "@electric-sql/pglite";
import ExcelJS from "exceljs";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../server/auth/password.js";
import { loadConfig, validateProductionConfig } from "../server/config.js";
import { createPGliteAdapter } from "../server/db/client.js";
import { runMigrations } from "../server/db/migrate.js";
import type { DbAdapter } from "../server/db/types.js";
import { buildApp } from "../server/index.js";
import { buildSafeCsv } from "../server/services/csvExporter.js";
import { parseUploadedManifest } from "../server/services/manifestParser.js";
import { allocateDailyReferenceId } from "../server/services/referenceId.js";
import { formatReportDate } from "../server/services/timezone.js";
import { LocalPrivateObjectStorage } from "../server/storage/objectStorage.js";

function buildMultipartPayload(params: {
  portalSlot?: number | string;
  clientRequestId?: string;
  filename: string;
  mimeType: string;
  content: Buffer | string;
}): { body: Buffer; headers: Record<string, string> } {
  const boundary = `----ArabianBoundary${crypto.randomUUID().replace(/-/g, "")}`;
  const chunks: Buffer[] = [];

  if (params.portalSlot !== undefined) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="portalSlot"\r\n\r\n${params.portalSlot}\r\n`,
      ),
    );
  }

  if (params.clientRequestId) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="clientRequestId"\r\n\r\n${params.clientRequestId}\r\n`,
      ),
    );
  }

  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${params.filename}"\r\nContent-Type: ${params.mimeType}\r\n\r\n`,
    ),
  );
  chunks.push(
    typeof params.content === "string"
      ? Buffer.from(params.content, "utf8")
      : params.content,
  );
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));

  return {
    body: Buffer.concat(chunks),
    headers: {
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
  };
}

function extractCookie(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers["set-cookie"];
  const first = Array.isArray(raw) ? String(raw[0]) : String(raw ?? "");
  return first.split(";")[0] ?? "";
}

describe("Server integration (Real PostgreSQL PGlite + Fastify)", () => {
  let pg: PGlite;
  let db: DbAdapter;
  let app: FastifyInstance;
  let storageDir: string;

  const devId = crypto.randomUUID();
  const adminId = crypto.randomUUID();
  const userAId = crypto.randomUUID();
  const userBId = crypto.randomUUID();

  beforeAll(async () => {
    storageDir = fs.mkdtempSync(path.join(os.tmpdir(), "arabian-store-"));
    pg = new PGlite();
    db = createPGliteAdapter(pg);
    await runMigrations(db);

    const config = loadConfig({
      NODE_ENV: "test",
      APP_ORIGIN: "https://scanner.test.local",
      STATION_TIMEZONE: "Asia/Kolkata",
      STORAGE_DRIVER: "local-private",
      STORAGE_LOCAL_DIR: storageDir,
      LOCKOUT_THRESHOLD: "3",
      LOCKOUT_MINUTES: "15",
      RATE_LIMIT_MAX_ATTEMPTS: "50",
    });

    const storage = new LocalPrivateObjectStorage(storageDir);
    app = buildApp({ db, storage, config, enableLogger: false });
    await app.ready();

    const devHash = await hashPassword("DevPass123");
    const adminHash = await hashPassword("AdminPass123");
    const userHash = await hashPassword("UserPass123");

    await db.query(
      `INSERT INTO users (id, user_id, display_name, password_hash, role, is_active)
       VALUES
         ($1, 'DEV001', 'Lead Developer', $2, 'DEVELOPER', TRUE),
         ($3, 'ADM001', 'Station Admin', $4, 'ADMIN', TRUE),
         ($5, 'USR001', 'Operator One', $6, 'USER', TRUE),
         ($7, 'USR002', 'Operator Two', $6, 'USER', TRUE)`,
      [devId, devHash, adminId, adminHash, userAId, userHash, userBId],
    );
  });

  beforeEach(async () => {
    // Keep portals 1..5 in clean baseline between tests
    await db.query(
      `UPDATE portals
       SET code = CASE slot_number
         WHEN 1 THEN 'AMAZON'
         WHEN 2 THEN 'PORTAL_2'
         WHEN 3 THEN 'PORTAL_3'
         WHEN 4 THEN 'PORTAL_4'
         WHEN 5 THEN 'PORTAL_5'
       END,
       name = CASE slot_number
         WHEN 1 THEN 'Amazon'
         WHEN 2 THEN 'Portal 2'
         WHEN 3 THEN 'Portal 3'
         WHEN 4 THEN 'Portal 4'
         WHEN 5 THEN 'Portal 5'
       END,
       is_active = (slot_number = 1)`,
    );
    await db.query(
      "UPDATE users SET is_active = TRUE, failed_login_attempts = 0, locked_until = NULL, must_change_password = FALSE",
    );
  });

  afterAll(async () => {
    await app.close();
    await db.close();
    fs.rmSync(storageDir, { recursive: true, force: true });
  });

  async function loginAs(userId: string, password: string): Promise<string> {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { userId, password },
    });
    expect(res.statusCode).toBe(200);
    return extractCookie(res);
  }

  it("enforces database-level five-portal constraints and append-only triggers", async () => {
    const portals = await db.query<{ slot_number: number }>(
      "SELECT slot_number FROM portals ORDER BY slot_number",
    );
    expect(portals.rows.map((r) => r.slot_number)).toEqual([1, 2, 3, 4, 5]);

    await expect(
      db.query(
        "INSERT INTO portals (slot_number, code, name, is_active) VALUES (6, 'SIX', 'Portal 6', FALSE)",
      ),
    ).rejects.toThrow(/permanently fixed/i);

    await expect(
      db.query("DELETE FROM portals WHERE slot_number = 5"),
    ).rejects.toThrow(/cannot be deleted/i);

    await expect(
      db.query("UPDATE portals SET slot_number = 2 WHERE slot_number = 1"),
    ).rejects.toThrow(/immutable/i);

    await expect(
      db.query("DELETE FROM users WHERE id = $1", [userBId]),
    ).rejects.toThrow(/cannot be physically deleted/i);
  });

  it("hashes passwords securely with scrypt and validates auth cookies, rotation, and logout revocation", async () => {
    const hash = await hashPassword("Warehouse99");
    expect(hash).toMatch(/^scrypt\$16384\$/);
    expect(hash.includes("Warehouse99")).toBe(false);
    expect(await verifyPassword("Warehouse99", hash)).toBe(true);
    expect(await verifyPassword("WrongPass99", hash)).toBe(false);

    const unauth = await app.inject({ method: "GET", url: "/api/portals" });
    expect(unauth.statusCode).toBe(401);

    const badLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { userId: "USR001", password: "WrongPassword1" },
    });
    expect(badLogin.statusCode).toBe(401);
    expect(badLogin.json().error).toBe("Invalid User ID or password.");

    const loginRes = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { userId: "USR001", password: "UserPass123" },
    });
    expect(loginRes.statusCode).toBe(200);
    const setCookieHeader = String(loginRes.headers["set-cookie"]);
    expect(setCookieHeader).toContain("HttpOnly");
    expect(setCookieHeader).toContain("SameSite=Lax");
    expect(loginRes.json().user.role).toBe("USER");
    expect(JSON.stringify(loginRes.json())).not.toContain("passwordHash");

    const cookie1 = extractCookie(loginRes);
    const me1 = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { cookie: cookie1 },
    });
    expect(me1.statusCode).toBe(200);

    // Logout revokes token in database
    await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { cookie: cookie1 },
    });

    const afterLogout = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { cookie: cookie1 },
    });
    expect(afterLogout.statusCode).toBe(401);
  });

  it("locks out accounts after repeated failed login attempts and blocks CSRF foreign origins", async () => {
    for (let i = 0; i < 3; i++) {
      await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { userId: "USR002", password: "WrongPass1" },
      });
    }

    const lockedRes = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { userId: "USR002", password: "UserPass123" },
    });
    expect(lockedRes.statusCode).toBe(429);

    const cookie = await loginAs("USR001", "UserPass123");
    const csrfRes = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: {
        cookie,
        origin: "https://evil-attacker.example",
      },
    });
    expect(csrfRes.statusCode).toBe(403);
  });

  it("enforces USER, ADMIN, and DEVELOPER boundaries including Developer escalation blocks and single-use reset tokens", async () => {
    const userCookie = await loginAs("USR001", "UserPass123");
    const adminCookie = await loginAs("ADM001", "AdminPass123");
    const devCookie = await loginAs("DEV001", "DevPass123");

    // USER blocked from Admin & Developer
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/admin/reports/daily",
          headers: { cookie: userCookie },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/developer/diagnostics",
          headers: { cookie: userCookie },
        })
      ).statusCode,
    ).toBe(403);

    // ADMIN blocked from Developer dashboard & creating/modifying DEVELOPER accounts
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/developer/diagnostics",
          headers: { cookie: adminCookie },
        })
      ).statusCode,
    ).toBe(403);

    const adminCreateDev = await app.inject({
      method: "POST",
      url: "/api/admin/users",
      headers: { cookie: adminCookie },
      payload: {
        userId: "ROGUEDEV",
        displayName: "Rogue",
        password: "Password123",
        role: "DEVELOPER",
      },
    });
    expect(adminCreateDev.statusCode).toBe(403);

    const adminPatchDev = await app.inject({
      method: "PATCH",
      url: `/api/admin/users/${devId}`,
      headers: { cookie: adminCookie },
      payload: { isActive: false },
    });
    expect(adminPatchDev.statusCode).toBe(403);

    const adminResetDev = await app.inject({
      method: "POST",
      url: `/api/admin/users/${devId}/reset-password`,
      headers: { cookie: adminCookie },
    });
    expect(adminResetDev.statusCode).toBe(403);

    // ADMIN can create USER & ADMIN accounts, issue single-use reset tokens, and immediately cut off deactivated sessions
    const createUserRes = await app.inject({
      method: "POST",
      url: "/api/admin/users",
      headers: { cookie: adminCookie },
      payload: {
        userId: "USR_NEW",
        displayName: "New Operator",
        password: "TempPass123",
        role: "USER",
      },
    });
    expect(createUserRes.statusCode).toBe(201);
    const createdUuid = createUserRes.json().user.id as string;

    const newCookie = await loginAs("USR_NEW", "TempPass123");
    const resetIssue = await app.inject({
      method: "POST",
      url: `/api/admin/users/${createdUuid}/reset-password`,
      headers: { cookie: adminCookie },
    });
    expect(resetIssue.statusCode).toBe(200);
    const resetToken = resetIssue.json().resetToken as string;

    // Session revoked immediately when reset issued
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/auth/me",
          headers: { cookie: newCookie },
        })
      ).statusCode,
    ).toBe(401);

    // Single-use token succeeds once and fails replay
    const completeReset = await app.inject({
      method: "POST",
      url: "/api/auth/reset-password",
      payload: { token: resetToken, newPassword: "UpdatedPass123" },
    });
    expect(completeReset.statusCode).toBe(200);

    const replayReset = await app.inject({
      method: "POST",
      url: "/api/auth/reset-password",
      payload: { token: resetToken, newPassword: "AnotherPass123" },
    });
    expect(replayReset.statusCode).toBe(400);

    // Deactivation cuts off logged-in user immediately
    const freshNewCookie = await loginAs("USR_NEW", "UpdatedPass123");
    await app.inject({
      method: "PATCH",
      url: `/api/admin/users/${createdUuid}`,
      headers: { cookie: adminCookie },
      payload: { isActive: false },
    });
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/auth/me",
          headers: { cookie: freshNewCookie },
        })
      ).statusCode,
    ).toBe(401);

    // DEVELOPER diagnostics & config work without exposing secrets
    const diagRes = await app.inject({
      method: "GET",
      url: "/api/developer/diagnostics",
      headers: { cookie: devCookie },
    });
    expect(diagRes.statusCode).toBe(200);
    expect(diagRes.json().database.ok).toBe(true);
    expect(diagRes.json().storage.ok).toBe(true);
    expect(JSON.stringify(diagRes.json())).not.toContain("passwordHash");
  });

  it("enforces upload limits, XLSM/macro/ZIP spoofing rejection, active-portal gate, atomic concurrent deduplication, idempotency conflicts, and immutable daily portal history", async () => {
    const userACookie = await loginAs("USR001", "UserPass123");
    const userBCookie = await loginAs("USR002", "UserPass123");
    const adminCookie = await loginAs("ADM001", "AdminPass123");

    // 1. Reject upload on inactive portal slot 2
    const inactiveUpload = buildMultipartPayload({
      portalSlot: 2,
      filename: "a.csv",
      mimeType: "text/csv",
      content: "AWB\nMYEC1118771222\n",
    });
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/manifest-uploads",
          headers: { ...inactiveUpload.headers, cookie: userACookie },
          payload: inactiveUpload.body,
        })
      ).statusCode,
    ).toBe(400);

    // 2. Reject XLSM
    const xlsmUpload = buildMultipartPayload({
      portalSlot: 1,
      filename: "macro.xlsm",
      mimeType: "application/vnd.ms-excel.sheet.macroEnabled.12",
      content: "dummy",
    });
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/manifest-uploads",
          headers: { ...xlsmUpload.headers, cookie: userACookie },
          payload: xlsmUpload.body,
        })
      ).statusCode,
    ).toBe(400);

    // 3. Reject ZIP spoofed as CSV
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("S").addRow(["AWB"]).commit();
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());
    const spoofedCsv = buildMultipartPayload({
      portalSlot: 1,
      filename: "fake.csv",
      mimeType: "text/csv",
      content: xlsxBuf,
    });
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/manifest-uploads",
          headers: { ...spoofedCsv.headers, cookie: userACookie },
          payload: spoofedCsv.body,
        })
      ).statusCode,
    ).toBe(400);

    // 4. Valid CSV upload on Slot 1 (Amazon)
    const validCsv = buildMultipartPayload({
      portalSlot: 1,
      filename: "../evil/../../amazon-manifest.csv",
      mimeType: "text/csv",
      content:
        "AWB Number\nMYEC1118771222\nMYEP1135777291\nMYEC1118771222\nBAD-AWB\n",
    });
    const uploadRes = await app.inject({
      method: "POST",
      url: "/api/manifest-uploads",
      headers: { ...validCsv.headers, cookie: userACookie },
      payload: validCsv.body,
    });
    expect(uploadRes.statusCode).toBe(201);
    const uploaded = uploadRes.json();
    expect(uploaded.manifest.totalAwbs).toBe(2);
    expect(uploaded.manifest.duplicatesIgnored).toBe(1);
    expect(uploaded.manifest.invalidIgnored).toBe(1);
    expect(uploaded.manifest.fileName).toBe("amazon-manifest.csv");
    const sessionId = uploaded.session.id as string;
    const manifestId = uploaded.manifest.id as string;

    // 5. IDOR check: USR002 cannot read or scan into USR001's session
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/scan-sessions/${sessionId}`,
          headers: { cookie: userBCookie },
        })
      ).statusCode,
    ).toBe(403);

    // 6. Reject invalid scanner source ('manual')
    const manualReject = await app.inject({
      method: "POST",
      url: `/api/scan-sessions/${sessionId}/scans`,
      headers: { cookie: userACookie },
      payload: {
        clientEventId: crypto.randomUUID(),
        awb: "MYEC1118771222",
        source: "manual",
        clientCapturedAt: new Date().toISOString(),
      },
    });
    expect(manualReject.statusCode).toBe(400);

    // 7. Concurrent scans for SAME AWB with DIFFERENT clientEventIds -> exactly 1 accepted, 1 duplicate!
    const ev1 = crypto.randomUUID();
    const ev2 = crypto.randomUUID();
    const [r1, r2] = await Promise.all([
      app.inject({
        method: "POST",
        url: `/api/scan-sessions/${sessionId}/scans`,
        headers: { cookie: userACookie },
        payload: {
          clientEventId: ev1,
          awb: "MYEC1118771222",
          source: "hid",
          clientCapturedAt: new Date().toISOString(),
        },
      }),
      app.inject({
        method: "POST",
        url: `/api/scan-sessions/${sessionId}/scans`,
        headers: { cookie: userACookie },
        payload: {
          clientEventId: ev2,
          awb: "MYEC1118771222",
          source: "camera",
          clientCapturedAt: new Date().toISOString(),
        },
      }),
    ]);
    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    const outcomes = [r1.json().result.result, r2.json().result.result].sort();
    expect(outcomes).toEqual(["accepted", "duplicate"]);

    // 8. Idempotent retry of ev1 returns original result with idempotentReplay: true
    const replaySame = await app.inject({
      method: "POST",
      url: `/api/scan-sessions/${sessionId}/scans`,
      headers: { cookie: userACookie },
      payload: {
        clientEventId: ev1,
        awb: "MYEC1118771222",
        source: "hid",
        clientCapturedAt: new Date().toISOString(),
      },
    });
    expect(replaySame.statusCode).toBe(200);
    expect(replaySame.json().result.idempotentReplay).toBe(true);

    // 9. Reusing ev1 with a different payload returns 409 Conflict
    const conflictRes = await app.inject({
      method: "POST",
      url: `/api/scan-sessions/${sessionId}/scans`,
      headers: { cookie: userACookie },
      payload: {
        clientEventId: ev1,
        awb: "MYEP1135777291",
        source: "hid",
        clientCapturedAt: new Date().toISOString(),
      },
    });
    expect(conflictRes.statusCode).toBe(409);

    // 10. Invalid vs Unknown AWB scan attribution
    const invRes = await app.inject({
      method: "POST",
      url: `/api/scan-sessions/${sessionId}/scans`,
      headers: { cookie: userACookie },
      payload: {
        clientEventId: crypto.randomUUID(),
        awb: "BAD*CODE",
        source: "hid",
        clientCapturedAt: new Date().toISOString(),
      },
    });
    expect(invRes.json().result.result).toBe("invalid");

    const unkRes = await app.inject({
      method: "POST",
      url: `/api/scan-sessions/${sessionId}/scans`,
      headers: { cookie: userACookie },
      payload: {
        clientEventId: crypto.randomUUID(),
        awb: "UNKNOWN999",
        source: "camera",
        clientCapturedAt: new Date().toISOString(),
      },
    });
    expect(unkRes.json().result.result).toBe("unknown");

    // 11. Rename & deactivate Portal Slot 1 while session is active -> active session finishes & exports, AND history keeps "Amazon" snapshot!
    await app.inject({
      method: "PATCH",
      url: "/api/admin/portals/1",
      headers: { cookie: adminCookie },
      payload: { name: "Amazon UAE", isActive: false },
    });

    const completeRes = await app.inject({
      method: "POST",
      url: `/api/scan-sessions/${sessionId}/complete`,
      headers: { cookie: userACookie },
      payload: { reason: "Shift end complete" },
    });
    expect(completeRes.statusCode).toBe(200);

    const exportRes = await app.inject({
      method: "POST",
      url: `/api/scan-sessions/${sessionId}/exports`,
      headers: { cookie: userACookie },
      payload: { exportType: "MISSING_CSV" },
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.json().csv).toContain("MYEP1135777291");

    // Admin daily report preserves upload-time "Amazon" snapshot & separate counters
    const reportDate = uploaded.session.reportDate as string;
    const dailyRes = await app.inject({
      method: "GET",
      url: `/api/admin/reports/daily?date=${reportDate}`,
      headers: { cookie: adminCookie },
    });
    expect(dailyRes.statusCode).toBe(200);
    const slot1Folder = dailyRes.json().portals[0];
    expect(slot1Folder.currentName).toBe("Amazon UAE");
    expect(slot1Folder.isActive).toBe(false);
    expect(slot1Folder.sessions[0].portalNameAtUpload).toBe("Amazon");
    expect(slot1Folder.sessions[0].acceptedCount).toBe(1);
    expect(slot1Folder.sessions[0].duplicateCount).toBe(1);
    expect(slot1Folder.sessions[0].invalidCount).toBe(1);
    expect(slot1Folder.sessions[0].unknownCount).toBe(1);
    expect(slot1Folder.sessions[0].exportCount).toBe(1);

    // Admin original file download works via authenticated endpoint
    const downloadRes = await app.inject({
      method: "GET",
      url: `/api/admin/manifests/${manifestId}/download`,
      headers: { cookie: adminCookie },
    });
    expect(downloadRes.statusCode).toBe(200);
    expect(downloadRes.body).toContain("MYEC1118771222");

    // Verify append-only constraint on scan_events & formula injection prevention
    await expect(
      db.query("DELETE FROM scan_events WHERE scan_session_id = $1", [
        sessionId,
      ]),
    ).rejects.toThrow(/append-only/i);

    const safeCsv = buildSafeCsv(["Note"], [["=CMD('calc')"], ["+SUM(1,2)"]]);
    expect(safeCsv).toContain("'=CMD('calc')");
    expect(safeCsv).toContain("'+SUM(1,2)");

    // Midnight Asia/Kolkata rollover verification (18:29 UTC = 23:59 IST same day; 18:31 UTC = 00:01 IST next day)
    expect(
      formatReportDate(new Date("2026-12-03T18:29:00Z"), "Asia/Kolkata"),
    ).toBe("2026-12-03");
    expect(
      formatReportDate(new Date("2026-12-03T18:31:00Z"), "Asia/Kolkata"),
    ).toBe("2026-12-04");
  });

  it("permanently blocks USER and ADMIN from deleting or replacing uploaded manifests across logout/login and session completion", async () => {
    const userCookie = await loginAs("USR001", "UserPass123");
    const adminCookie = await loginAs("ADM001", "AdminPass123");
    const devCookie = await loginAs("DEV001", "DevPass123");

    const csvPayload = "AWB Number\nIMMUTABLE001\nIMMUTABLE002\n";
    const expectedSha = crypto
      .createHash("sha256")
      .update(csvPayload, "utf8")
      .digest("hex");

    const uploadPayload = buildMultipartPayload({
      portalSlot: 1,
      filename: "immutable-shift.csv",
      mimeType: "text/csv",
      content: csvPayload,
    });

    const uploadRes = await app.inject({
      method: "POST",
      url: "/api/manifest-uploads",
      headers: { ...uploadPayload.headers, cookie: userCookie },
      payload: uploadPayload.body,
    });
    expect(uploadRes.statusCode).toBe(201);
    const manifestId = uploadRes.json().manifest.id as string;
    const sessionId = uploadRes.json().session.id as string;
    expect(uploadRes.json().manifest.sha256).toBe(expectedSha);

    // Unauthenticated DELETE/PUT/PATCH rejected with 401
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/api/manifest-uploads/${manifestId}`,
        })
      ).statusCode,
    ).toBe(401);

    // USER cannot delete or replace via any HTTP method (even sending multipart replacement body)
    const replaceAttempt = buildMultipartPayload({
      portalSlot: 1,
      filename: "replacement.csv",
      mimeType: "text/csv",
      content: "AWB Number\nREPLACED999\n",
    });

    for (const req of [
      { method: "DELETE" as const, url: `/api/manifest-uploads/${manifestId}` },
      {
        method: "PUT" as const,
        url: `/api/manifest-uploads/${manifestId}`,
        headers: replaceAttempt.headers,
        payload: replaceAttempt.body,
      },
      {
        method: "PATCH" as const,
        url: `/api/manifest-uploads/${manifestId}`,
        payload: { fileName: "renamed.csv" },
      },
      { method: "DELETE" as const, url: `/api/scan-sessions/${sessionId}` },
      {
        method: "PUT" as const,
        url: `/api/scan-sessions/${sessionId}`,
        payload: { status: "ACTIVE" },
      },
      { method: "DELETE" as const, url: `/api/admin/manifests/${manifestId}` },
    ]) {
      const res = await app.inject({
        method: req.method,
        url: req.url,
        headers: { ...(req.headers ?? {}), cookie: userCookie },
        payload: req.payload,
      });
      expect(res.statusCode).toBe(403);
    }

    expect(
      (
        await app.inject({
          method: "DELETE",
          url: "/api/manifest-uploads",
          headers: { cookie: userCookie },
        })
      ).statusCode,
    ).toBe(405);

    // Record scan + complete + export, then logout & re-login as USER
    const scanRes = await app.inject({
      method: "POST",
      url: `/api/scan-sessions/${sessionId}/scans`,
      headers: { cookie: userCookie },
      payload: {
        clientEventId: crypto.randomUUID(),
        awb: "IMMUTABLE001",
        source: "hid",
        clientCapturedAt: new Date().toISOString(),
      },
    });
    expect(scanRes.statusCode).toBe(200);

    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/scan-sessions/${sessionId}/complete`,
          headers: { cookie: userCookie },
          payload: { reason: "Immutable shift check complete" },
        })
      ).statusCode,
    ).toBe(200);

    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/scan-sessions/${sessionId}/exports`,
          headers: { cookie: userCookie },
          payload: { exportType: "FULL_SESSION_CSV" },
        })
      ).statusCode,
    ).toBe(200);

    await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { cookie: userCookie },
    });
    const reAuthUserCookie = await loginAs("USR001", "UserPass123");

    // Restriction persists after logout/login and session completion
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/api/manifest-uploads/${manifestId}`,
          headers: { cookie: reAuthUserCookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "PUT",
          url: `/api/manifest-uploads/${manifestId}`,
          headers: { cookie: reAuthUserCookie },
          payload: { awbs: ["NEW001"] },
        })
      ).statusCode,
    ).toBe(403);

    // ADMIN also cannot delete or replace uploaded manifests, while GET download & reports remain working
    for (const req of [
      { method: "DELETE" as const, url: `/api/manifest-uploads/${manifestId}` },
      { method: "PUT" as const, url: `/api/manifest-uploads/${manifestId}` },
      { method: "DELETE" as const, url: `/api/admin/manifests/${manifestId}` },
      { method: "PATCH" as const, url: `/api/admin/manifests/${manifestId}` },
    ]) {
      const res = await app.inject({
        method: req.method,
        url: req.url,
        headers: { cookie: adminCookie },
      });
      expect(res.statusCode).toBe(403);
    }

    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/api/admin/manifests/${manifestId}/download`,
          headers: { cookie: adminCookie },
        })
      ).statusCode,
    ).toBe(405);

    const adminDownload = await app.inject({
      method: "GET",
      url: `/api/admin/manifests/${manifestId}/download`,
      headers: { cookie: adminCookie },
    });
    expect(adminDownload.statusCode).toBe(200);
    expect(
      crypto
        .createHash("sha256")
        .update(adminDownload.body, "utf8")
        .digest("hex"),
    ).toBe(expectedSha);

    // DEVELOPER HTTP attempts also stay governed cleanly with 405 & audit logging
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/api/admin/manifests/${manifestId}`,
          headers: { cookie: devCookie },
        })
      ).statusCode,
    ).toBe(405);

    // DB triggers enforce immutability of manifest_uploads & manifest_awbs directly
    await expect(
      db.query("DELETE FROM manifest_uploads WHERE id = $1", [manifestId]),
    ).rejects.toThrow(/append-only/i);
    await expect(
      db.query(
        "UPDATE manifest_uploads SET original_filename = 'hacked.csv' WHERE id = $1",
        [manifestId],
      ),
    ).rejects.toThrow(/append-only/i);
    await expect(
      db.query("DELETE FROM manifest_awbs WHERE manifest_id = $1", [manifestId]),
    ).rejects.toThrow(/append-only/i);

    // Verify private file in storage & session history / exports remain intact and security event was logged without file contents
    const secRows = await db.query<{
      event_type: string;
      detail_json: Record<string, unknown>;
    }>(
      "SELECT event_type, detail_json FROM security_events WHERE event_type = 'MANIFEST_MUTATION_BLOCKED'",
    );
    expect(secRows.rows.length).toBeGreaterThanOrEqual(5);
    expect(JSON.stringify(secRows.rows)).not.toContain("REPLACED999");

    const sessionCheck = await app.inject({
      method: "GET",
      url: `/api/scan-sessions/${sessionId}`,
      headers: { cookie: reAuthUserCookie },
    });
    expect(sessionCheck.statusCode).toBe(200);
    expect(sessionCheck.json().session.manifestAwbs).toEqual([
      "IMMUTABLE001",
      "IMMUTABLE002",
    ]);
    expect(sessionCheck.json().session.scannedAwbs).toEqual(["IMMUTABLE001"]);
  });

  it("enforces strict portal-slot & date isolation, snapshots, filtering, pagination, and RBAC on portal AWB & Scan Event report APIs", async () => {
    const userCookie = await loginAs("USR001", "UserPass123");
    const adminCookie = await loginAs("ADM001", "AdminPass123");
    const devCookie = await loginAs("DEV001", "DevPass123");

    // Activate Slot 2 as "Flipkart" cleanly
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: "/api/admin/portals/2",
          headers: { cookie: adminCookie },
          payload: { code: "FLIPKART", name: "Flipkart", isActive: true },
        })
      ).statusCode,
    ).toBe(200);

    // Upload Slot 1 manifest (2 AWBs)
    const slot1Csv = buildMultipartPayload({
      portalSlot: 1,
      filename: "slot1-isolated.csv",
      mimeType: "text/csv",
      content: "AWB Number\nISOAMZ001\nISOAMZ002\n",
    });
    const up1 = await app.inject({
      method: "POST",
      url: "/api/manifest-uploads",
      headers: { ...slot1Csv.headers, cookie: userCookie },
      payload: slot1Csv.body,
    });
    expect(up1.statusCode).toBe(201);
    const sess1Id = up1.json().session.id as string;
    const reportDate = up1.json().session.reportDate as string;

    // Upload Slot 2 manifest (1 AWB) under "Flipkart" snapshot
    const slot2Csv = buildMultipartPayload({
      portalSlot: 2,
      filename: "slot2-flipkart.csv",
      mimeType: "text/csv",
      content: "AWB Number\nISOFLP001\n",
    });
    const up2 = await app.inject({
      method: "POST",
      url: "/api/manifest-uploads",
      headers: { ...slot2Csv.headers, cookie: userCookie },
      payload: slot2Csv.body,
    });
    expect(up2.statusCode).toBe(201);
    const sess2Id = up2.json().session.id as string;

    // Scan Slot 1: accepted, repeated duplicate, invalid, unknown (repeated scan must NOT duplicate Original AWB row!)
    for (const scan of [
      { awb: "ISOAMZ001", source: "hid" },
      { awb: "ISOAMZ001", source: "camera" },
      { awb: "BAD*123", source: "hid" },
      { awb: "UNKNOWN777", source: "camera" },
    ]) {
      expect(
        (
          await app.inject({
            method: "POST",
            url: `/api/scan-sessions/${sess1Id}/scans`,
            headers: { cookie: userCookie },
            payload: {
              clientEventId: crypto.randomUUID(),
              awb: scan.awb,
              source: scan.source,
              clientCapturedAt: new Date().toISOString(),
            },
          })
        ).statusCode,
      ).toBe(200);
    }

    // Scan Slot 2 once
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/scan-sessions/${sess2Id}/scans`,
          headers: { cookie: userCookie },
          payload: {
            clientEventId: crypto.randomUUID(),
            awb: "ISOFLP001",
            source: "camera",
            clientCapturedAt: new Date().toISOString(),
          },
        })
      ).statusCode,
    ).toBe(200);

    // Rename Slot 2 AFTER upload -> historical portalNameSnapshot must remain "Flipkart"
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: "/api/admin/portals/2",
          headers: { cookie: adminCookie },
          payload: { name: "Flipkart North", isActive: true },
        })
      ).statusCode,
    ).toBe(200);

    // RBAC: USER gets 403 on both portal report endpoints
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/admin/reports/portals/1/awbs?date=${reportDate}`,
          headers: { cookie: userCookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/admin/reports/portals/1/events?date=${reportDate}`,
          headers: { cookie: userCookie },
        })
      ).statusCode,
    ).toBe(403);

    // Validation: invalid slot, bad date, negative limit -> 400
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/admin/reports/portals/6/awbs?date=${reportDate}`,
          headers: { cookie: adminCookie },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/admin/reports/portals/1/events?date=2026-02-31",
          headers: { cookie: adminCookie },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/admin/reports/portals/1/awbs?date=${reportDate}&limit=-1`,
          headers: { cookie: adminCookie },
        })
      ).statusCode,
    ).toBe(400);

    // Slot 1 AWBs filtered strictly to Slot 1 + reportDate: contains ISOAMZ001 (SCANNED) + ISOAMZ002 (PENDING), ZERO duplicate rows, ZERO Slot 2 AWBs
    const awbs1 = await app.inject({
      method: "GET",
      url: `/api/admin/reports/portals/1/awbs?date=${reportDate}&search=ISOAMZ`,
      headers: { cookie: adminCookie },
    });
    expect(awbs1.statusCode).toBe(200);
    const awbBody = awbs1.json();
    const slot1AwbsOnly = awbBody.items.filter(
      (item: { fileName: string }) => item.fileName === "slot1-isolated.csv",
    );
    expect(slot1AwbsOnly.map((i: { awb: string }) => i.awb)).toEqual([
      "ISOAMZ001",
      "ISOAMZ002",
    ]);
    expect(
      slot1AwbsOnly.map((i: { status: string }) => i.status),
    ).toEqual(["SCANNED", "PENDING"]);
    expect(
      awbBody.items.some((i: { awb: string }) => i.awb === "ISOFLP001"),
    ).toBe(false);

    // Slot 1 AWB status filter + pagination
    const pendingOnly = await app.inject({
      method: "GET",
      url: `/api/admin/reports/portals/1/awbs?date=${reportDate}&status=PENDING&search=ISOAMZ002&limit=1&offset=0`,
      headers: { cookie: adminCookie },
    });
    expect(pendingOnly.statusCode).toBe(200);
    expect(pendingOnly.json().items).toHaveLength(1);
    expect(pendingOnly.json().items[0].awb).toBe("ISOAMZ002");

    // Slot 2 AWBs preserve historical snapshot "Flipkart" while reporting currentName "Flipkart North"
    const awbs2 = await app.inject({
      method: "GET",
      url: `/api/admin/reports/portals/2/awbs?date=${reportDate}`,
      headers: { cookie: devCookie },
    });
    expect(awbs2.statusCode).toBe(200);
    expect(awbs2.json().portal.currentName).toBe("Flipkart North");
    expect(awbs2.json().items[0].portalNameSnapshot).toBe("Flipkart");
    expect(awbs2.json().items[0].awb).toBe("ISOFLP001");

    // Different operational date returns 0 isolated records
    const otherDateAwbs = await app.inject({
      method: "GET",
      url: "/api/admin/reports/portals/2/awbs?date=2025-01-01",
      headers: { cookie: adminCookie },
    });
    expect(otherDateAwbs.statusCode).toBe(200);
    expect(otherDateAwbs.json().totalCount).toBe(0);
    expect(otherDateAwbs.json().items).toEqual([]);

    // Slot 1 Scan Events include all 4 real events & support result/source/search filters + strict isolation from Slot 2
    const events1 = await app.inject({
      method: "GET",
      url: `/api/admin/reports/portals/1/events?date=${reportDate}&search=ISOAMZ001`,
      headers: { cookie: adminCookie },
    });
    expect(events1.statusCode).toBe(200);
    expect(events1.json().totalCount).toBe(2);
    expect(
      events1.json().events.map((e: { result: string }) => e.result).sort(),
    ).toEqual(["accepted", "duplicate"]);

    const eventsUnknown = await app.inject({
      method: "GET",
      url: `/api/admin/reports/portals/1/events?date=${reportDate}&result=unknown&source=camera`,
      headers: { cookie: adminCookie },
    });
    expect(eventsUnknown.statusCode).toBe(200);
    expect(
      eventsUnknown.json().events.some(
        (e: { awb: string; source: string }) =>
          e.awb === "UNKNOWN777" && e.source === "camera",
      ),
    ).toBe(true);
    expect(
      eventsUnknown.json().events.some(
        (e: { awb: string }) => e.awb === "ISOFLP001",
      ),
    ).toBe(false);

    // Upload a second session in Slot 1 on the SAME reportDate to verify sessionId scoping isolation
    const slot1CsvB = buildMultipartPayload({
      portalSlot: 1,
      filename: "slot1-second-session.csv",
      mimeType: "text/csv",
      content: "AWB Number\nISOAMZB01\n",
    });
    const up1B = await app.inject({
      method: "POST",
      url: "/api/manifest-uploads",
      headers: { ...slot1CsvB.headers, cookie: userCookie },
      payload: slot1CsvB.body,
    });
    expect(up1B.statusCode).toBe(201);
    const sess1BId = up1B.json().session.id as string;
    await app.inject({
      method: "POST",
      url: `/api/scan-sessions/${sess1BId}/scans`,
      headers: { cookie: userCookie },
      payload: {
        clientEventId: crypto.randomUUID(),
        awb: "ISOAMZB01",
        source: "hid",
        clientCapturedAt: new Date().toISOString(),
      },
    });

    const scopedAwbsA = await app.inject({
      method: "GET",
      url: `/api/admin/reports/portals/1/awbs?date=${reportDate}&sessionId=${sess1Id}`,
      headers: { cookie: adminCookie },
    });
    expect(scopedAwbsA.statusCode).toBe(200);
    expect(scopedAwbsA.json().totalCount).toBe(2);
    expect(scopedAwbsA.json().summary.totalAwbs).toBe(2);
    expect(
      scopedAwbsA.json().items.every((i: { sessionId: string }) => i.sessionId === sess1Id),
    ).toBe(true);
    expect(
      scopedAwbsA.json().items.some((i: { awb: string }) => i.awb === "ISOAMZB01"),
    ).toBe(false);

    const scopedEventsB = await app.inject({
      method: "GET",
      url: `/api/admin/reports/portals/1/events?date=${reportDate}&sessionId=${sess1BId}`,
      headers: { cookie: adminCookie },
    });
    expect(scopedEventsB.statusCode).toBe(200);
    expect(scopedEventsB.json().totalCount).toBe(1);
    expect(scopedEventsB.json().events[0].awb).toBe("ISOAMZB01");
    expect(scopedEventsB.json().events[0].scanSessionId).toBe(sess1BId);

    const badSessionQuery = await app.inject({
      method: "GET",
      url: `/api/admin/reports/portals/1/awbs?date=${reportDate}&sessionId=not-a-uuid`,
      headers: { cookie: adminCookie },
    });
    expect(badSessionQuery.statusCode).toBe(400);

    const userScopedAttempt = await app.inject({
      method: "GET",
      url: `/api/admin/reports/portals/1/awbs?date=${reportDate}&sessionId=${sess1Id}`,
      headers: { cookie: userCookie },
    });
    expect(userScopedAttempt.statusCode).toBe(403);
  });

  it("enforces production configuration guards and rate-limits reset-password attempts", async () => {
    expect(() =>
      validateProductionConfig(loadConfig({ NODE_ENV: "production" })),
    ).toThrow(/DATABASE_URL/i);

    expect(() =>
      validateProductionConfig(
        loadConfig({
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://arabian_runtime:pw@db.example.com:5432/app",
          STORAGE_DRIVER: "s3",
          S3_BUCKET: "private-bkt",
          S3_REGION: "auto",
          S3_ENDPOINT: "https://s3.example.com",
          S3_ACCESS_KEY_ID: "key",
          S3_SECRET_ACCESS_KEY: "secret",
        }),
      ),
    ).toThrow(/localhost\/loopback/i);

    expect(() =>
      validateProductionConfig(
        loadConfig({
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://arabian_runtime:pw@db.example.com:5432/app",
          APP_ORIGIN: "https://scanner.example.com",
          STORAGE_DRIVER: "local-private",
        }),
      ),
    ).toThrow(/STORAGE_DRIVER=s3/i);

    expect(() =>
      validateProductionConfig(
        loadConfig({
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://arabian_runtime:pw@db.example.com:5432/app",
          APP_ORIGIN: "https://scanner.example.com",
          STORAGE_DRIVER: "s3",
          S3_BUCKET: "private-bkt",
          S3_REGION: "auto",
          S3_ENDPOINT: "http://insecure-s3.example.com",
          S3_ACCESS_KEY_ID: "key",
          S3_SECRET_ACCESS_KEY: "secret",
        }),
      ),
    ).toThrow(/https:\/\//i);

    expect(() =>
      validateProductionConfig(
        loadConfig({
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://arabian_runtime:pw@db.example.com:5432/app",
          APP_ORIGIN: "https://scanner.example.com",
          STORAGE_DRIVER: "s3",
          S3_BUCKET: "private-bkt",
          S3_REGION: "auto",
          S3_ENDPOINT: "https://s3.example.com",
          S3_ACCESS_KEY_ID: "key",
          S3_SECRET_ACCESS_KEY: "secret",
        }),
      ),
    ).not.toThrow();

    // Unauthenticated reset-password rejects invalid token cleanly without CPU DoS and enforces rate limiting
    let got429 = false;
    for (let i = 0; i < 60; i++) {
      const res = await app.inject({
        method: "POST",
        url: "/api/auth/reset-password",
        payload: {
          token: "invalid-token-payload-12345",
          newPassword: "NewPassword123",
        },
      });
      if (res.statusCode === 429) {
        got429 = true;
        expect(res.headers["retry-after"]).toBeTruthy();
        break;
      }
      expect(res.statusCode).toBe(400);
    }
    expect(got429).toBe(true);
  });

  it("enforces single Task Complete form with server-derived user/portal/session identity, mandatory reason, remarks persistence, idempotency, and Admin reporting", async () => {
    const userCookie = await loginAs("USR001", "UserPass123");
    const adminCookie = await loginAs("ADM001", "AdminPass123");
    const devCookie = await loginAs("DEV001", "DevPass123");

    // Rename Slot 1 before creating session? Keep historical snapshot test clean:
    const upPayload = buildMultipartPayload({
      portalSlot: 1,
      filename: "workflow-check.csv",
      mimeType: "text/csv",
      content: "AWB Number\nWFLOW001\nWFLOW002\n",
    });
    const upRes = await app.inject({
      method: "POST",
      url: "/api/manifest-uploads",
      headers: { ...upPayload.headers, cookie: userCookie },
      payload: upPayload.body,
    });
    expect(upRes.statusCode).toBe(201);
    const sessionId = upRes.json().session.id as string;
    const reportDate = upRes.json().session.reportDate as string;

    // 1. Single-manifest server enforcement: cannot attach/replace manifest on an existing session
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/scan-sessions/${sessionId}/manifest`,
          headers: { cookie: userCookie },
        })
      ).statusCode,
    ).toBe(409);

    // 2. Legacy INCOMPLETE_PENDING submissions are rejected (400) and empty/oversized reason/remarks rejected
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/scan-sessions/${sessionId}/task-outcome`,
          headers: { cookie: userCookie },
          payload: { status: "INCOMPLETE_PENDING", reason: "Some reason" },
        })
      ).statusCode,
    ).toBe(400);

    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/scan-sessions/${sessionId}/complete`,
          headers: { cookie: userCookie },
          payload: { reason: "   ", remarks: "Valid remarks" },
        })
      ).statusCode,
    ).toBe(400);

    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/scan-sessions/${sessionId}/complete`,
          headers: { cookie: userCookie },
          payload: {
            reason: "Valid reason",
            remarks: "x".repeat(2005),
          },
        })
      ).statusCode,
    ).toBe(400);

    // Scan one AWB while active
    const scanRes = await app.inject({
      method: "POST",
      url: `/api/scan-sessions/${sessionId}/scans`,
      headers: { cookie: userCookie },
      payload: {
        clientEventId: crypto.randomUUID(),
        awb: "WFLOW001",
        source: "hid",
        clientCapturedAt: new Date().toISOString(),
      },
    });
    expect(scanRes.statusCode).toBe(200);
    expect(scanRes.json().result.result).toBe("accepted");

    // 3. Submit Task Complete form while attempting to spoof client identity/portal fields -> server ignores spoofed values
    const completionReqId = crypto.randomUUID();
    const completeRes = await app.inject({
      method: "POST",
      url: `/api/scan-sessions/${sessionId}/complete`,
      headers: { cookie: userCookie },
      payload: {
        reason: "Shift dispatch manifest closed",
        remarks: "Seal #884 verified cleanly at dock 2",
        clientRequestId: completionReqId,
        userId: "SPOOFED_USER",
        displayName: "Fake Admin Name",
        portalSlot: 5,
        portalName: "Spoofed Portal",
      },
    });
    expect(completeRes.statusCode).toBe(200);
    const body = completeRes.json();
    expect(body.status).toBe("COMPLETED");
    expect(body.idempotentReplay).toBe(false);
    expect(body.taskEvent.taskStatus).toBe("COMPLETED");
    expect(body.taskEvent.actorUserId).toBe("USR001");
    expect(body.taskEvent.actorDisplayName).toBe("Operator One");
    expect(body.taskEvent.portalSlot).toBe(1);
    expect(body.taskEvent.fileName).toBe("workflow-check.csv");
    expect(body.taskEvent.reason).toBe("Shift dispatch manifest closed");
    expect(body.taskEvent.remarks).toBe("Seal #884 verified cleanly at dock 2");
    expect(typeof body.taskEvent.recordedAt).toBe("string");

    // 4. Duplicate submission protection: same clientRequestId replays idempotently without duplicate row; new request fails 409
    const replayRes = await app.inject({
      method: "POST",
      url: `/api/scan-sessions/${sessionId}/complete`,
      headers: { cookie: userCookie },
      payload: {
        reason: "Shift dispatch manifest closed",
        remarks: "Seal #884 verified cleanly at dock 2",
        clientRequestId: completionReqId,
      },
    });
    expect(replayRes.statusCode).toBe(200);
    expect(replayRes.json().idempotentReplay).toBe(true);

    const secondCompleteRes = await app.inject({
      method: "POST",
      url: `/api/scan-sessions/${sessionId}/complete`,
      headers: { cookie: userCookie },
      payload: {
        reason: "Second attempt",
        remarks: "Should be blocked",
        clientRequestId: crypto.randomUUID(),
      },
    });
    expect(secondCompleteRes.statusCode).toBe(409);

    // Completed session cannot accept further scans
    const closedScanRes = await app.inject({
      method: "POST",
      url: `/api/scan-sessions/${sessionId}/scans`,
      headers: { cookie: userCookie },
      payload: {
        clientEventId: crypto.randomUUID(),
        awb: "WFLOW002",
        source: "hid",
        clientCapturedAt: new Date().toISOString(),
      },
    });
    expect(closedScanRes.statusCode).toBe(409);

    // Append-only trigger prevents UPDATE/DELETE on scan_session_task_events
    await expect(
      db.query("DELETE FROM scan_session_task_events WHERE scan_session_id = $1", [
        sessionId,
      ]),
    ).rejects.toThrow(/append-only/i);

    // Re-login preserves task completion reason + remarks on /api/scan-sessions/:id
    await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { cookie: userCookie },
    });
    const relogUserCookie = await loginAs("USR001", "UserPass123");
    const detailAfterRelogin = await app.inject({
      method: "GET",
      url: `/api/scan-sessions/${sessionId}`,
      headers: { cookie: relogUserCookie },
    });
    expect(detailAfterRelogin.statusCode).toBe(200);
    expect(detailAfterRelogin.json().session.latestTaskOutcome).toBe("COMPLETED");
    expect(detailAfterRelogin.json().session.latestTaskReason).toBe(
      "Shift dispatch manifest closed",
    );
    expect(detailAfterRelogin.json().session.latestTaskRemarks).toBe(
      "Seal #884 verified cleanly at dock 2",
    );
    expect(detailAfterRelogin.json().session.latestTaskByDisplayName).toBe(
      "Operator One",
    );

    // 5. RBAC: USER receives 403 on Admin Overview & Task History; ADMIN/DEVELOPER receive 200
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/admin/reports/overview",
          headers: { cookie: relogUserCookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/admin/reports/task-history",
          headers: { cookie: relogUserCookie },
        })
      ).statusCode,
    ).toBe(403);

    const fullOverviewRes = await app.inject({
      method: "GET",
      url: "/api/admin/reports/overview",
      headers: { cookie: adminCookie },
    });
    expect(fullOverviewRes.statusCode).toBe(200);
    expect(fullOverviewRes.json().mode).toBe("full");
    expect(fullOverviewRes.json().date).toBeNull();
    const completionEntry = fullOverviewRes
      .json()
      .taskHistory.find(
        (t: { scanSessionId: string }) => t.scanSessionId === sessionId,
      );
    expect(completionEntry).toBeTruthy();
    expect(completionEntry.actorUserId).toBe("USR001");
    expect(completionEntry.actorDisplayName).toBe("Operator One");
    expect(completionEntry.remarks).toBe("Seal #884 verified cleanly at dock 2");

    const datedOverviewRes = await app.inject({
      method: "GET",
      url: `/api/admin/reports/overview?date=${reportDate}`,
      headers: { cookie: adminCookie },
    });
    expect(datedOverviewRes.statusCode).toBe(200);
    expect(datedOverviewRes.json().mode).toBe("date");
    expect(datedOverviewRes.json().date).toBe(reportDate);

    // Task history rejects INCOMPLETE_PENDING query filter and serves COMPLETED records cleanly
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/admin/reports/task-history?date=${reportDate}&status=INCOMPLETE_PENDING`,
          headers: { cookie: devCookie },
        })
      ).statusCode,
    ).toBe(400);

    const taskHistoryRes = await app.inject({
      method: "GET",
      url: `/api/admin/reports/task-history?date=${reportDate}&status=COMPLETED`,
      headers: { cookie: devCookie },
    });
    expect(taskHistoryRes.statusCode).toBe(200);
    expect(
      taskHistoryRes
        .json()
        .items.some(
          (t: { reason: string; remarks: string; actorDisplayName: string }) =>
            t.reason === "Shift dispatch manifest closed" &&
            t.remarks === "Seal #884 verified cleanly at dock 2" &&
            t.actorDisplayName === "Operator One",
        ),
    ).toBe(true);
  });

  it("allocates unique daily Reference IDs atomically under concurrent/sequential multi-portal uploads, enforces upload idempotency, and links storage/exports/downloads", async () => {
    const userCookie = await loginAs("USR001", "UserPass123");
    const adminCookie = await loginAs("ADM001", "AdminPass123");
    const todayCompact = formatReportDate(new Date(), "Asia/Kolkata").replaceAll(
      "-",
      "",
    );

    // Activate Slot 3 as Myntra and Slot 4 as Flipkart cleanly
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: "/api/admin/portals/3",
          headers: { cookie: adminCookie },
          payload: { code: "MYNTRA", name: "Myntra", isActive: true },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: "/api/admin/portals/4",
          headers: { cookie: adminCookie },
          payload: { code: "MEESHO", name: "Meesho Store", isActive: true },
        })
      ).statusCode,
    ).toBe(200);

    // 1. Sequential uploads on Myntra increment daily counter from 001 -> 002
    const myn1Payload = buildMultipartPayload({
      portalSlot: 3,
      filename: "myntra-wave-1.csv",
      mimeType: "text/csv",
      content: "AWB\nMYNREF100001\nMYNREF100002\n",
    });
    const myn1Res = await app.inject({
      method: "POST",
      url: "/api/manifest-uploads",
      headers: { ...myn1Payload.headers, cookie: userCookie },
      payload: myn1Payload.body,
    });
    expect(myn1Res.statusCode).toBe(201);
    const myn1Body = myn1Res.json();
    expect(myn1Body.manifest.referenceId).toBe(`MYN${todayCompact}UNIQUE001`);
    expect(myn1Body.session.referenceId).toBe(`MYN${todayCompact}UNIQUE001`);
    expect(myn1Body.session.status).toBe("ACTIVE");

    const myn2Payload = buildMultipartPayload({
      portalSlot: 3,
      filename: "myntra-wave-2.csv",
      mimeType: "text/csv",
      content: "AWB\nMYNREF200001\n",
    });
    const myn2Res = await app.inject({
      method: "POST",
      url: "/api/manifest-uploads",
      headers: { ...myn2Payload.headers, cookie: userCookie },
      payload: myn2Payload.body,
    });
    expect(myn2Res.statusCode).toBe(201);
    expect(myn2Res.json().manifest.referenceId).toBe(`MYN${todayCompact}UNIQUE002`);

    // 2. Meesho maintains an independent daily sequence starting at 001
    const mso1Payload = buildMultipartPayload({
      portalSlot: 4,
      filename: "meesho-wave-1.csv",
      mimeType: "text/csv",
      content: "AWB\nMSOREF100001\n",
    });
    const mso1Res = await app.inject({
      method: "POST",
      url: "/api/manifest-uploads",
      headers: { ...mso1Payload.headers, cookie: userCookie },
      payload: mso1Payload.body,
    });
    expect(mso1Res.statusCode).toBe(201);
    expect(mso1Res.json().manifest.referenceId).toBe(`MSO${todayCompact}UNIQUE001`);

    // 3. Concurrent Amazon uploads produce strictly distinct consecutive Reference IDs
    const concurrentResponses = await Promise.all(
      [1, 2, 3, 4].map((idx) => {
        const req = buildMultipartPayload({
          portalSlot: 1,
          filename: `concurrent-${idx}.csv`,
          mimeType: "text/csv",
          content: `AWB\nAMZCONC${idx}001\n`,
        });
        return app.inject({
          method: "POST",
          url: "/api/manifest-uploads",
          headers: { ...req.headers, cookie: userCookie },
          payload: req.body,
        });
      }),
    );
    const seqNumbers: number[] = [];
    for (const res of concurrentResponses) {
      expect(res.statusCode).toBe(201);
      const refId = res.json().manifest.referenceId as string;
      expect(res.json().session.referenceId).toBe(refId);
      const match = new RegExp(`^AMZ${todayCompact}UNIQUE(\\d{3,})$`).exec(refId);
      expect(match).toBeTruthy();
      seqNumbers.push(Number(match?.[1]));
    }
    const sortedSeq = [...seqNumbers].sort((a, b) => a - b);
    expect(new Set(sortedSeq).size).toBe(4);
    expect(sortedSeq[3] - sortedSeq[0]).toBe(3);

    // 4. Separate date resets daily sequence cleanly back to 001
    const futureRef1 = await db.withTransaction((tx) =>
      allocateDailyReferenceId(tx, {
        portalSlot: 1,
        portalCode: "AMAZON",
        portalName: "Amazon",
        reportDate: "2099-01-15",
      }),
    );
    const futureRef2 = await db.withTransaction((tx) =>
      allocateDailyReferenceId(tx, {
        portalSlot: 1,
        portalCode: "AMAZON",
        portalName: "Amazon",
        reportDate: "2099-01-15",
      }),
    );
    expect(futureRef1.referenceId).toBe("AMZ20990115UNIQUE001");
    expect(futureRef2.referenceId).toBe("AMZ20990115UNIQUE002");

    // 5. Storage key, CSV export filename, DB records, and Admin download all use Reference ID
    const storedKeyCheck = await db.query<{
      reference_id: string;
      storage_object_key: string;
    }>(
      "SELECT reference_id, storage_object_key FROM manifest_uploads WHERE id = $1",
      [myn1Body.manifest.id],
    );
    expect(storedKeyCheck.rows[0]?.reference_id).toBe(`MYN${todayCompact}UNIQUE001`);
    expect(storedKeyCheck.rows[0]?.storage_object_key).toBe(
      `manifests/MYN${todayCompact}UNIQUE001`,
    );

    const sessionCheck = await db.query<{
      reference_id: string;
      status: string;
      started_at: string | Date | null;
    }>(
      "SELECT reference_id, status, started_at FROM scan_sessions WHERE id = $1",
      [myn1Body.session.id],
    );
    expect(sessionCheck.rows[0]?.reference_id).toBe(`MYN${todayCompact}UNIQUE001`);
    expect(sessionCheck.rows[0]?.status).toBe("ACTIVE");
    expect(sessionCheck.rows[0]?.started_at).toBeTruthy();

    const exportMissingRes = await app.inject({
      method: "POST",
      url: `/api/scan-sessions/${myn1Body.session.id}/exports`,
      headers: { cookie: userCookie },
      payload: { exportType: "MISSING_CSV" },
    });
    expect(exportMissingRes.statusCode).toBe(200);
    expect(exportMissingRes.json().fileName).toBe(
      `MYN${todayCompact}UNIQUE001-missing.csv`,
    );

    const adminDownloadRes = await app.inject({
      method: "GET",
      url: `/api/admin/manifests/${myn1Body.manifest.id}/download`,
      headers: { cookie: adminCookie },
    });
    expect(adminDownloadRes.statusCode).toBe(200);
    expect(String(adminDownloadRes.headers["content-disposition"])).toContain(
      `MYN${todayCompact}UNIQUE001.csv`,
    );

    // 6. Duplicate upload retry with same clientRequestId replays idempotently; mismatch returns 409
    const idemId = crypto.randomUUID();
    const idemPayload = buildMultipartPayload({
      portalSlot: 3,
      clientRequestId: idemId,
      filename: "myntra-idem.csv",
      mimeType: "text/csv",
      content: "AWB\nMYNIDEM001\n",
    });
    const firstUpload = await app.inject({
      method: "POST",
      url: "/api/manifest-uploads",
      headers: { ...idemPayload.headers, cookie: userCookie },
      payload: idemPayload.body,
    });
    expect(firstUpload.statusCode).toBe(201);
    expect(firstUpload.json().manifest.referenceId).toBe(`MYN${todayCompact}UNIQUE003`);

    const replayUpload = await app.inject({
      method: "POST",
      url: "/api/manifest-uploads",
      headers: { ...idemPayload.headers, cookie: userCookie },
      payload: idemPayload.body,
    });
    expect(replayUpload.statusCode).toBe(200);
    expect(replayUpload.json().idempotentReplay).toBe(true);
    expect(replayUpload.json().manifest.id).toBe(firstUpload.json().manifest.id);
    expect(replayUpload.json().session.id).toBe(firstUpload.json().session.id);
    expect(replayUpload.json().manifest.referenceId).toBe(
      `MYN${todayCompact}UNIQUE003`,
    );

    const conflictPayload = buildMultipartPayload({
      portalSlot: 3,
      clientRequestId: idemId,
      filename: "myntra-different.csv",
      mimeType: "text/csv",
      content: "AWB\nMYNCONFLICT999\n",
    });
    const conflictUpload = await app.inject({
      method: "POST",
      url: "/api/manifest-uploads",
      headers: { ...conflictPayload.headers, cookie: userCookie },
      payload: conflictPayload.body,
    });
    expect(conflictUpload.statusCode).toBe(409);
  });

  it("supports ExcelJS streaming writer/reader, formatting preservation, server XLSX manifest parsing, and upload ingestion", async () => {
    // 1. Streaming WorkbookWriter (exercises archiver@8) + styles
    const streamOut = new PassThrough();
    const chunks: Buffer[] = [];
    streamOut.on("data", (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });

    const writer = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: streamOut,
      useStyles: true,
      useSharedStrings: true,
    });
    const ws = writer.addWorksheet("Manifest");
    const hdr = ws.addRow(["Shipment Tracking ID", "Weight"]);
    hdr.font = { bold: true };
    hdr.commit();
    const r1 = ws.addRow(["STRMXLSX001", 1.25]);
    r1.getCell(2).numFmt = "0.00";
    r1.commit();
    const r2 = ws.addRow(["STRMXLSX002", 2.5]);
    r2.commit();
    await ws.commit();
    await writer.commit();

    const streamedBuffer = Buffer.concat(chunks);
    expect(streamedBuffer.byteLength).toBeGreaterThan(0);

    // 2. Streaming WorkbookReader (exercises unzipper@0.12)
    const reader = new ExcelJS.stream.xlsx.WorkbookReader(
      Readable.from(streamedBuffer),
      { worksheets: "emit", sharedStrings: "cache", styles: "cache" },
    );
    const readRows: unknown[][] = [];
    for await (const worksheet of reader) {
      for await (const row of worksheet) {
        readRows.push((row.values as unknown[]).slice(1));
      }
    }
    expect(readRows).toEqual([
      ["Shipment Tracking ID", "Weight"],
      ["STRMXLSX001", 1.25],
      ["STRMXLSX002", 2.5],
    ]);

    // 3. Verify server-side parseUploadedManifest + HTTP XLSX upload compatibility
    const parsed = await parseUploadedManifest({
      buffer: streamedBuffer,
      filename: "streamed-dispatch.xlsx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      maxUploadBytes: 5 * 1024 * 1024,
      maxRows: 1000,
      maxXlsxUncompressedBytes: 25 * 1024 * 1024,
    });
    expect(parsed.awbs).toEqual(["STRMXLSX001", "STRMXLSX002"]);
    expect(parsed.extension).toBe("xlsx");

    const userCookie = await loginAs("USR001", "UserPass123");
    const xlsxPayload = buildMultipartPayload({
      portalSlot: 1,
      filename: "streamed-dispatch.xlsx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      content: streamedBuffer,
    });
    const uploadRes = await app.inject({
      method: "POST",
      url: "/api/manifest-uploads",
      headers: { ...xlsxPayload.headers, cookie: userCookie },
      payload: xlsxPayload.body,
    });
    expect(uploadRes.statusCode).toBe(201);
    expect(uploadRes.json().session.awbs).toEqual(["STRMXLSX001", "STRMXLSX002"]);
  });
});
