// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/app/App";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Admin and Developer role-gated dashboards", () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, "", "/admin");
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders Admin daily portal folders, session drill-down, portal manager, and user manager without DEVELOPER option", async () => {
    const portalUpdates: unknown[] = [];
    const createdUsers: unknown[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url === "/api/auth/me") {
        return jsonResponse({
          user: {
            id: "aaaa1111-1111-4111-8111-111111111111",
            userId: "ADM001",
            displayName: "Station Admin",
            role: "ADMIN",
            mustChangePassword: false,
            sessionExpiresAt: "2026-12-04T00:00:00.000Z",
          },
          stationTimezone: "Asia/Kolkata",
        });
      }
      if (url === "/api/portals") {
        return jsonResponse({
          portals: [
            {
              slotNumber: 1,
              code: "AMAZON",
              name: "Amazon",
              isActive: true,
              updatedAt: "2026-12-03T08:00:00.000Z",
            },
            {
              slotNumber: 2,
              code: "PORTAL_2",
              name: "Portal 2",
              isActive: false,
              updatedAt: "2026-12-03T08:00:00.000Z",
            },
          ],
        });
      }
      if (url === "/api/scan-sessions") {
        return jsonResponse({ sessions: [] });
      }
      if (url.startsWith("/api/admin/reports/overview")) {
        return jsonResponse({
          mode: "full",
          date: null,
          stationTimezone: "Asia/Kolkata",
          summary: {
            totalSessions: 1,
            activeSessions: 0,
            completedSessions: 1,
            totalAwbs: 2,
            scannedCount: 1,
            pendingCount: 1,
            acceptedCount: 1,
            duplicateCount: 1,
            invalidCount: 0,
            unknownCount: 0,
          },
          portals: [
            {
              slotNumber: 1,
              code: "AMAZON",
              currentName: "Amazon",
              isActive: true,
              sessionCount: 1,
              totalAwbs: 2,
              scannedCount: 1,
              pendingCount: 1,
              sessions: [],
            },
          ],
          sessions: [
            {
              id: "55555555-5555-4555-8555-555555555555",
              manifestId: "66666666-6666-4666-8666-666666666666",
              portalSlot: 1,
              portalNameAtUpload: "Amazon",
              portalCodeAtUpload: "AMAZON",
              reportDate: "2026-12-03",
              fileName: "amz-dec03.csv",
              uploadedByUserId: "USR001",
              uploadedAt: "2026-12-03T09:00:00.000Z",
              createdByUserId: "USR001",
              scanningUserIds: ["USR001"],
              status: "COMPLETED",
              startedAt: "2026-12-03T09:02:00.000Z",
              completedAt: "2026-12-03T09:10:00.000Z",
              totalAwbs: 2,
              manifestDuplicatesIgnored: 0,
              manifestInvalidIgnored: 0,
              scannedCount: 1,
              pendingCount: 1,
              acceptedCount: 1,
              duplicateCount: 1,
              invalidCount: 0,
              unknownCount: 0,
              exportCount: 1,
            },
          ],
          taskHistory: [],
        });
      }
      if (url.startsWith("/api/admin/reports/daily")) {
        return jsonResponse({
          date: "2026-12-03",
          stationTimezone: "Asia/Kolkata",
          portals: [
            {
              slotNumber: 1,
              code: "AMAZON",
              currentName: "Amazon",
              isActive: true,
              sessionCount: 1,
              totalAwbs: 2,
              scannedCount: 1,
              pendingCount: 1,
              sessions: [
                {
                  id: "55555555-5555-4555-8555-555555555555",
                  manifestId: "66666666-6666-4666-8666-666666666666",
                  portalSlot: 1,
                  portalNameAtUpload: "Amazon",
                  portalCodeAtUpload: "AMAZON",
                  fileName: "amz-dec03.csv",
                  uploadedByUserId: "USR001",
                  uploadedAt: "2026-12-03T09:00:00.000Z",
                  createdByUserId: "USR001",
                  scanningUserIds: ["USR001"],
                  status: "COMPLETED",
                  startedAt: "2026-12-03T09:02:00.000Z",
                  completedAt: "2026-12-03T09:10:00.000Z",
                  totalAwbs: 2,
                  manifestDuplicatesIgnored: 0,
                  manifestInvalidIgnored: 0,
                  scannedCount: 1,
                  pendingCount: 1,
                  acceptedCount: 1,
                  duplicateCount: 1,
                  invalidCount: 0,
                  unknownCount: 0,
                  exportCount: 1,
                },
              ],
            },
          ],
        });
      }
      if (url.startsWith("/api/admin/reports/portals/1/awbs")) {
        return jsonResponse({
          portal: {
            slotNumber: 1,
            code: "AMAZON",
            currentName: "Amazon",
            isActive: true,
          },
          date: "2026-12-03",
          stationTimezone: "Asia/Kolkata",
          limit: 50,
          offset: 0,
          totalCount: 2,
          summary: {
            sessionCount: 1,
            totalAwbs: 2,
            scannedCount: 1,
            pendingCount: 1,
          },
          items: [
            {
              manifestId: "66666666-6666-4666-8666-666666666666",
              sessionId: "55555555-5555-4555-8555-555555555555",
              sessionStatus: "COMPLETED",
              portalNameSnapshot: "Amazon",
              portalCodeSnapshot: "AMAZON",
              fileName: "amz-dec03.csv",
              uploadedByUserId: "USR001",
              uploadedAt: "2026-12-03T09:00:00.000Z",
              lineOrder: 1,
              awb: "AWB1001",
              status: "SCANNED",
              firstScannedAt: "2026-12-03T09:03:00.000Z",
              firstScannedByUserId: "USR001",
            },
            {
              manifestId: "66666666-6666-4666-8666-666666666666",
              sessionId: "55555555-5555-4555-8555-555555555555",
              sessionStatus: "COMPLETED",
              portalNameSnapshot: "Amazon",
              portalCodeSnapshot: "AMAZON",
              fileName: "amz-dec03.csv",
              uploadedByUserId: "USR001",
              uploadedAt: "2026-12-03T09:00:00.000Z",
              lineOrder: 2,
              awb: "AWB1002",
              status: "PENDING",
              firstScannedAt: null,
              firstScannedByUserId: null,
            },
          ],
        });
      }
      if (url.startsWith("/api/admin/reports/portals/1/events")) {
        return jsonResponse({
          portal: {
            slotNumber: 1,
            code: "AMAZON",
            currentName: "Amazon",
            isActive: true,
          },
          date: "2026-12-03",
          stationTimezone: "Asia/Kolkata",
          limit: 50,
          offset: 0,
          totalCount: 0,
          counts: {
            totalEvents: 0,
            accepted: 0,
            duplicate: 0,
            invalid: 0,
            unknown: 0,
          },
          events: [],
        });
      }
      if (url.startsWith("/api/admin/reports/sessions/")) {
        return jsonResponse({
          session: {
            id: "55555555-5555-4555-8555-555555555555",
            manifestId: "66666666-6666-4666-8666-666666666666",
            portalSlot: 1,
            portalNameSnapshot: "Amazon",
            portalCodeSnapshot: "AMAZON",
            reportDate: "2026-12-03",
            createdByUserId: "USR001",
            status: "COMPLETED",
            startedAt: "2026-12-03T09:02:00.000Z",
            completedAt: "2026-12-03T09:10:00.000Z",
            manifest: {
              id: "66666666-6666-4666-8666-666666666666",
              fileName: "amz-dec03.csv",
              mimeType: "text/csv",
              fileSizeBytes: 120,
              sha256: "b".repeat(64),
              uploadedByUserId: "USR001",
              uploadedAt: "2026-12-03T09:00:00.000Z",
              totalAwbs: 2,
              duplicatesIgnored: 0,
              invalidIgnored: 0,
            },
            counts: {
              totalAwbs: 2,
              scannedCount: 1,
              pendingCount: 1,
              acceptedCount: 1,
              duplicateCount: 1,
              invalidCount: 0,
              unknownCount: 0,
            },
            items: [
              {
                lineOrder: 1,
                awb: "AWB1001",
                status: "SCANNED",
                firstScannedAt: "2026-12-03T09:03:00.000Z",
                firstScannedByUserId: "USR001",
              },
              {
                lineOrder: 2,
                awb: "AWB1002",
                status: "PENDING",
                firstScannedAt: null,
                firstScannedByUserId: null,
              },
            ],
            events: [],
            exports: [
              {
                id: "exp1",
                exportedByUserId: "USR001",
                exportType: "MISSING_CSV",
                fileName: "missing.csv",
                rowCount: 1,
                exportedAt: "2026-12-03T09:11:00.000Z",
              },
            ],
          },
        });
      }
      if (url === "/api/admin/portals/2" && method === "PATCH") {
        portalUpdates.push(JSON.parse(String(init?.body ?? "{}")));
        return jsonResponse({
          portal: {
            slotNumber: 2,
            code: "FLIPKART",
            name: "Flipkart",
            isActive: true,
            updatedAt: "2026-12-03T09:15:00.000Z",
          },
        });
      }
      if (url === "/api/admin/users" && method === "GET") {
        return jsonResponse({ users: [] });
      }
      if (url === "/api/admin/users" && method === "POST") {
        createdUsers.push(JSON.parse(String(init?.body ?? "{}")));
        return jsonResponse(
          {
            user: {
              id: "u2",
              userId: "OP777",
              displayName: "Operator 777",
              role: "USER",
              isActive: true,
              createdAt: "2026-12-03T09:20:00.000Z",
            },
          },
          201,
        );
      }
      return jsonResponse({ error: `Unhandled ${url}` }, 404);
    });

    render(<App />);

    await screen.findByRole("heading", { name: "Admin Operations Dashboard" });
    expect(screen.queryByText("Developer Diagnostics")).toBeNull();

    // Daily report portal folder & Inspect routes into Portal-wise Daily Operations (not legacy standalone Reports)
    await screen.findByText("amz-dec03.csv");
    fireEvent.click(screen.getByRole("button", { name: "Inspect" }));
    await screen.findByText("AWB1001");
    expect(screen.getByText("AWB1002")).toBeTruthy();
    expect(screen.getByText("Slot 1 · Daily Operations")).toBeTruthy();
    expect(screen.queryByLabelText("Portal Slot Filter")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Back to Overview/i }));
    await screen.findByText("Total Scan Sessions");

    // Portal slot management
    fireEvent.click(screen.getByRole("button", { name: /Portal Slots/i }));
    const slot2Name = await screen.findByLabelText("Slot 2 name");
    fireEvent.change(slot2Name, { target: { value: "Flipkart" } });
    const saveBtns = screen.getAllByRole("button", { name: "Save" });
    fireEvent.click(saveBtns[1]);
    await waitFor(() => {
      expect(portalUpdates.length).toBe(1);
    });

    // User creation shows USER and ADMIN only (no DEVELOPER option!)
    fireEvent.click(screen.getByRole("button", { name: /User Accounts/i }));
    const roleSelect = await screen.findByLabelText("Role");
    const options = Array.from(roleSelect.querySelectorAll("option")).map(
      (o) => o.value,
    );
    expect(options).toEqual(["USER", "ADMIN"]);

    fireEvent.change(screen.getByLabelText("User ID"), {
      target: { value: "OP777" },
    });
    fireEvent.change(screen.getByLabelText("Display Name"), {
      target: { value: "Operator 777" },
    });
    fireEvent.change(screen.getByLabelText("Initial Password"), {
      target: { value: "Pass1234" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create User" }));
    await waitFor(() => {
      expect(createdUsers.length).toBe(1);
    });
  });

  it("renders Developer diagnostics, security events, and timezone configuration exclusively for DEVELOPER", async () => {
    window.history.replaceState(null, "", "/developer");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse({
          user: {
            id: "dddd1111-1111-4111-8111-111111111111",
            userId: "DEV001",
            displayName: "Lead Developer",
            role: "DEVELOPER",
            mustChangePassword: false,
            sessionExpiresAt: "2026-12-04T00:00:00.000Z",
          },
          stationTimezone: "Asia/Kolkata",
        });
      }
      if (url === "/api/portals" || url === "/api/scan-sessions") {
        return jsonResponse({ portals: [], sessions: [] });
      }
      if (url === "/api/developer/diagnostics") {
        return jsonResponse({
          appVersion: "1.0.0",
          nodeVersion: "v26.12.1",
          nodeEnv: "production",
          uptimeSeconds: 42,
          database: { ok: true, latencyMs: 2 },
          storage: { driver: "local-private", ok: true, detail: "Writable" },
          migrations: [
            {
              version: "001_auth_and_portals.sql",
              appliedAt: "2026-12-03T08:00:00.000Z",
            },
          ],
          counts: {
            usersTotal: 3,
            usersActive: 3,
            activeAuthSessions: 1,
            manifestUploads: 1,
            scanSessionsTotal: 1,
            scanSessionsActive: 0,
            scanEventsTotal: 2,
            securityEventsTotal: 1,
          },
          recentErrors: [],
        });
      }
      if (url.startsWith("/api/developer/security-events")) {
        return jsonResponse({
          events: [
            {
              id: 1,
              eventType: "PRIVILEGE_ESCALATION_BLOCKED",
              severity: "HIGH",
              attemptedUserId: "ROGUEDEV",
              actorUserId: "ADM001",
              ipAddress: "10.0.0.5",
              userAgent: "Test",
              detail: { action: "CREATE_DEVELOPER" },
              createdAt: "2026-12-03T09:00:00.000Z",
            },
          ],
        });
      }
      return jsonResponse({ config: [] });
    });

    render(<App />);
    await screen.findByText("Developer System Console");
    await screen.findByText("ONLINE");
    expect(screen.getByText("001_auth_and_portals.sql")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Security Monitoring/i }));
    await screen.findByText("PRIVILEGE_ESCALATION_BLOCKED");
  });

  it("renders Admin Overview real metrics, Audit expandable rows, RBAC-safe notifications, and PlotReveal replay without extra API calls", async () => {
    window.history.replaceState(null, "", "/admin");

    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);

      if (url === "/api/auth/me") {
        return jsonResponse({
          user: {
            id: "aaaa1111-1111-4111-8111-111111111111",
            userId: "ADM001",
            displayName: "Station Admin",
            role: "ADMIN",
            mustChangePassword: false,
            sessionExpiresAt: "2026-12-04T00:00:00.000Z",
          },
          stationTimezone: "Asia/Kolkata",
        });
      }
      if (url === "/api/portals") {
        return jsonResponse({
          portals: [
            {
              slotNumber: 1,
              code: "AMAZON",
              name: "Amazon",
              isActive: true,
              updatedAt: "2026-12-03T08:00:00.000Z",
            },
          ],
        });
      }
      if (url === "/api/scan-sessions") {
        return jsonResponse({ sessions: [] });
      }
      if (url.startsWith("/api/admin/reports/overview")) {
        return jsonResponse({
          mode: "full",
          date: null,
          stationTimezone: "Asia/Kolkata",
          summary: {
            totalSessions: 2,
            activeSessions: 1,
            completedSessions: 1,
            totalAwbs: 10,
            scannedCount: 7,
            pendingCount: 3,
            acceptedCount: 7,
            duplicateCount: 2,
            invalidCount: 1,
            unknownCount: 0,
          },
          portals: [
            {
              slotNumber: 1,
              code: "AMAZON",
              currentName: "Amazon",
              isActive: true,
              sessionCount: 2,
              totalAwbs: 10,
              scannedCount: 7,
              pendingCount: 3,
              sessions: [
                {
                  id: "55555555-5555-4555-8555-555555555555",
                  manifestId: "66666666-6666-4666-8666-666666666666",
                  portalSlot: 1,
                  portalNameAtUpload: "Amazon",
                  portalCodeAtUpload: "AMAZON",
                  reportDate: "2026-12-03",
                  fileName: "amz-shift1.csv",
                  uploadedByUserId: "OP101",
                  uploadedAt: "2026-12-03T09:00:00.000Z",
                  createdByUserId: "OP101",
                  scanningUserIds: ["OP101"],
                  status: "ACTIVE",
                  startedAt: "2026-12-03T09:01:00.000Z",
                  completedAt: null,
                  totalAwbs: 10,
                  manifestDuplicatesIgnored: 0,
                  manifestInvalidIgnored: 0,
                  scannedCount: 7,
                  pendingCount: 3,
                  acceptedCount: 7,
                  duplicateCount: 2,
                  invalidCount: 1,
                  unknownCount: 0,
                  exportCount: 0,
                },
              ],
            },
          ],
          sessions: [
            {
              id: "55555555-5555-4555-8555-555555555555",
              manifestId: "66666666-6666-4666-8666-666666666666",
              portalSlot: 1,
              portalNameAtUpload: "Amazon",
              portalCodeAtUpload: "AMAZON",
              reportDate: "2026-12-03",
              fileName: "amz-shift1.csv",
              uploadedByUserId: "OP101",
              uploadedAt: "2026-12-03T09:00:00.000Z",
              createdByUserId: "OP101",
              scanningUserIds: ["OP101"],
              status: "ACTIVE",
              startedAt: "2026-12-03T09:01:00.000Z",
              completedAt: null,
              totalAwbs: 10,
              manifestDuplicatesIgnored: 0,
              manifestInvalidIgnored: 0,
              scannedCount: 7,
              pendingCount: 3,
              acceptedCount: 7,
              duplicateCount: 2,
              invalidCount: 1,
              unknownCount: 0,
              exportCount: 0,
            },
          ],
          taskHistory: [],
        });
      }
      if (url.startsWith("/api/admin/reports/daily")) {
        return jsonResponse({
          date: "2026-12-03",
          stationTimezone: "Asia/Kolkata",
          portals: [
            {
              slotNumber: 1,
              code: "AMAZON",
              currentName: "Amazon",
              isActive: true,
              sessionCount: 2,
              totalAwbs: 10,
              scannedCount: 7,
              pendingCount: 3,
              sessions: [
                {
                  id: "55555555-5555-4555-8555-555555555555",
                  manifestId: "66666666-6666-4666-8666-666666666666",
                  portalSlot: 1,
                  portalNameAtUpload: "Amazon",
                  portalCodeAtUpload: "AMAZON",
                  fileName: "amz-shift1.csv",
                  uploadedByUserId: "OP101",
                  uploadedAt: "2026-12-03T09:00:00.000Z",
                  createdByUserId: "OP101",
                  scanningUserIds: ["OP101"],
                  status: "ACTIVE",
                  startedAt: "2026-12-03T09:01:00.000Z",
                  completedAt: null,
                  totalAwbs: 10,
                  manifestDuplicatesIgnored: 0,
                  manifestInvalidIgnored: 0,
                  scannedCount: 7,
                  pendingCount: 3,
                  acceptedCount: 7,
                  duplicateCount: 2,
                  invalidCount: 1,
                  unknownCount: 0,
                  exportCount: 0,
                },
              ],
            },
          ],
        });
      }
      if (url === "/api/admin/users") {
        return jsonResponse({
          users: [
            {
              id: "u1",
              userId: "OP101",
              displayName: "Operator 101",
              role: "USER",
              isActive: true,
              createdAt: "2026-12-03T08:00:00.000Z",
            },
          ],
        });
      }
      if (url.startsWith("/api/admin/audit-logs")) {
        return jsonResponse({
          logs: [
            {
              id: 42,
              action: "PORTAL_UPDATED",
              actorUserId: "ADM001",
              targetUserId: null,
              oldValue: { slotNumber: 2, isActive: false },
              newValue: { slotNumber: 2, isActive: true, name: "Flipkart" },
              ipAddress: "127.0.0.1",
              createdAt: "2026-12-03T09:30:00.000Z",
            },
          ],
        });
      }
      return jsonResponse({ error: `Unhandled ${url}` }, 404);
    });

    render(<App />);

    await screen.findByText("Total Scan Sessions");
    await screen.findByText("amz-shift1.csv");
    expect(screen.getByText("Accepted AWBs")).toBeTruthy();
    expect(screen.getByText("Duplicate / Invalid / Unknown")).toBeTruthy();
    expect(screen.getByText("Portal Active Status")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Full Report/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Manage Slots" })).toBeTruthy();

    // Replay PlotReveal must NOT re-fetch APIs
    const callsBeforeReplay = requestedUrls.filter((u) =>
      u.startsWith("/api/admin/reports/overview"),
    ).length;
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));
    const callsAfterReplay = requestedUrls.filter((u) =>
      u.startsWith("/api/admin/reports/overview"),
    ).length;
    expect(callsAfterReplay).toBe(callsBeforeReplay);

    // Notification drawer displays only verified Admin data and never calls /api/developer/*
    fireEvent.click(screen.getByRole("button", { name: "Open notifications" }));
    await screen.findByText("Scan Exceptions in Slot 1 (Amazon)");
    expect(
      requestedUrls.some((u) => u.startsWith("/api/developer/")),
    ).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Close notifications" }));

    // Audit Logs displays real audit rows and expands JSON details cleanly
    fireEvent.click(screen.getByRole("button", { name: /Audit Logs/i }));
    const portalBadges = await screen.findAllByText("PORTAL_UPDATED");
    expect(portalBadges.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(
      screen.getByRole("button", { name: /Toggle details for audit event 42/i }),
    );
    await screen.findByText(/"Flipkart"/);
  });

  it("renders expandable 5-portal sidebar, subcategories, date selector, and Original AWB List / Scan Event tabs with strict isolation", async () => {
    window.history.replaceState(null, "", "/admin");

    const portalRequests: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/admin/reports/portals/")) {
        portalRequests.push(url);
      }

      if (url === "/api/auth/me") {
        return jsonResponse({
          user: {
            id: "aaaa1111-1111-4111-8111-111111111111",
            userId: "ADM001",
            displayName: "Station Admin",
            role: "ADMIN",
            mustChangePassword: false,
            sessionExpiresAt: "2026-12-04T00:00:00.000Z",
          },
          stationTimezone: "Asia/Kolkata",
        });
      }
      if (url === "/api/portals") {
        return jsonResponse({
          portals: [
            { slotNumber: 1, code: "AMAZON", name: "Amazon", isActive: true, updatedAt: "2026-12-03T08:00:00.000Z" },
            { slotNumber: 2, code: "FLIPKART", name: "Flipkart", isActive: true, updatedAt: "2026-12-03T08:00:00.000Z" },
            { slotNumber: 3, code: "PORTAL_3", name: "Portal 3", isActive: false, updatedAt: "2026-12-03T08:00:00.000Z" },
            { slotNumber: 4, code: "PORTAL_4", name: "Portal 4", isActive: false, updatedAt: "2026-12-03T08:00:00.000Z" },
            { slotNumber: 5, code: "PORTAL_5", name: "Portal 5", isActive: false, updatedAt: "2026-12-03T08:00:00.000Z" },
          ],
        });
      }
      if (url === "/api/scan-sessions") {
        return jsonResponse({ sessions: [] });
      }
      if (url === "/api/admin/users") {
        return jsonResponse({ users: [] });
      }
      if (url.startsWith("/api/admin/reports/overview")) {
        return jsonResponse({
          mode: "full",
          date: null,
          stationTimezone: "Asia/Kolkata",
          summary: {
            totalSessions: 0,
            activeSessions: 0,
            completedSessions: 0,
            totalAwbs: 0,
            scannedCount: 0,
            pendingCount: 0,
            acceptedCount: 0,
            duplicateCount: 0,
            invalidCount: 0,
            unknownCount: 0,
          },
          portals: [],
          sessions: [],
          taskHistory: [],
        });
      }
      if (url.startsWith("/api/admin/reports/daily")) {
        return jsonResponse({
          date: "2026-12-03",
          stationTimezone: "Asia/Kolkata",
          portals: [],
        });
      }
      if (url.startsWith("/api/admin/reports/portals/2/events")) {
        return jsonResponse({
          portal: { slotNumber: 2, code: "FLIPKART", currentName: "Flipkart", isActive: true },
          date: url.includes("2026-12-01") ? "2026-12-01" : "2026-12-03",
          stationTimezone: "Asia/Kolkata",
          limit: 50,
          offset: 0,
          totalCount: 1,
          counts: { totalEvents: 1, accepted: 0, duplicate: 1, invalid: 0, unknown: 0 },
          events: [
            {
              id: 101,
              clientEventId: "ev-flp-1",
              scanSessionId: "sess-flp-1",
              manifestId: "man-flp-1",
              portalSlot: 2,
              portalNameSnapshot: "Flipkart Legacy",
              portalCodeSnapshot: "FLIPKART",
              fileName: "flp-manifest.csv",
              userId: "OP202",
              awb: "FLP000999",
              result: "duplicate",
              reason: "Already scanned",
              source: "camera",
              clientCapturedAt: "2026-12-03T10:00:00.000Z",
              serverRecordedAt: "2026-12-03T10:00:01.000Z",
            },
          ],
        });
      }
      if (url.startsWith("/api/admin/reports/portals/2/awbs")) {
        if (url.includes("date=2026-12-01")) {
          return jsonResponse({
            portal: { slotNumber: 2, code: "FLIPKART", currentName: "Flipkart", isActive: true },
            date: "2026-12-01",
            stationTimezone: "Asia/Kolkata",
            limit: 50,
            offset: 0,
            totalCount: 0,
            summary: { sessionCount: 0, totalAwbs: 0, scannedCount: 0, pendingCount: 0 },
            items: [],
          });
        }
        return jsonResponse({
          portal: { slotNumber: 2, code: "FLIPKART", currentName: "Flipkart", isActive: true },
          date: "2026-12-03",
          stationTimezone: "Asia/Kolkata",
          limit: 50,
          offset: 0,
          totalCount: 1,
          summary: { sessionCount: 1, totalAwbs: 1, scannedCount: 0, pendingCount: 1 },
          items: [
            {
              manifestId: "man-flp-1",
              sessionId: "sess-flp-1",
              sessionStatus: "ACTIVE",
              portalNameSnapshot: "Flipkart Legacy",
              portalCodeSnapshot: "FLIPKART",
              fileName: "flp-manifest.csv",
              uploadedByUserId: "OP202",
              uploadedAt: "2026-12-03T09:50:00.000Z",
              lineOrder: 1,
              awb: "FLP000999",
              status: "PENDING",
              firstScannedAt: null,
              firstScannedByUserId: null,
            },
          ],
        });
      }
      return jsonResponse({ error: `Unhandled ${url}` }, 404);
    });

    render(<App />);

    // Verify all 5 live portals appear in sidebar Portals section
    await screen.findByRole("button", { name: /1\. Amazon/i });
    expect(screen.getByRole("button", { name: /2\. Flipkart/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /3\. Portal 3/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /4\. Portal 4/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /5\. Portal 5/i })).toBeTruthy();

    // Standalone Daily Reports nav button is mobile-only (hidden on desktop sidebar)
    const dailyReportsBtn = screen.getByRole("button", { name: /Daily Reports/i });
    expect(dailyReportsBtn.className).toContain("admin-rki-nav-btn-mobile-only");

    // Non-report sidebar navigation entries remain active
    expect(screen.getByRole("button", { name: /Overview/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /User Accounts/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Portal Slots/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Audit Logs/i })).toBeTruthy();

    // Expand Slot 2 (Flipkart) and verify Daily Operations, AWB Reports, and Scan History navigation
    fireEvent.click(screen.getByRole("button", { name: /2\. Flipkart/i }));
    fireEvent.click(screen.getByRole("button", { name: "Flipkart Daily Operations" }));
    await screen.findByRole("heading", { name: /Daily Operations Summary/i });
    expect(screen.getByText("Slot 2 · Daily Operations")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Flipkart (FLIPKART)" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Flipkart AWB Reports" }));
    await screen.findByText("FLP000999");

    fireEvent.click(screen.getByRole("button", { name: "Flipkart Scan History" }));
    await screen.findByText("FLP000999");
    expect(screen.getByRole("tab", { name: /Original AWB List/i })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Scan Event/i })).toBeTruthy();
    expect(screen.getByText("CAMERA")).toBeTruthy();

    // Switch to Original AWB List tab & verify historical snapshot + PENDING AWB row
    fireEvent.click(screen.getByRole("tab", { name: /Original AWB List/i }));
    await screen.findByText("Flipkart Legacy");
    expect(screen.getByText("flp-manifest.csv")).toBeTruthy();

    // Change date selector -> triggers date-scoped reload strictly for Slot 2 & new date
    const dateInput = screen.getByLabelText(/Operational Date/i);
    fireEvent.change(dateInput, { target: { value: "2026-12-01" } });
    await screen.findByText(/No original AWB records for Flipkart on 2026-12-01/i);
    expect(
      portalRequests.some((u) =>
        u.includes("/api/admin/reports/portals/2/awbs?date=2026-12-01"),
      ),
    ).toBe(true);
  });

  it("routes Inspect from Overview and Portal Daily Operations into session-scoped Portal-wise workspaces with snapshots, date preservation, and Back navigation", async () => {
    window.history.replaceState(null, "", "/admin");

    const portalRequests: string[] = [];
    const sess1Id = "11111111-1111-4111-8111-111111111111";
    const sess2Id = "22222222-2222-4222-8222-222222222222";
    const sess3Id = "33333333-3333-4333-8333-333333333333";

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/admin/reports/portals/")) {
        portalRequests.push(url);
      }

      if (url === "/api/auth/me") {
        return jsonResponse({
          user: {
            id: "aaaa1111-1111-4111-8111-111111111111",
            userId: "ADM001",
            displayName: "Station Admin",
            role: "ADMIN",
            mustChangePassword: false,
            sessionExpiresAt: "2026-12-04T00:00:00.000Z",
          },
          stationTimezone: "Asia/Kolkata",
        });
      }
      if (url === "/api/portals") {
        return jsonResponse({
          portals: [
            { slotNumber: 1, code: "AMAZON", name: "Amazon", isActive: true, updatedAt: "2026-12-03T08:00:00.000Z" },
            { slotNumber: 2, code: "FLIPKART", name: "Flipkart Current", isActive: true, updatedAt: "2026-12-03T08:00:00.000Z" },
            { slotNumber: 3, code: "PORTAL_3", name: "Portal 3", isActive: false, updatedAt: "2026-12-03T08:00:00.000Z" },
            { slotNumber: 4, code: "PORTAL_4", name: "Portal 4", isActive: false, updatedAt: "2026-12-03T08:00:00.000Z" },
            { slotNumber: 5, code: "PORTAL_5", name: "Portal 5", isActive: false, updatedAt: "2026-12-03T08:00:00.000Z" },
          ],
        });
      }
      if (url === "/api/scan-sessions" || url === "/api/admin/users") {
        return jsonResponse({ sessions: [], users: [] });
      }
      if (url.startsWith("/api/admin/reports/overview")) {
        return jsonResponse({
          mode: "full",
          date: null,
          stationTimezone: "Asia/Kolkata",
          summary: {
            totalSessions: 2,
            activeSessions: 0,
            completedSessions: 2,
            totalAwbs: 2,
            scannedCount: 2,
            pendingCount: 0,
            acceptedCount: 2,
            duplicateCount: 0,
            invalidCount: 0,
            unknownCount: 0,
          },
          portals: [
            {
              slotNumber: 1,
              code: "AMAZON",
              currentName: "Amazon",
              isActive: true,
              sessionCount: 1,
              totalAwbs: 1,
              scannedCount: 1,
              pendingCount: 0,
              sessions: [],
            },
            {
              slotNumber: 2,
              code: "FLIPKART",
              currentName: "Flipkart Current",
              isActive: true,
              sessionCount: 1,
              totalAwbs: 1,
              scannedCount: 1,
              pendingCount: 0,
              sessions: [],
            },
          ],
          sessions: [
            {
              id: sess1Id,
              manifestId: "m1",
              portalSlot: 1,
              portalNameAtUpload: "Amazon",
              portalCodeAtUpload: "AMAZON",
              reportDate: "2026-12-03",
              fileName: "amz-s1.csv",
              uploadedByUserId: "OP1",
              uploadedAt: "2026-12-03T09:00:00.000Z",
              createdByUserId: "OP1",
              scanningUserIds: ["OP1"],
              status: "COMPLETED",
              startedAt: "2026-12-03T09:01:00.000Z",
              completedAt: "2026-12-03T09:05:00.000Z",
              totalAwbs: 1,
              manifestDuplicatesIgnored: 0,
              manifestInvalidIgnored: 0,
              scannedCount: 1,
              pendingCount: 0,
              acceptedCount: 1,
              duplicateCount: 0,
              invalidCount: 0,
              unknownCount: 0,
              exportCount: 0,
            },
            {
              id: sess2Id,
              manifestId: "m2",
              portalSlot: 2,
              portalNameAtUpload: "Flipkart Legacy",
              portalCodeAtUpload: "FLIPKART",
              reportDate: "2026-11-28",
              fileName: "flp-hist-s2.csv",
              uploadedByUserId: "OP2",
              uploadedAt: "2026-11-28T09:00:00.000Z",
              createdByUserId: "OP2",
              scanningUserIds: ["OP2"],
              status: "COMPLETED",
              startedAt: "2026-11-28T09:01:00.000Z",
              completedAt: "2026-11-28T09:05:00.000Z",
              totalAwbs: 1,
              manifestDuplicatesIgnored: 0,
              manifestInvalidIgnored: 0,
              scannedCount: 1,
              pendingCount: 0,
              acceptedCount: 1,
              duplicateCount: 0,
              invalidCount: 0,
              unknownCount: 0,
              exportCount: 0,
            },
          ],
          taskHistory: [],
        });
      }
      if (url.startsWith("/api/admin/reports/daily")) {
        const isHistDate = url.includes("date=2026-11-28");
        if (isHistDate) {
          return jsonResponse({
            date: "2026-11-28",
            stationTimezone: "Asia/Kolkata",
            portals: [
              {
                slotNumber: 2,
                code: "FLIPKART",
                currentName: "Flipkart Current",
                isActive: true,
                sessionCount: 2,
                totalAwbs: 2,
                scannedCount: 1,
                pendingCount: 1,
                sessions: [
                  {
                    id: sess2Id,
                    manifestId: "m2",
                    portalSlot: 2,
                    portalNameAtUpload: "Flipkart Legacy",
                    portalCodeAtUpload: "FLIPKART",
                    fileName: "flp-hist-s2.csv",
                    uploadedByUserId: "OP2",
                    uploadedAt: "2026-11-28T09:00:00.000Z",
                    createdByUserId: "OP2",
                    scanningUserIds: ["OP2"],
                    status: "COMPLETED",
                    startedAt: "2026-11-28T09:01:00.000Z",
                    completedAt: "2026-11-28T09:05:00.000Z",
                    totalAwbs: 1,
                    manifestDuplicatesIgnored: 0,
                    manifestInvalidIgnored: 0,
                    scannedCount: 1,
                    pendingCount: 0,
                    acceptedCount: 1,
                    duplicateCount: 0,
                    invalidCount: 0,
                    unknownCount: 0,
                    exportCount: 0,
                  },
                  {
                    id: sess3Id,
                    manifestId: "m3",
                    portalSlot: 2,
                    portalNameAtUpload: "Flipkart Current",
                    portalCodeAtUpload: "FLIPKART",
                    fileName: "flp-other-s3.csv",
                    uploadedByUserId: "OP3",
                    uploadedAt: "2026-11-28T10:00:00.000Z",
                    createdByUserId: "OP3",
                    scanningUserIds: [],
                    status: "ACTIVE",
                    startedAt: null,
                    completedAt: null,
                    totalAwbs: 1,
                    manifestDuplicatesIgnored: 0,
                    manifestInvalidIgnored: 0,
                    scannedCount: 0,
                    pendingCount: 1,
                    acceptedCount: 0,
                    duplicateCount: 0,
                    invalidCount: 0,
                    unknownCount: 0,
                    exportCount: 0,
                  },
                ],
              },
            ],
          });
        }
        return jsonResponse({
          date: "2026-12-03",
          stationTimezone: "Asia/Kolkata",
          portals: [
            {
              slotNumber: 1,
              code: "AMAZON",
              currentName: "Amazon",
              isActive: true,
              sessionCount: 1,
              totalAwbs: 1,
              scannedCount: 1,
              pendingCount: 0,
              sessions: [
                {
                  id: sess1Id,
                  manifestId: "m1",
                  portalSlot: 1,
                  portalNameAtUpload: "Amazon",
                  portalCodeAtUpload: "AMAZON",
                  fileName: "amz-s1.csv",
                  uploadedByUserId: "OP1",
                  uploadedAt: "2026-12-03T09:00:00.000Z",
                  createdByUserId: "OP1",
                  scanningUserIds: ["OP1"],
                  status: "COMPLETED",
                  startedAt: "2026-12-03T09:01:00.000Z",
                  completedAt: "2026-12-03T09:05:00.000Z",
                  totalAwbs: 1,
                  manifestDuplicatesIgnored: 0,
                  manifestInvalidIgnored: 0,
                  scannedCount: 1,
                  pendingCount: 0,
                  acceptedCount: 1,
                  duplicateCount: 0,
                  invalidCount: 0,
                  unknownCount: 0,
                  exportCount: 0,
                },
              ],
            },
            {
              slotNumber: 2,
              code: "FLIPKART",
              currentName: "Flipkart Current",
              isActive: true,
              sessionCount: 1,
              totalAwbs: 1,
              scannedCount: 1,
              pendingCount: 0,
              sessions: [
                {
                  id: sess2Id,
                  manifestId: "m2",
                  portalSlot: 2,
                  portalNameAtUpload: "Flipkart Legacy",
                  portalCodeAtUpload: "FLIPKART",
                  fileName: "flp-hist-s2.csv",
                  uploadedByUserId: "OP2",
                  uploadedAt: "2026-11-28T09:00:00.000Z",
                  createdByUserId: "OP2",
                  scanningUserIds: ["OP2"],
                  status: "COMPLETED",
                  startedAt: "2026-11-28T09:01:00.000Z",
                  completedAt: "2026-11-28T09:05:00.000Z",
                  totalAwbs: 1,
                  manifestDuplicatesIgnored: 0,
                  manifestInvalidIgnored: 0,
                  scannedCount: 1,
                  pendingCount: 0,
                  acceptedCount: 1,
                  duplicateCount: 0,
                  invalidCount: 0,
                  unknownCount: 0,
                  exportCount: 0,
                },
              ],
            },
          ],
        });
      }
      if (url.startsWith(`/api/admin/reports/sessions/${sess1Id}`)) {
        return jsonResponse({
          session: {
            id: sess1Id,
            manifestId: "m1",
            portalSlot: 1,
            portalNameSnapshot: "Amazon",
            portalCodeSnapshot: "AMAZON",
            reportDate: "2026-12-03",
            createdByUserId: "OP1",
            status: "COMPLETED",
            startedAt: "2026-12-03T09:01:00.000Z",
            completedAt: "2026-12-03T09:05:00.000Z",
            manifest: {
              id: "m1",
              fileName: "amz-s1.csv",
              mimeType: "text/csv",
              fileSizeBytes: 50,
              sha256: "a".repeat(64),
              uploadedByUserId: "OP1",
              uploadedAt: "2026-12-03T09:00:00.000Z",
              totalAwbs: 1,
              duplicatesIgnored: 0,
              invalidIgnored: 0,
            },
            counts: {
              totalAwbs: 1,
              scannedCount: 1,
              pendingCount: 0,
              acceptedCount: 1,
              duplicateCount: 0,
              invalidCount: 0,
              unknownCount: 0,
            },
            items: [],
            events: [],
            exports: [],
          },
        });
      }
      if (url.startsWith(`/api/admin/reports/sessions/${sess2Id}`)) {
        return jsonResponse({
          session: {
            id: sess2Id,
            manifestId: "m2",
            portalSlot: 2,
            portalNameSnapshot: "Flipkart Legacy",
            portalCodeSnapshot: "FLIPKART",
            reportDate: "2026-11-28",
            createdByUserId: "OP2",
            status: "COMPLETED",
            startedAt: "2026-11-28T09:01:00.000Z",
            completedAt: "2026-11-28T09:05:00.000Z",
            manifest: {
              id: "m2",
              fileName: "flp-hist-s2.csv",
              mimeType: "text/csv",
              fileSizeBytes: 60,
              sha256: "b".repeat(64),
              uploadedByUserId: "OP2",
              uploadedAt: "2026-11-28T09:00:00.000Z",
              totalAwbs: 1,
              duplicatesIgnored: 0,
              invalidIgnored: 0,
            },
            counts: {
              totalAwbs: 1,
              scannedCount: 1,
              pendingCount: 0,
              acceptedCount: 1,
              duplicateCount: 0,
              invalidCount: 0,
              unknownCount: 0,
            },
            items: [],
            events: [],
            exports: [],
          },
        });
      }
      if (url.startsWith("/api/admin/reports/portals/1/awbs")) {
        return jsonResponse({
          portal: { slotNumber: 1, code: "AMAZON", currentName: "Amazon", isActive: true },
          date: "2026-12-03",
          stationTimezone: "Asia/Kolkata",
          limit: 50,
          offset: 0,
          totalCount: 1,
          summary: { sessionCount: 1, totalAwbs: 1, scannedCount: 1, pendingCount: 0 },
          items: [
            {
              manifestId: "m1",
              sessionId: sess1Id,
              sessionStatus: "COMPLETED",
              portalNameSnapshot: "Amazon",
              portalCodeSnapshot: "AMAZON",
              fileName: "amz-s1.csv",
              uploadedByUserId: "OP1",
              uploadedAt: "2026-12-03T09:00:00.000Z",
              lineOrder: 1,
              awb: "AMZ_S1_AWB",
              status: "SCANNED",
              firstScannedAt: "2026-12-03T09:02:00.000Z",
              firstScannedByUserId: "OP1",
            },
          ],
        });
      }
      if (url.startsWith("/api/admin/reports/portals/1/events")) {
        return jsonResponse({
          portal: { slotNumber: 1, code: "AMAZON", currentName: "Amazon", isActive: true },
          date: "2026-12-03",
          stationTimezone: "Asia/Kolkata",
          limit: 50,
          offset: 0,
          totalCount: 1,
          counts: { totalEvents: 1, accepted: 1, duplicate: 0, invalid: 0, unknown: 0 },
          events: [
            {
              id: 1,
              clientEventId: "ev-amz-1",
              scanSessionId: sess1Id,
              manifestId: "m1",
              portalSlot: 1,
              portalNameSnapshot: "Amazon",
              portalCodeSnapshot: "AMAZON",
              fileName: "amz-s1.csv",
              userId: "OP1",
              awb: "AMZ_S1_EV",
              result: "accepted",
              reason: "ACCEPTED",
              source: "hid",
              clientCapturedAt: "2026-12-03T09:02:00.000Z",
              serverRecordedAt: "2026-12-03T09:02:01.000Z",
            },
          ],
        });
      }
      if (url.startsWith("/api/admin/reports/portals/2/awbs")) {
        const scopedS2 = url.includes(`sessionId=${sess2Id}`);
        return jsonResponse({
          portal: { slotNumber: 2, code: "FLIPKART", currentName: "Flipkart Current", isActive: true },
          date: "2026-11-28",
          stationTimezone: "Asia/Kolkata",
          limit: 50,
          offset: 0,
          totalCount: scopedS2 ? 1 : 2,
          summary: scopedS2
            ? { sessionCount: 1, totalAwbs: 1, scannedCount: 1, pendingCount: 0 }
            : { sessionCount: 2, totalAwbs: 2, scannedCount: 1, pendingCount: 1 },
          items: scopedS2
            ? [
                {
                  manifestId: "m2",
                  sessionId: sess2Id,
                  sessionStatus: "COMPLETED",
                  portalNameSnapshot: "Flipkart Legacy",
                  portalCodeSnapshot: "FLIPKART",
                  fileName: "flp-hist-s2.csv",
                  uploadedByUserId: "OP2",
                  uploadedAt: "2026-11-28T09:00:00.000Z",
                  lineOrder: 1,
                  awb: "FLP_S2_ONLY",
                  status: "SCANNED",
                  firstScannedAt: "2026-11-28T09:02:00.000Z",
                  firstScannedByUserId: "OP2",
                },
              ]
            : [
                {
                  manifestId: "m2",
                  sessionId: sess2Id,
                  sessionStatus: "COMPLETED",
                  portalNameSnapshot: "Flipkart Legacy",
                  portalCodeSnapshot: "FLIPKART",
                  fileName: "flp-hist-s2.csv",
                  uploadedByUserId: "OP2",
                  uploadedAt: "2026-11-28T09:00:00.000Z",
                  lineOrder: 1,
                  awb: "FLP_S2_ONLY",
                  status: "SCANNED",
                  firstScannedAt: "2026-11-28T09:02:00.000Z",
                  firstScannedByUserId: "OP2",
                },
                {
                  manifestId: "m3",
                  sessionId: sess3Id,
                  sessionStatus: "ACTIVE",
                  portalNameSnapshot: "Flipkart Current",
                  portalCodeSnapshot: "FLIPKART",
                  fileName: "flp-other-s3.csv",
                  uploadedByUserId: "OP3",
                  uploadedAt: "2026-11-28T10:00:00.000Z",
                  lineOrder: 1,
                  awb: "FLP_S3_OTHER",
                  status: "PENDING",
                  firstScannedAt: null,
                  firstScannedByUserId: null,
                },
              ],
        });
      }
      if (url.startsWith("/api/admin/reports/portals/2/events")) {
        return jsonResponse({
          portal: { slotNumber: 2, code: "FLIPKART", currentName: "Flipkart Current", isActive: true },
          date: "2026-11-28",
          stationTimezone: "Asia/Kolkata",
          limit: 50,
          offset: 0,
          totalCount: 1,
          counts: { totalEvents: 1, accepted: 1, duplicate: 0, invalid: 0, unknown: 0 },
          events: [
            {
              id: 2,
              clientEventId: "ev-flp-s2",
              scanSessionId: sess2Id,
              manifestId: "m2",
              portalSlot: 2,
              portalNameSnapshot: "Flipkart Legacy",
              portalCodeSnapshot: "FLIPKART",
              fileName: "flp-hist-s2.csv",
              userId: "OP2",
              awb: "FLP_S2_EV",
              result: "accepted",
              reason: "ACCEPTED",
              source: "camera",
              clientCapturedAt: "2026-11-28T09:02:00.000Z",
              serverRecordedAt: "2026-11-28T09:02:01.000Z",
            },
          ],
        });
      }
      return jsonResponse({ error: `Unhandled ${url}` }, 404);
    });

    render(<App />);

    // 1. From Overview, click Inspect on Portal 1 session -> opens Slot 1 Daily Operations (not legacy Reports)
    await screen.findByText("amz-s1.csv");
    const overviewInspectButtons = screen.getAllByRole("button", { name: "Inspect" });
    fireEvent.click(overviewInspectButtons[0]);

    await screen.findByText("AMZ_S1_AWB");
    expect(screen.getByText("Slot 1 · Daily Operations")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Amazon (AMAZON)" })).toBeTruthy();
    expect(screen.queryByLabelText("Portal Slot Filter")).toBeNull();
    expect(
      portalRequests.some((u) =>
        u.includes(`/api/admin/reports/portals/1/awbs?date=2026-12-03&sessionId=${sess1Id}`),
      ),
    ).toBe(true);

    // Check Scan Event tab for Portal 1 session
    fireEvent.click(screen.getByRole("tab", { name: /Scan Event/i }));
    await screen.findByText("AMZ_S1_EV");
    expect(
      portalRequests.some((u) =>
        u.includes(`/api/admin/reports/portals/1/events?date=2026-12-03&sessionId=${sess1Id}`),
      ),
    ).toBe(true);

    // Back returns to Overview
    fireEvent.click(screen.getByRole("button", { name: /Back to Overview/i }));
    await screen.findByText("Total Scan Sessions");

    // 2. From Overview, inspect Portal 2 historical session -> switches to Portal 2, date 2026-11-28, snapshot Flipkart Legacy
    const updatedInspectButtons = await screen.findAllByRole("button", { name: "Inspect" });
    fireEvent.click(updatedInspectButtons[1]);

    await screen.findByText("FLP_S2_ONLY");
    expect(screen.getByText("Slot 2 · Daily Operations")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Flipkart Current (FLIPKART)" })).toBeTruthy();
    expect(screen.getByText(/Snapshot: Flipkart Legacy \(FLIPKART\)/i)).toBeTruthy();
    expect((screen.getByLabelText(/Operational Date/i) as HTMLInputElement).value).toBe("2026-11-28");
    expect(screen.queryByText("FLP_S3_OTHER")).toBeNull();
    expect(
      portalRequests.some((u) =>
        u.includes(`/api/admin/reports/portals/2/awbs?date=2026-11-28&sessionId=${sess2Id}`),
      ),
    ).toBe(true);

    // Scan Event scoped to session 2
    fireEvent.click(screen.getByRole("tab", { name: /Scan Event/i }));
    await screen.findByText("FLP_S2_EV");
    expect(
      portalRequests.some((u) =>
        u.includes(`/api/admin/reports/portals/2/events?date=2026-11-28&sessionId=${sess2Id}`),
      ),
    ).toBe(true);

    // 3. Re-inspect from within Portal 2 Daily Operations table -> Back returns to unscoped Portal 2 Daily Operations
    const portalDailyInspectBtns = screen.getAllByRole("button", { name: "Inspect" });
    fireEvent.click(portalDailyInspectBtns[0]);
    const backToDailyBtn = await screen.findByRole("button", {
      name: /Back to Daily Operations/i,
    });
    fireEvent.click(backToDailyBtn);
    await screen.findByText("FLP_S3_OTHER");
  });

  it("defaults Admin Overview to full historical totals, filters by selected date, displays Task Completion History, and restores via Back to Full Overview", async () => {
    window.history.replaceState(null, "", "/admin");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url === "/api/auth/me") {
        return jsonResponse({
          user: {
            id: "aaaa1111-1111-4111-8111-111111111111",
            userId: "ADM001",
            displayName: "Station Admin",
            role: "ADMIN",
            mustChangePassword: false,
            sessionExpiresAt: "2026-12-04T00:00:00.000Z",
          },
          stationTimezone: "Asia/Kolkata",
        });
      }
      if (url === "/api/portals") {
        return jsonResponse({
          portals: [
            { slotNumber: 1, code: "AMAZON", name: "Amazon", isActive: true, updatedAt: "2026-12-03T08:00:00.000Z" },
            { slotNumber: 2, code: "FLIPKART", name: "Flipkart Current", isActive: true, updatedAt: "2026-12-03T08:00:00.000Z" },
          ],
        });
      }
      if (url === "/api/scan-sessions" || url === "/api/admin/users") {
        return jsonResponse({ sessions: [], users: [] });
      }
      if (url.startsWith("/api/admin/reports/overview")) {
        if (url.includes("date=2026-11-28")) {
          return jsonResponse({
            mode: "date",
            date: "2026-11-28",
            stationTimezone: "Asia/Kolkata",
            summary: {
              totalSessions: 1,
              activeSessions: 1,
              completedSessions: 0,
              totalAwbs: 4,
              scannedCount: 2,
              pendingCount: 2,
              acceptedCount: 2,
              duplicateCount: 0,
              invalidCount: 0,
              unknownCount: 0,
            },
            portals: [
              { slotNumber: 1, code: "AMAZON", currentName: "Amazon", isActive: true, sessionCount: 0, totalAwbs: 0, scannedCount: 0, pendingCount: 0, sessions: [] },
              { slotNumber: 2, code: "FLIPKART", currentName: "Flipkart Current", isActive: true, sessionCount: 1, totalAwbs: 4, scannedCount: 2, pendingCount: 2, sessions: [] },
            ],
            sessions: [
              {
                id: "22222222-2222-4222-8222-222222222222",
                manifestId: "m-nov28",
                portalSlot: 2,
                portalNameAtUpload: "Flipkart Legacy",
                portalCodeAtUpload: "FLIPKART",
                reportDate: "2026-11-28",
                fileName: "flp-nov28.csv",
                uploadedByUserId: "OP2",
                uploadedAt: "2026-11-28T09:00:00.000Z",
                createdByUserId: "OP2",
                scanningUserIds: ["OP2"],
                status: "COMPLETED",
                startedAt: "2026-11-28T09:01:00.000Z",
                completedAt: "2026-11-28T11:30:00.000Z",
                totalAwbs: 4,
                manifestDuplicatesIgnored: 0,
                manifestInvalidIgnored: 0,
                scannedCount: 4,
                pendingCount: 0,
                acceptedCount: 4,
                duplicateCount: 0,
                invalidCount: 0,
                unknownCount: 0,
                exportCount: 0,
                latestTaskOutcome: "COMPLETED",
                latestTaskReason: "Nov 28 shift dispatch completed",
                latestTaskRemarks: "All dock B manifest bags reconciled",
              },
            ],
            taskHistory: [
              {
                id: "evt-nov28",
                scanSessionId: "22222222-2222-4222-8222-222222222222",
                portalSlot: 2,
                portalNameSnapshot: "Flipkart Legacy",
                portalCodeSnapshot: "FLIPKART",
                currentPortalName: "Flipkart Current",
                taskStatus: "COMPLETED",
                reason: "Nov 28 shift dispatch completed",
                remarks: "All dock B manifest bags reconciled",
                actorUserId: "OP2",
                actorDisplayName: "Operator Two",
                recordedAt: "2026-11-28T11:30:00.000Z",
                reportDate: "2026-11-28",
                fileName: "flp-nov28.csv",
                sessionStatus: "COMPLETED",
                totalAwbs: 4,
                scannedCount: 4,
              },
            ],
          });
        }

        return jsonResponse({
          mode: "full",
          date: null,
          stationTimezone: "Asia/Kolkata",
          summary: {
            totalSessions: 2,
            activeSessions: 0,
            completedSessions: 2,
            totalAwbs: 10,
            scannedCount: 10,
            pendingCount: 0,
            acceptedCount: 10,
            duplicateCount: 0,
            invalidCount: 0,
            unknownCount: 0,
          },
          portals: [
            { slotNumber: 1, code: "AMAZON", currentName: "Amazon", isActive: true, sessionCount: 1, totalAwbs: 6, scannedCount: 6, pendingCount: 0, sessions: [] },
            { slotNumber: 2, code: "FLIPKART", currentName: "Flipkart Current", isActive: true, sessionCount: 1, totalAwbs: 4, scannedCount: 4, pendingCount: 0, sessions: [] },
          ],
          sessions: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              manifestId: "m-dec03",
              portalSlot: 1,
              portalNameAtUpload: "Amazon",
              portalCodeAtUpload: "AMAZON",
              reportDate: "2026-12-03",
              fileName: "amz-dec03-full.csv",
              uploadedByUserId: "OP1",
              uploadedAt: "2026-12-03T09:00:00.000Z",
              createdByUserId: "OP1",
              scanningUserIds: ["OP1"],
              status: "COMPLETED",
              startedAt: "2026-12-03T09:01:00.000Z",
              completedAt: "2026-12-03T09:30:00.000Z",
              totalAwbs: 6,
              manifestDuplicatesIgnored: 0,
              manifestInvalidIgnored: 0,
              scannedCount: 6,
              pendingCount: 0,
              acceptedCount: 6,
              duplicateCount: 0,
              invalidCount: 0,
              unknownCount: 0,
              exportCount: 0,
              latestTaskOutcome: "COMPLETED",
              latestTaskReason: "All parcels verified cleanly",
              latestTaskRemarks: "Dispatched on Gate 1",
            },
            {
              id: "22222222-2222-4222-8222-222222222222",
              manifestId: "m-nov28",
              portalSlot: 2,
              portalNameAtUpload: "Flipkart Legacy",
              portalCodeAtUpload: "FLIPKART",
              reportDate: "2026-11-28",
              fileName: "flp-nov28.csv",
              uploadedByUserId: "OP2",
              uploadedAt: "2026-11-28T09:00:00.000Z",
              createdByUserId: "OP2",
              scanningUserIds: ["OP2"],
              status: "COMPLETED",
              startedAt: "2026-11-28T09:01:00.000Z",
              completedAt: "2026-11-28T11:30:00.000Z",
              totalAwbs: 4,
              manifestDuplicatesIgnored: 0,
              manifestInvalidIgnored: 0,
              scannedCount: 4,
              pendingCount: 0,
              acceptedCount: 4,
              duplicateCount: 0,
              invalidCount: 0,
              unknownCount: 0,
              exportCount: 0,
              latestTaskOutcome: "COMPLETED",
              latestTaskReason: "Nov 28 shift dispatch completed",
              latestTaskRemarks: "All dock B manifest bags reconciled",
            },
          ],
          taskHistory: [
            {
              id: "evt-dec03",
              scanSessionId: "11111111-1111-4111-8111-111111111111",
              portalSlot: 1,
              portalNameSnapshot: "Amazon",
              portalCodeSnapshot: "AMAZON",
              currentPortalName: "Amazon",
              taskStatus: "COMPLETED",
              reason: "All parcels verified cleanly",
              remarks: "Dispatched on Gate 1",
              actorUserId: "OP1",
              actorDisplayName: "Operator One",
              recordedAt: "2026-12-03T09:30:00.000Z",
              reportDate: "2026-12-03",
              fileName: "amz-dec03-full.csv",
              sessionStatus: "COMPLETED",
              totalAwbs: 6,
              scannedCount: 6,
            },
            {
              id: "evt-nov28",
              scanSessionId: "22222222-2222-4222-8222-222222222222",
              portalSlot: 2,
              portalNameSnapshot: "Flipkart Legacy",
              portalCodeSnapshot: "FLIPKART",
              currentPortalName: "Flipkart Current",
              taskStatus: "COMPLETED",
              reason: "Nov 28 shift dispatch completed",
              remarks: "All dock B manifest bags reconciled",
              actorUserId: "OP2",
              actorDisplayName: "Operator Two",
              recordedAt: "2026-11-28T11:30:00.000Z",
              reportDate: "2026-11-28",
              fileName: "flp-nov28.csv",
              sessionStatus: "COMPLETED",
              totalAwbs: 4,
              scannedCount: 4,
            },
          ],
        });
      }
      return jsonResponse({ error: `Unhandled ${url}` }, 404);
    });

    render(<App />);

    // Default = Full Historical Overview showing completion reason, remarks, user name + ID, and zero Incomplete/Pending UI
    await screen.findAllByText("amz-dec03-full.csv");
    expect(screen.getByText("Full Historical Overview (All Dates)")).toBeTruthy();
    expect(screen.getAllByText("flp-nov28.csv").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("All parcels verified cleanly")).toBeTruthy();
    expect(screen.getByText("Dispatched on Gate 1")).toBeTruthy();
    expect(screen.getByText("Operator One")).toBeTruthy();
    expect(screen.getByText("Nov 28 shift dispatch completed")).toBeTruthy();
    expect(screen.getByText("All dock B manifest bags reconciled")).toBeTruthy();
    expect(screen.getByText("Operator Two")).toBeTruthy();
    expect(screen.getByText(/Current slot name: Flipkart Current/i)).toBeTruthy();
    expect(screen.queryByLabelText("Task Status")).toBeNull();
    expect(screen.queryByText(/Incomplete \/ Pending/i)).toBeNull();
    expect(screen.queryByRole("button", { name: "Back to Full Overview" })).toBeNull();

    // Filter Overview to 2026-11-28 -> Dec 03 session disappears, Nov 28 metrics/task remain
    const dateInput = screen.getByLabelText(/Overview Date/i);
    fireEvent.change(dateInput, { target: { value: "2026-11-28" } });
    await screen.findByText("Overview for 2026-11-28");
    expect(screen.queryByText("amz-dec03-full.csv")).toBeNull();
    expect(screen.getAllByText("flp-nov28.csv").length).toBeGreaterThanOrEqual(1);

    // Click Back to Full Overview -> restores full multi-date historical totals
    fireEvent.click(screen.getByRole("button", { name: /Back to Full Overview/i }));
    await screen.findAllByText("amz-dec03-full.csv");
    expect(screen.getByText("Full Historical Overview (All Dates)")).toBeTruthy();
  });
});
