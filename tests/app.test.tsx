// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSpeechDedupeState,
  playScanAudioCue,
} from "../src/app/alerts";
import App from "../src/app/App";
import type { ManifestResult } from "../src/app/manifest";
import type {
  BarcodeCameraStatus,
  UseBarcodeCameraOptions,
} from "../src/use-barcode-camera";

const mockManifest = vi.hoisted(() => ({
  readManifestOverride: null as
    | ((file: File) => Promise<ManifestResult>)
    | null,
}));

vi.mock("../src/app/manifest", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/app/manifest")>();
  return {
    ...actual,
    readManifest: (file: File) =>
      mockManifest.readManifestOverride
        ? mockManifest.readManifestOverride(file)
        : actual.readManifest(file),
  };
});

const mockCamera = vi.hoisted(() => ({
  status: "idle" as BarcodeCameraStatus,
  lastOptions: null as UseBarcodeCameraOptions | null,
}));

vi.mock("../src/use-barcode-camera", () => ({
  useBarcodeCamera: (options: UseBarcodeCameraOptions) => {
    mockCamera.lastOptions = options;
    const containerRef = useRef<HTMLDivElement>(null);
    return {
      containerRef,
      status: options.enabled ? mockCamera.status : "idle",
      scanArea: {
        left: "10%",
        right: "10%",
        top: "37.5%",
        bottom: "37.5%",
      },
    };
  },
}));

function makeTestFile(content: string, name: string, type: string): File {
  const bytes = new TextEncoder().encode(content);
  const file = new File([bytes], name, { type });

  Object.defineProperties(file, {
    text: { value: async () => content },
    arrayBuffer: {
      value: async () =>
        bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ),
    },
  });

  return file;
}

function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

function dispatchHidScan(code: string) {
  for (const char of code) {
    const isDigit = /^[0-9]$/.test(char);
    const keyboardCode = isDigit ? `Digit${char}` : `Key${char.toUpperCase()}`;
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: char,
        code: keyboardCode,
        cancelable: true,
      }),
    );
  }
  window.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Enter",
      code: "Enter",
      cancelable: true,
    }),
  );
}

const SAMPLE_CSV = [
  "AWB Number,Customer",
  "myec1118771222,Customer A",
  "MYEP1135777291,Customer B",
  "MYEC1118771042,Customer C",
  "MYEC1118771222,Duplicate Customer",
  "MYEC-1118771157,Invalid Customer",
].join("\n");

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("ArabianScanner App (Auth, Mandatory Portals, Scanner-Only, Outbox & Alerts)", () => {
  let currentAuthUser: {
    id: string;
    userId: string;
    displayName: string;
    role: "USER" | "ADMIN" | "DEVELOPER";
    mustChangePassword: boolean;
    sessionExpiresAt: string;
  } | null = null;
  let networkDown = false;
  let activePortals = [
    {
      slotNumber: 1,
      code: "AMAZON",
      name: "Amazon",
      isActive: true,
      updatedAt: "2026-12-03T08:00:00.000Z",
    },
  ];
  let uploadedAwbs: string[] = [];
  let scannedOnServer = new Set<string>();
  let sessionCompleted = false;
  let submittedBatches: Array<{ sessionId: string; events: unknown[] }> = [];
  let origCreateObjectURL: PropertyDescriptor | undefined;
  let origRevokeObjectURL: PropertyDescriptor | undefined;

  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, "", "/");
    mockManifest.readManifestOverride = null;
    mockCamera.status = "idle";
    mockCamera.lastOptions = null;
    currentAuthUser = null;
    networkDown = false;
    activePortals = [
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
    ];
    uploadedAwbs = [];
    scannedOnServer = new Set();
    sessionCompleted = false;
    submittedBatches = [];

    origCreateObjectURL = Object.getOwnPropertyDescriptor(
      URL,
      "createObjectURL",
    );
    origRevokeObjectURL = Object.getOwnPropertyDescriptor(
      URL,
      "revokeObjectURL",
    );

    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.spyOn(window, "confirm").mockReturnValue(true);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (networkDown && url.includes("/scans")) {
        throw new Error("Network offline");
      }

      if (url === "/api/auth/me" && method === "GET") {
        if (!currentAuthUser) {
          return jsonResponse({ error: "Authentication required" }, 401);
        }
        return jsonResponse({
          user: currentAuthUser,
          stationTimezone: "Asia/Kolkata",
        });
      }

      if (url === "/api/auth/login" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          userId: string;
          password: string;
        };
        if (body.userId === "USR001" && body.password === "UserPass123") {
          currentAuthUser = {
            id: "11111111-1111-4111-8111-111111111111",
            userId: "USR001",
            displayName: "Operator One",
            role: "USER",
            mustChangePassword: false,
            sessionExpiresAt: "2026-12-04T00:00:00.000Z",
          };
          return jsonResponse({
            user: currentAuthUser,
            stationTimezone: "Asia/Kolkata",
          });
        }
        return jsonResponse({ error: "Invalid User ID or password." }, 401);
      }

      if (url === "/api/auth/logout" && method === "POST") {
        currentAuthUser = null;
        return jsonResponse({ ok: true });
      }

      if (url === "/api/portals" && method === "GET") {
        return jsonResponse({ portals: activePortals });
      }

      if (url === "/api/scan-sessions" && method === "GET") {
        return jsonResponse({ sessions: [] });
      }

      if (url === "/api/manifest-uploads" && method === "POST") {
        uploadedAwbs = [
          "MYEC1118771222",
          "MYEP1135777291",
          "MYEC1118771042",
        ];
        scannedOnServer = new Set();
        sessionCompleted = false;
        return jsonResponse(
          {
            manifest: {
              id: "22222222-2222-4222-8222-222222222222",
              fileName: "test-manifest.csv",
              totalAwbs: 3,
              duplicatesIgnored: 1,
              invalidIgnored: 1,
              sha256: "a".repeat(64),
              uploadedAt: "2026-12-03T10:00:00.000Z",
              reportDate: "2026-12-03",
            },
            session: {
              id: "33333333-3333-4333-8333-333333333333",
              portalSlot: 1,
              portalName: "Amazon",
              portalCode: "AMAZON",
              status: "ACTIVE",
              reportDate: "2026-12-03",
              awbs: uploadedAwbs,
              counts: {
                totalProducts: 3,
                scannedCount: 0,
                pendingCount: 3,
                acceptedCount: 0,
                duplicateCount: 0,
                invalidCount: 0,
                unknownCount: 0,
              },
            },
          },
          201,
        );
      }

      if (url.endsWith("/scans") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          events: Array<{
            clientEventId: string;
            awb: string;
            source: "hid" | "camera";
          }>;
        };
        submittedBatches.push({ sessionId: "sess", events: body.events });
        const results = body.events.map((ev) => {
          const inManifest = uploadedAwbs.includes(ev.awb);
          let result: "accepted" | "duplicate" | "invalid" | "unknown" =
            "accepted";
          if (!/^[A-Z0-9]+$/.test(ev.awb)) result = "invalid";
          else if (!inManifest) result = "unknown";
          else if (scannedOnServer.has(ev.awb)) result = "duplicate";
          else scannedOnServer.add(ev.awb);

          return {
            clientEventId: ev.clientEventId,
            scanSessionId: "33333333-3333-4333-8333-333333333333",
            awb: ev.awb,
            source: ev.source,
            result,
            reason: result.toUpperCase(),
            serverRecordedAt: "2026-12-03T10:01:00.000Z",
            idempotentReplay: false,
            counts: {
              totalProducts: uploadedAwbs.length,
              scannedCount: scannedOnServer.size,
              pendingCount: uploadedAwbs.length - scannedOnServer.size,
              acceptedCount: scannedOnServer.size,
              duplicateCount: 0,
              invalidCount: 0,
              unknownCount: 0,
            },
          };
        });
        return jsonResponse({
          results,
          counts: results[results.length - 1]?.counts,
        });
      }

      if (url.endsWith("/complete") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          reason?: string;
          remarks?: string;
        };
        const trimmedReason = (body.reason ?? "").trim();
        const trimmedRemarks = (body.remarks ?? "").trim();
        if (!trimmedReason) {
          return jsonResponse(
            { error: "A mandatory completion reason is required before submission." },
            400,
          );
        }
        sessionCompleted = true;
        return jsonResponse({
          ok: true,
          idempotentReplay: false,
          status: "COMPLETED",
          taskStatus: "COMPLETED",
          completedAt: "2026-12-03T10:05:00.000Z",
          taskEvent: {
            id: "77777777-7777-4777-8777-777777777777",
            scanSessionId: "22222222-2222-4222-8222-222222222222",
            fileName: "test-manifest.csv",
            portalSlot: 1,
            portalNameSnapshot: "Amazon",
            portalCodeSnapshot: "AMAZON",
            taskStatus: "COMPLETED",
            reason: trimmedReason,
            remarks: trimmedRemarks,
            actorUserId: currentAuthUser?.userId ?? "USR001",
            actorDisplayName: currentAuthUser?.displayName ?? "Operator One",
            recordedAt: "2026-12-03T10:05:00.000Z",
          },
          counts: {
            totalProducts: uploadedAwbs.length,
            scannedCount: scannedOnServer.size,
            pendingCount: uploadedAwbs.length - scannedOnServer.size,
            acceptedCount: scannedOnServer.size,
            duplicateCount: 0,
            invalidCount: 0,
            unknownCount: 0,
          },
        });
      }

      if (url.endsWith("/exports") && method === "POST") {
        const remaining = uploadedAwbs.filter((a) => !scannedOnServer.has(a));
        return jsonResponse({
          exportId: "44444444-4444-4444-8444-444444444444",
          fileName: "arabian-scanner-amazon-2026-12-03-missing.csv",
          exportType: "MISSING_CSV",
          rowCount: remaining.length,
          exportedAt: "2026-12-03T10:06:00.000Z",
          csv: ["AWB", ...remaining].join("\n"),
        });
      }

      return jsonResponse({ error: `Unhandled mock endpoint: ${url}` }, 404);
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    localStorage.clear();
    mockManifest.readManifestOverride = null;
    vi.restoreAllMocks();

    if (origCreateObjectURL) {
      Object.defineProperty(URL, "createObjectURL", origCreateObjectURL);
    } else {
      Reflect.deleteProperty(URL, "createObjectURL");
    }

    if (origRevokeObjectURL) {
      Object.defineProperty(URL, "revokeObjectURL", origRevokeObjectURL);
    } else {
      Reflect.deleteProperty(URL, "revokeObjectURL");
    }
  });

  function setAuthenticatedUser(role: "USER" | "ADMIN" | "DEVELOPER" = "USER") {
    currentAuthUser = {
      id:
        role === "USER"
          ? "11111111-1111-4111-8111-111111111111"
          : role === "ADMIN"
            ? "aaaa1111-1111-4111-8111-111111111111"
            : "dddd1111-1111-4111-8111-111111111111",
      userId: role === "USER" ? "USR001" : role === "ADMIN" ? "ADM001" : "DEV001",
      displayName: `${role} Account`,
      role,
      mustChangePassword: false,
      sessionExpiresAt: "2026-12-04T00:00:00.000Z",
    };
  }

  async function uploadSampleManifest(container: HTMLElement) {
    const portalBtn = await screen.findByRole("button", { name: /1\. Amazon/i });
    fireEvent.click(portalBtn);

    const fileInput = container.querySelector('input[type="file"]');
    expect(fileInput).not.toBeNull();
    if (!fileInput) return;

    fireEvent.change(fileInput, {
      target: {
        files: [makeTestFile(SAMPLE_CSV, "test-manifest.csv", "text/csv")],
      },
    });

    await screen.findByText(/3 unique AWBs loaded for Amazon/i);
  }

  it("renders LoginScreen with no public signup or role dropdown and authenticates into USER scanner", async () => {
    render(<App />);

    await screen.findByLabelText(/User ID/i);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText(/Sign up|Register/i)).toBeNull();

    fireEvent.change(screen.getByLabelText(/User ID/i), {
      target: { value: "USR001" },
    });
    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: "WrongPass" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await screen.findByText("Invalid User ID or password.");

    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: "UserPass123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await screen.findByText("Parcel scanning station");
    expect(screen.queryByText("Admin Reports")).toBeNull();
    expect(screen.queryByText("Developer Diagnostics")).toBeNull();
  });

  it("blocks USER from accessing /admin or /developer via direct URL and contains zero manual AWB entry UI", async () => {
    setAuthenticatedUser("USER");
    window.history.replaceState(null, "", "/developer");

    render(<App />);
    await screen.findByText("Parcel scanning station");

    expect(window.location.pathname).toBe("/scanner");
    expect(screen.queryByText(/Admin Operations Dashboard/i)).toBeNull();
    expect(screen.queryByText(/Developer System Console/i)).toBeNull();
    expect(screen.queryByLabelText(/Manual entry/i)).toBeNull();
    expect(screen.queryByPlaceholderText(/Enter AWB number/i)).toBeNull();
  });

  it("requires explicit portal selection even when only one active portal exists, keeps inactive portals disabled, and locks scanning until upload", async () => {
    setAuthenticatedUser("USER");

    render(<App />);
    const importBtn = (await screen.findByRole("button", {
      name: "Import manifest",
    })) as HTMLButtonElement;
    // Step 1 must not auto-select even with only 1 active portal
    expect(importBtn.disabled).toBe(true);
    const inactiveBtn = screen.getByRole("button", {
      name: /2\. Portal 2 \(INACTIVE\)/i,
    }) as HTMLButtonElement;
    expect(inactiveBtn.disabled).toBe(true);
    const startCameraBtn = screen.getByRole("button", {
      name: "Start camera",
    }) as HTMLButtonElement;
    expect(startCameraBtn.disabled).toBe(true);

    // Selecting inactive portal is blocked; selecting active portal unlocks Step 2 upload
    fireEvent.click(inactiveBtn);
    expect(importBtn.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /1\. Amazon/i }));
    expect(importBtn.disabled).toBe(false);
    // Step 3 scanning remains locked until manifest upload completes
    expect(startCameraBtn.disabled).toBe(true);
  });

  it("handles HID, camera onScan, single manifest lock, distinct alerts, Task Complete modal reason enforcement, and CSV export", async () => {
    setAuthenticatedUser("USER");

    let capturedBlob: Blob | null = null;
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: (blob: Blob) => {
        capturedBlob = blob;
        return "blob:export-url";
      },
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });

    const { container } = render(<App />);
    await uploadSampleManifest(container);

    // Step 2: Uploaded manifest is locked (cannot upload a second file, delete, or replace)
    const lockedUploadBtn = screen.getByRole("button", {
      name: "Manifest locked",
    }) as HTMLButtonElement;
    expect(lockedUploadBtn.disabled).toBe(true);
    const lockedFileInput = container.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    expect(lockedFileInput.disabled).toBe(true);
    expect(
      screen.queryByRole("button", { name: /delete|remove|replace/i }),
    ).toBeNull();

    // 1. HID valid scan
    act(() => {
      dispatchHidScan("MYEC1118771222");
    });
    expect(screen.getByText("ACCEPTED")).toBeTruthy();
    expect(screen.getByText("1 of 3 scanned")).toBeTruthy();

    // 2. Duplicate scan produces warning class
    act(() => {
      dispatchHidScan("MYEC1118771222");
    });
    expect(screen.getByText("DUPLICATE SCAN")).toBeTruthy();
    expect(screen.getByRole("status", { name: "Scan alert" }).className).toContain(
      "notice-warning",
    );

    // 3. Unknown AWB produces error class
    act(() => {
      dispatchHidScan("UNKNOWN999");
    });
    expect(screen.getByText("UNKNOWN AWB")).toBeTruthy();
    expect(screen.getByRole("status", { name: "Scan alert" }).className).toContain(
      "notice-error",
    );

    // 4. Camera scan accepts second AWB
    mockCamera.status = "running";
    fireEvent.click(screen.getByRole("button", { name: "Start camera" }));
    expect(mockCamera.lastOptions?.readers).toEqual([
      "code_128_reader",
      "ean_reader",
    ]);
    act(() => {
      mockCamera.lastOptions?.onScan("MYEP1135777291");
    });
    await waitFor(() => {
      expect(screen.getByText("2 of 3 scanned")).toBeTruthy();
    });

    // 5. Single Task Complete button (no Incomplete / Pending option anywhere) + auto-populated form modal
    expect(screen.queryByRole("button", { name: /Incomplete/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Task Complete" }));
    const dialog = await screen.findByRole("dialog");

    // Verify auto-populated read-only operator, portal, session, and manifest details
    expect(within(dialog).getByText("USR001")).toBeTruthy();
    expect(within(dialog).getByText("USER Account")).toBeTruthy();
    expect(within(dialog).getByText("Slot 1 · Amazon")).toBeTruthy();
    expect(
      within(dialog).getByText("33333333-3333-4333-8333-333333333333"),
    ).toBeTruthy();
    expect(
      within(dialog).getByText("Generated by server upon submission"),
    ).toBeTruthy();

    const submitCompleteBtn = screen.getByRole("button", {
      name: "Submit Task Completion",
    }) as HTMLButtonElement;
    expect(submitCompleteBtn.disabled).toBe(true);

    const reasonInput = screen.getByLabelText(/Reason \(Required\)/i);
    const remarksInput = screen.getByLabelText(/Remarks \(Optional\)/i);
    fireEvent.change(reasonInput, { target: { value: "   " } });
    expect(submitCompleteBtn.disabled).toBe(true);

    fireEvent.change(reasonInput, {
      target: { value: "Reconciled available parcels for shift" },
    });
    fireEvent.change(remarksInput, {
      target: { value: "One AWB remaining on hold at bay 3" },
    });
    expect(submitCompleteBtn.disabled).toBe(false);
    fireEvent.click(submitCompleteBtn);

    await waitFor(() => {
      expect(sessionCompleted).toBe(true);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("TASK COMPLETED")).toBeTruthy();
    expect(screen.getByText(/Remarks: One AWB remaining on hold at bay 3/i)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /delete|remove|replace/i }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Export missing" }));
    await waitFor(() => {
      expect(capturedBlob).not.toBeNull();
    });
    if (capturedBlob) {
      const csv = await readBlobText(capturedBlob);
      expect(csv).toContain("MYEC1118771042");
      expect(csv).not.toContain("MYEC1118771222");
    }
  });

  it("preserves Task Completion Form reason and remarks when submission fails and allows retry completion", async () => {
    setAuthenticatedUser("USER");
    let failFirstSubmit = true;
    const baseImpl = vi.mocked(globalThis.fetch).getMockImplementation();

    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.endsWith("/complete") && method === "POST" && failFirstSubmit) {
        failFirstSubmit = false;
        return jsonResponse(
          { error: "Temporary server busy — retry saving completion form." },
          503,
        );
      }
      if (!baseImpl) return jsonResponse({ error: `Unhandled ${url}` }, 404);
      return baseImpl(input, init);
    });

    const { container } = render(<App />);
    await uploadSampleManifest(container);

    fireEvent.click(screen.getByRole("button", { name: "Task Complete" }));
    await screen.findByRole("dialog");

    const reasonInput = screen.getByLabelText(
      /Reason \(Required\)/i,
    ) as HTMLTextAreaElement;
    const remarksInput = screen.getByLabelText(
      /Remarks \(Optional\)/i,
    ) as HTMLTextAreaElement;
    fireEvent.change(reasonInput, {
      target: { value: "Shift end handoff completed" },
    });
    fireEvent.change(remarksInput, {
      target: { value: "All seals verified by supervisor" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Submit Task Completion" }),
    );

    // Actionable error shown and entered Reason + Remarks are preserved for retry
    await screen.findByText(
      "Temporary server busy — retry saving completion form.",
    );
    expect(sessionCompleted).toBe(false);
    expect(reasonInput.value).toBe("Shift end handoff completed");
    expect(remarksInput.value).toBe("All seals verified by supervisor");

    // Retry submission succeeds
    fireEvent.click(
      screen.getByRole("button", { name: "Submit Task Completion" }),
    );
    await waitFor(() => {
      expect(sessionCompleted).toBe(true);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("TASK COMPLETED")).toBeTruthy();
  });

  it("plays distinct audio cues for accepted, duplicate, and invalid scans and still updates visual alerts when AudioContext fails", async () => {
    setAuthenticatedUser("USER");
    const origAudio = Object.getOwnPropertyDescriptor(window, "AudioContext");
    const freqs: number[] = [];

    class RecordingAudio {
      state = "running";
      currentTime = 0;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
      createOscillator() {
        const osc = {
          frequency: { value: 0 },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: () => {
            freqs.push(osc.frequency.value);
          },
          stop: vi.fn(),
          onended: null,
        };
        return osc;
      }
      createGain() {
        return { gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() };
      }
    }

    try {
      Object.defineProperty(window, "AudioContext", {
        configurable: true,
        value: RecordingAudio,
      });

      const { container } = render(<App />);
      await uploadSampleManifest(container);

      act(() => {
        dispatchHidScan("MYEC1118771222");
      });
      act(() => {
        dispatchHidScan("MYEC1118771222");
      });
      act(() => {
        dispatchHidScan("UNKNOWN888");
      });

      // Distinct frequencies: 880 (accepted), 520+390 (duplicate), 260+200+150 (unknown/invalid)
      expect(freqs).toEqual([880, 520, 390, 260, 200, 150]);

      // Broken AudioContext never breaks visual scan alerts
      Object.defineProperty(window, "AudioContext", {
        configurable: true,
        value: function BrokenAudio() {
          throw new Error("Audio blocked by browser policy");
        },
      });
      act(() => {
        dispatchHidScan("MYEC1118771042");
      });
      expect(screen.getByText("ACCEPTED")).toBeTruthy();
      expect(screen.getByText("MYEC1118771042")).toBeTruthy();
    } finally {
      if (origAudio) {
        Object.defineProperty(window, "AudioContext", origAudio);
      } else {
        Reflect.deleteProperty(window, "AudioContext");
      }
    }
  });

  it("queues scans per-user while offline, pauses HID capture inside search box, and quarantines legacy localStorage", async () => {
    localStorage.setItem(
      "arabian-scanner-session-v1",
      JSON.stringify({
        version: 1,
        manifest: ["LEGACY001"],
        scanned: [],
        events: [],
        fileName: "old-preauth.csv",
        manifestDuplicates: 0,
        manifestInvalid: 0,
      }),
    );

    setAuthenticatedUser("USER");
    const { container } = render(<App />);
    await uploadSampleManifest(container);

    // Uploaded manifest cannot be deleted, removed, or replaced via USER UI
    expect(
      screen.queryByRole("button", { name: /delete|remove|replace/i }),
    ).toBeNull();

    // Legacy key must be moved to quarantine and NEVER loaded as active USER AWBs
    expect(localStorage.getItem("arabian-scanner-session-v1")).toBeNull();
    expect(localStorage.getItem("arabian-scanner-legacy-backup-v1")).not.toBeNull();
    expect(screen.queryByText("LEGACY001")).toBeNull();

    // Pause HID while typing fast inside Search box
    const search = screen.getByLabelText("Search missing AWBs");
    fireEvent.focus(search);
    expect(
      screen.getByText("HID capture paused while typing in search"),
    ).toBeTruthy();
    act(() => {
      dispatchHidScan("MYEC1118771222");
    });
    expect(screen.getByText("0 of 3 scanned")).toBeTruthy();

    fireEvent.blur(search);

    // Offline scan queues into per-user outbox and shows Pending sync count
    networkDown = true;
    act(() => {
      dispatchHidScan("MYEC1118771222");
    });
    await screen.findByText(/Pending sync: 1/i);
    expect(submittedBatches).toHaveLength(0);

    // Logout warns about pending event count and preserves per-user isolation
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    await waitFor(() => {
      expect(confirmSpy).toHaveBeenCalled();
    });
    expect(currentAuthUser).not.toBeNull();
  });

  it("shows HTTPS guidance for camera errors on insecure origin without misclassifying permission-denied", async () => {
    setAuthenticatedUser("USER");
    const origSecure = Object.getOwnPropertyDescriptor(
      window,
      "isSecureContext",
    );
    try {
      Object.defineProperty(window, "isSecureContext", {
        configurable: true,
        value: false,
      });

      mockCamera.status = "error";
      const { container, rerender } = render(<App />);
      await uploadSampleManifest(container);

      fireEvent.click(screen.getByRole("button", { name: "Start camera" }));
      expect(screen.getByText("HTTPS connection required")).toBeTruthy();

      mockCamera.status = "permission-denied";
      rerender(<App />);
      expect(screen.getByText("Camera permission denied")).toBeTruthy();
    } finally {
      if (origSecure) {
        Object.defineProperty(window, "isSecureContext", origSecure);
      } else {
        Reflect.deleteProperty(window, "isSecureContext");
      }
    }
  });

  it("announces Valid AWB, Duplicate please check, and Invalid number cleanly, prevents overlaps, and syncs audio to server-confirmed overrides", async () => {
    setAuthenticatedUser("USER");
    const origAudio = Object.getOwnPropertyDescriptor(window, "AudioContext");
    const origSpeech = Object.getOwnPropertyDescriptor(
      window,
      "speechSynthesis",
    );
    const origUtterance = Object.getOwnPropertyDescriptor(
      window,
      "SpeechSynthesisUtterance",
    );

    const freqs: number[] = [];
    const spoken: string[] = [];
    let isSpeaking = false;
    const cancelSpy = vi.fn(() => {
      isSpeaking = false;
    });

    class MockAudio {
      state = "running";
      currentTime = 0;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
      createOscillator() {
        const osc = {
          frequency: { value: 0 },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: () => {
            freqs.push(osc.frequency.value);
          },
          stop: vi.fn(),
          onended: null,
        };
        return osc;
      }
      createGain() {
        return { gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() };
      }
    }

    class MockUtterance {
      rate = 1;
      onerror: (() => void) | null = null;
      constructor(public text: string) {}
    }

    try {
      Object.defineProperty(window, "AudioContext", {
        configurable: true,
        value: MockAudio,
      });
      Object.defineProperty(window, "SpeechSynthesisUtterance", {
        configurable: true,
        value: MockUtterance,
      });
      Object.defineProperty(window, "speechSynthesis", {
        configurable: true,
        value: {
          get speaking() {
            return isSpeaking;
          },
          cancel: cancelSpy,
          speak: (u: { text: string }) => {
            isSpeaking = true;
            spoken.push(u.text);
          },
        },
      });

      // Unit checks for deduplication & exact phrasing
      const ctxRef = { current: null as AudioContext | null };
      const dedupe = createSpeechDedupeState();
      playScanAudioCue("accepted", ctxRef, true, {
        eventId: "ev-1",
        dedupeState: dedupe,
        nowMs: 1000,
      });
      // Repeated identical eventId must not replay
      playScanAudioCue("accepted", ctxRef, true, {
        eventId: "ev-1",
        dedupeState: dedupe,
        nowMs: 1100,
      });
      // Burst repeat of same phrase while still speaking must not stack
      playScanAudioCue("accepted", ctxRef, true, {
        eventId: "ev-2",
        dedupeState: dedupe,
        nowMs: 1200,
      });
      playScanAudioCue("duplicate", ctxRef, true, {
        eventId: "ev-3",
        dedupeState: dedupe,
        nowMs: 1300,
      });
      playScanAudioCue("invalid", ctxRef, true, {
        eventId: "ev-4",
        dedupeState: dedupe,
        nowMs: 1400,
      });
      playScanAudioCue("unknown", ctxRef, true, {
        eventId: "ev-5",
        dedupeState: dedupe,
        nowMs: 1800,
      });

      expect(spoken).toEqual([
        "Valid AWB",
        "Duplicate, please check",
        "Invalid number",
        "Invalid number",
      ]);

      // Full App + Server-confirmed mismatch sync test
      freqs.length = 0;
      spoken.length = 0;
      const { container } = render(<App />);
      await uploadSampleManifest(container);

      // Simulate concurrent scan on another station before this station scans MYEP1135777291
      scannedOnServer.add("MYEP1135777291");

      act(() => {
        dispatchHidScan("MYEP1135777291");
      });

      // Wait for server response confirming duplicate override -> banner & audio match server truth
      await screen.findByText("DUPLICATE SCAN");
      await waitFor(() => {
        expect(spoken).toContain("Duplicate, please check");
      });
      expect(freqs).toEqual([880, 520, 390]);

      // Speech blocked fallback keeps visual banners working cleanly
      Object.defineProperty(window, "speechSynthesis", {
        configurable: true,
        value: {
          cancel: () => {
            throw new Error("Speech permission denied");
          },
          speak: () => {
            throw new Error("Speech permission denied");
          },
        },
      });

      act(() => {
        dispatchHidScan("MYEC1118771042");
      });
      expect(screen.getByText("ACCEPTED")).toBeTruthy();
      expect(screen.getByText("MYEC1118771042")).toBeTruthy();
    } finally {
      if (origAudio) {
        Object.defineProperty(window, "AudioContext", origAudio);
      } else {
        Reflect.deleteProperty(window, "AudioContext");
      }
      if (origSpeech) {
        Object.defineProperty(window, "speechSynthesis", origSpeech);
      } else {
        Reflect.deleteProperty(window, "speechSynthesis");
      }
      if (origUtterance) {
        Object.defineProperty(window, "SpeechSynthesisUtterance", origUtterance);
      } else {
        Reflect.deleteProperty(window, "SpeechSynthesisUtterance");
      }
    }
  });

  it("displays portal bootstrap errors with working Retry recovery", async () => {
    setAuthenticatedUser("USER");
    let failBoot = true;
    const baseImpl = vi.mocked(globalThis.fetch).getMockImplementation();

    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/portals" && failBoot) {
        return jsonResponse(
          { error: "Station database temporarily unavailable." },
          500,
        );
      }
      if (!baseImpl) return jsonResponse({ error: `Unhandled ${url}` }, 404);
      return baseImpl(input, init);
    });

    render(<App />);
    await screen.findByText("Station database temporarily unavailable.");

    failBoot = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("button", { name: /1\. Amazon/i });
    expect(
      screen.queryByText("Station database temporarily unavailable."),
    ).toBeNull();
  });

  it("exposes full session history during an active session, handles session-load errors, and exports historical CSVs", async () => {
    setAuthenticatedUser("USER");
    const completedId = "99999999-9999-4999-8999-999999999999";
    const activeId = "33333333-3333-4333-8333-333333333333";
    let failNextSessionLoad = true;
    let exportedFullCsv = false;

    const baseImpl = vi.mocked(globalThis.fetch).getMockImplementation();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:hist-csv"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });

    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url === "/api/scan-sessions" && method === "GET") {
        return jsonResponse({
          sessions: [
            {
              id: activeId,
              manifestId: "22222222-2222-4222-8222-222222222222",
              portalSlot: 1,
              portalName: "Amazon",
              portalCode: "AMAZON",
              reportDate: "2026-12-03",
              createdByUserId: "USR001",
              status: "ACTIVE",
              startedAt: "2026-12-03T10:00:00.000Z",
              completedAt: null,
              createdAt: "2026-12-03T10:00:00.000Z",
              fileName: "test-manifest.csv",
              totalAwbs: 3,
              scannedCount: 0,
            },
            {
              id: completedId,
              manifestId: "88888888-8888-4888-8888-888888888888",
              portalSlot: 1,
              portalName: "Amazon",
              portalCode: "AMAZON",
              reportDate: "2026-12-02",
              createdByUserId: "USR001",
              status: "COMPLETED",
              startedAt: "2026-12-02T09:00:00.000Z",
              completedAt: "2026-12-02T11:00:00.000Z",
              createdAt: "2026-12-02T09:00:00.000Z",
              fileName: "prev-shift.csv",
              totalAwbs: 2,
              scannedCount: 2,
            },
          ],
        });
      }

      if (url === `/api/scan-sessions/${activeId}` && method === "GET") {
        return jsonResponse({
          session: {
            id: activeId,
            manifestId: "22222222-2222-4222-8222-222222222222",
            portalSlot: 1,
            portalName: "Amazon",
            portalCode: "AMAZON",
            reportDate: "2026-12-03",
            status: "ACTIVE",
            fileName: "test-manifest.csv",
            manifestDuplicatesIgnored: 0,
            manifestInvalidIgnored: 0,
            counts: {
              totalProducts: 3,
              scannedCount: 0,
              pendingCount: 3,
              acceptedCount: 0,
              duplicateCount: 0,
              invalidCount: 0,
              unknownCount: 0,
            },
            manifestAwbs: ["MYEC1118771222", "MYEP1135777291", "MYEC1118771042"],
            scannedAwbs: [],
            recentEvents: [],
          },
        });
      }

      if (url === `/api/scan-sessions/${completedId}` && method === "GET") {
        if (failNextSessionLoad) {
          failNextSessionLoad = false;
          return jsonResponse({ error: "Could not load historical session." }, 503);
        }
        return jsonResponse({
          session: {
            id: completedId,
            manifestId: "88888888-8888-4888-8888-888888888888",
            portalSlot: 1,
            portalName: "Amazon",
            portalCode: "AMAZON",
            reportDate: "2026-12-02",
            status: "COMPLETED",
            fileName: "prev-shift.csv",
            manifestDuplicatesIgnored: 0,
            manifestInvalidIgnored: 0,
            counts: {
              totalProducts: 2,
              scannedCount: 2,
              pendingCount: 0,
              acceptedCount: 2,
              duplicateCount: 0,
              invalidCount: 0,
              unknownCount: 0,
            },
            manifestAwbs: ["HISTAWB001", "HISTAWB002"],
            scannedAwbs: ["HISTAWB001", "HISTAWB002"],
            recentEvents: [],
          },
        });
      }

      if (url === `/api/scan-sessions/${completedId}/exports` && method === "POST") {
        exportedFullCsv = true;
        return jsonResponse({
          exportId: "exp-hist-1",
          fileName: "arabian-scanner-amazon-2026-12-02-all.csv",
          exportType: "FULL_SESSION_CSV",
          rowCount: 2,
          exportedAt: "2026-12-03T12:00:00.000Z",
          csv: "AWB,Status\nHISTAWB001,SCANNED\nHISTAWB002,SCANNED",
        });
      }

      if (!baseImpl) return jsonResponse({ error: `Unhandled ${url}` }, 404);
      return baseImpl(input, init);
    });

    render(<App />);
    await screen.findAllByText(/test-manifest\.csv/i);

    // Navigate to Sessions tab while active session is open
    fireEvent.click(screen.getByRole("button", { name: /Sessions/i }));
    await screen.findByText("prev-shift.csv");

    // Failed detail load shows clear error banner and stays in Sessions panel
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    await screen.findByText("Could not load historical session.");

    // Retry opening completed session -> switches to Scan Station showing COMPLETED prev-shift.csv
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    await screen.findByText("2 of 2 scanned");
    expect(screen.getAllByText("prev-shift.csv").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole("button", { name: /delete|remove|replace/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Export all" }));
    await waitFor(() => {
      expect(exportedFullCsv).toBe(true);
    });
  });

  it("tracks offline status, supports manual Sync now, preserves camera scanArea geometry, and toggles mobile tabs", async () => {
    setAuthenticatedUser("USER");
    const { container } = render(<App />);
    await uploadSampleManifest(container);

    // Camera geometry preservation check
    mockCamera.status = "running";
    fireEvent.click(screen.getByRole("button", { name: "Start camera" }));
    const frame = container.querySelector(".camera-scan-frame") as HTMLElement | null;
    expect(frame).not.toBeNull();
    expect(frame?.style.left).toBe("10%");
    expect(frame?.style.right).toBe("10%");
    expect(frame?.style.top).toBe("37.5%");
    expect(frame?.style.bottom).toBe("37.5%");

    // Offline transition updates sync pill & scan queues offline
    networkDown = true;
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    await screen.findByText("Offline");

    act(() => {
      dispatchHidScan("MYEC1118771222");
    });
    await screen.findByText(/Offline \(1\)/i);

    // Browser online returns while server temporarily unreachable -> shows Sync now; manual Sync now succeeds once reachable
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    const syncBtn = await screen.findByRole("button", { name: "Sync now" });
    networkDown = false;
    fireEvent.click(syncBtn);
    await screen.findByText("Synced");
    expect(submittedBatches.length).toBeGreaterThanOrEqual(1);

    // Mobile AWBs & Log tab switches active pane cleanly
    const awbsTab = screen.getByRole("button", { name: /AWBs & Log/i });
    fireEvent.click(awbsTab);
    expect(awbsTab.getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByRole("button", { name: "Scan" }));
    expect(screen.getByRole("button", { name: "Scan" }).getAttribute("aria-current")).toBe("page");
  });
});
