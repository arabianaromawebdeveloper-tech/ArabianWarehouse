import {
  Activity,
  Cpu,
  Layers,
  LogOut,
  RefreshCw,
  ScanBarcode,
  ShieldCheck,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useBarcodeCamera } from "../use-barcode-camera";
import { useBarcodeScanner } from "../use-barcode-scanner";
import {
  alertLabelForResult,
  cancelVoiceAnnouncement,
  createSpeechDedupeState,
  playScanAudioCue,
  type ScanAlertBanner,
  unlockAudioPlayback,
} from "./alerts";
import { workflowApi } from "./api/workflowApi";
import { ApiError, api } from "./auth/api";
import type {
  ActiveScanSessionDto,
  AuthUser,
  PortalDto,
  ScanResultType,
  ScanSource,
  SessionCounts,
  UserRole,
  UserSessionSummaryDto,
} from "./auth/types";
import { ForcePasswordChangeModal } from "./components/ForcePasswordChangeModal";
import { LoginScreen } from "./components/LoginScreen";
import type { UserUiScanEvent } from "./components/user/UserReconciliationPanel";
import {
  type LegacyBackupData,
  quarantineLegacyLocalStorage,
} from "./legacyMigration";
import { cleanCode, isValidAwb, readManifest } from "./manifest";
import { UserDashboard } from "./pages/UserDashboard";
import {
  enqueueOutboxEvent,
  listPendingOutboxEvents,
  markOutboxRetryError,
  removeOutboxEvents,
} from "./sync/outbox";

const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const DeveloperDashboard = lazy(() => import("./pages/DeveloperDashboard"));

type AppView = "scanner" | "admin" | "developer";

function getCameraStatusCopy(
  status: string,
  isInsecureOrigin: boolean,
  isCameraApiMissing: boolean,
): { title: string; detail: string } {
  switch (status) {
    case "starting":
      return {
        title: "Starting camera...",
        detail: "Keep this page open while the camera starts.",
      };
    case "permission-denied":
      return {
        title: "Camera permission denied",
        detail: "Allow camera access in your browser settings, then try again.",
      };
    case "no-camera":
      return {
        title: "No camera detected",
        detail: "Connect or enable a camera and try again.",
      };
    case "error":
      if (isInsecureOrigin) {
        return {
          title: "HTTPS connection required",
          detail:
            "Camera access requires a secure (HTTPS) connection or localhost. Open this page over HTTPS and try again.",
        };
      }
      if (isCameraApiMissing) {
        return {
          title: "Camera API unavailable",
          detail:
            "This browser or environment does not support camera capture. Use a supported mobile browser over HTTPS.",
        };
      }
      return {
        title: "Unable to start camera",
        detail: "Check camera access and ensure no other app is using it.",
      };
    default:
      return {
        title: "Camera is inactive",
        detail: "Keep this page open while the camera starts.",
      };
  }
}

function resolvePermittedView(pathname: string, role: UserRole): AppView {
  if (pathname.startsWith("/developer") && role === "DEVELOPER") {
    return "developer";
  }
  if (
    pathname.startsWith("/admin") &&
    (role === "ADMIN" || role === "DEVELOPER")
  ) {
    return "admin";
  }
  return "scanner";
}

function pathForView(view: AppView): string {
  if (view === "admin") return "/admin";
  if (view === "developer") return "/developer";
  return "/scanner";
}

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [stationTimezone, setStationTimezone] = useState("Asia/Kolkata");
  const [view, setView] = useState<AppView>("scanner");
  const [legacyBackup, setLegacyBackup] = useState<LegacyBackupData | null>(
    null,
  );

  // Portals and active scan session state
  const [portals, setPortals] = useState<PortalDto[]>([]);
  const [selectedPortalSlot, setSelectedPortalSlot] = useState<number | null>(
    null,
  );
  const [mySessions, setMySessions] = useState<UserSessionSummaryDto[]>([]);
  const [activeSession, setActiveSession] =
    useState<ActiveScanSessionDto | null>(null);

  // Local reactive mirror updated synchronously alongside server sync
  const [manifest, setManifest] = useState<string[]>([]);
  const [scanned, setScanned] = useState<Set<string>>(() => new Set());
  const [events, setEvents] = useState<UserUiScanEvent[]>([]);
  const [serverCounts, setServerCounts] = useState<SessionCounts | null>(null);

  const [alertBanner, setAlertBanner] = useState<ScanAlertBanner>({
    kind: "info",
    awb: null,
    resultLabel: "Ready",
    reason: "Select an active portal and upload a manifest to begin scanning.",
    timestampIso: new Date().toISOString(),
  });

  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [exportingType, setExportingType] = useState<
    "MISSING_CSV" | "FULL_SESSION_CSV" | null
  >(null);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [editingText, setEditingText] = useState(false);
  const [voiceAlerts, setVoiceAlerts] = useState(true);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine === false : false,
  );
  const [syncingNow, setSyncingNow] = useState(false);
  const [loadingBootstrap, setLoadingBootstrap] = useState(false);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [loadingSessionId, setLoadingSessionId] = useState<string | null>(null);
  const [sessionLoadError, setSessionLoadError] = useState<string | null>(null);
  const [refreshingSessions, setRefreshingSessions] = useState(false);
  const [taskCompleteModalOpen, setTaskCompleteModalOpen] = useState(false);
  const [taskOutcomeError, setTaskOutcomeError] = useState<string | null>(null);
  const [taskOutcomeSubmitting, setTaskOutcomeSubmitting] = useState(false);
  const taskOutcomeReqIdRef = useRef<string | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);
  const processorRef = useRef<(code: string, source: ScanSource) => void>(
    () => {},
  );
  const audioContextRef = useRef<AudioContext | null>(null);
  const speechDedupeRef = useRef(createSpeechDedupeState());
  const announcedEventResultsRef = useRef<Map<string, ScanResultType>>(
    new Map(),
  );
  const voiceAlertsRef = useRef(voiceAlerts);
  voiceAlertsRef.current = voiceAlerts;
  const revokeTimersRef = useRef<Array<{ timerId: number; url: string }>>([]);
  const flushingRef = useRef(false);

  const manifestSet = useMemo(() => new Set(manifest), [manifest]);

  const applyActiveSession = useCallback((session: ActiveScanSessionDto) => {
    setActiveSession(session);
    setSelectedPortalSlot(session.portalSlot);
    setManifest(session.manifestAwbs);
    setScanned(new Set(session.scannedAwbs));
    setServerCounts(session.counts);
    setEvents(
      session.recentEvents.map((e) => ({
        id: e.clientEventId,
        code: e.awb,
        timeIso: e.serverRecordedAt,
        result: e.result,
        reason: e.reason,
        source: e.source,
      })),
    );
    setAlertBanner({
      kind: session.status === "COMPLETED" ? "info" : "accepted",
      awb: null,
      resultLabel:
        session.status === "COMPLETED"
          ? "Session completed"
          : "Scanner ready",
      reason: `${session.portalName} (Slot ${session.portalSlot}) — ${session.counts.scannedCount} of ${session.counts.totalProducts} AWBs scanned.`,
      timestampIso: new Date().toISOString(),
    });
  }, []);

  const clearWorkspaceState = useCallback(() => {
    setCameraEnabled(false);
    setActiveSession(null);
    setSelectedPortalSlot(null);
    setTaskCompleteModalOpen(false);
    setTaskOutcomeError(null);
    taskOutcomeReqIdRef.current = null;
    setManifest([]);
    setScanned(new Set());
    setEvents([]);
    setServerCounts(null);
    setQuery("");
    setPendingSyncCount(0);
    setSyncError(null);
    setSessionLoadError(null);
    setAlertBanner({
      kind: "info",
      awb: null,
      resultLabel: "Ready",
      reason: "Step 1: Select an active portal to unlock manifest upload.",
      timestampIso: new Date().toISOString(),
    });
  }, []);

  const refreshOutboxCount = useCallback(async (userId: string) => {
    const pending = await listPendingOutboxEvents(userId);
    setPendingSyncCount(pending.length);
    return pending;
  }, []);

  const flushOutbox = useCallback(
    async (user: AuthUser) => {
      if (flushingRef.current) return;
      flushingRef.current = true;

      try {
        const pending = await listPendingOutboxEvents(user.id);
        setPendingSyncCount(pending.length);
        if (!pending.length) {
          setSyncError(null);
          return;
        }

        // Group pending events by scanSessionId cleanly
        const bySession = new Map<string, typeof pending>();
        for (const item of pending) {
          const list = bySession.get(item.scanSessionId) ?? [];
          list.push(item);
          bySession.set(item.scanSessionId, list);
        }

        for (const [sessionId, group] of bySession) {
          try {
            const res = await api.submitScans(
              sessionId,
              group.map((g) => ({
                clientEventId: g.clientEventId,
                awb: g.awb,
                source: g.source,
                clientCapturedAt: g.clientCapturedAt,
              })),
            );

            await removeOutboxEvents(
              user.id,
              group.map((g) => g.clientEventId),
            );

            if (activeSession?.id === sessionId && res.counts) {
              setServerCounts(res.counts);
              const freshResults = res.results.filter(
                (r) => !r.idempotentReplay,
              );

              if (freshResults.length > 0) {
                const serverByEventId = new Map(
                  freshResults.map((r) => [r.clientEventId, r]),
                );

                setEvents((prev) =>
                  prev.map((ev) => {
                    const confirmed = serverByEventId.get(ev.id);
                    if (!confirmed || confirmed.result === ev.result) {
                      return ev;
                    }
                    return {
                      ...ev,
                      result: confirmed.result,
                      reason: confirmed.reason,
                      timeIso: confirmed.serverRecordedAt,
                    };
                  }),
                );

                // Reconcile optimistic scanned set if server rejected as invalid/unknown
                const invalidatedAwbs = freshResults
                  .filter((r) => {
                    const prior = announcedEventResultsRef.current.get(
                      r.clientEventId,
                    );
                    return (
                      prior === "accepted" &&
                      (r.result === "invalid" || r.result === "unknown")
                    );
                  })
                  .map((r) => r.awb);

                if (invalidatedAwbs.length > 0) {
                  setScanned((prev) => {
                    const next = new Set(prev);
                    for (const awb of invalidatedAwbs) {
                      next.delete(awb);
                    }
                    return next;
                  });
                }

                // Trigger banner + audio ONLY when authoritative server result differs from local announcement
                const mismatched = freshResults.filter((r) => {
                  const prior = announcedEventResultsRef.current.get(
                    r.clientEventId,
                  );
                  return prior !== undefined && prior !== r.result;
                });

                for (const r of freshResults) {
                  announcedEventResultsRef.current.set(
                    r.clientEventId,
                    r.result,
                  );
                }
                if (announcedEventResultsRef.current.size > 200) {
                  const excess = announcedEventResultsRef.current.size - 200;
                  let removed = 0;
                  for (const key of announcedEventResultsRef.current.keys()) {
                    if (removed >= excess) break;
                    announcedEventResultsRef.current.delete(key);
                    removed++;
                  }
                }

                const latestMismatch = mismatched[mismatched.length - 1];
                if (latestMismatch) {
                  const syncReason =
                    latestMismatch.result === "duplicate"
                      ? latestMismatch.reason ||
                        "Confirmed duplicate on server (already scanned in this session)."
                      : latestMismatch.reason;

                  setAlertBanner({
                    kind: latestMismatch.result,
                    awb: latestMismatch.awb,
                    resultLabel: alertLabelForResult(latestMismatch.result),
                    reason: syncReason,
                    timestampIso: latestMismatch.serverRecordedAt,
                  });

                  playScanAudioCue(
                    latestMismatch.result,
                    audioContextRef,
                    voiceAlertsRef.current,
                    {
                      eventId: latestMismatch.clientEventId,
                      dedupeState: speechDedupeRef.current,
                    },
                  );
                }
              }
            }
            setSyncError(null);
          } catch (err) {
            if (err instanceof ApiError && err.status === 401) {
              setAuthUser(null);
              clearWorkspaceState();
              return;
            }
            if (err instanceof ApiError && (err.status === 400 || err.status === 404 || err.status === 409)) {
              // Drop terminal rejected clientEventId payloads so queue never wedges
              await removeOutboxEvents(
                user.id,
                group.map((g) => g.clientEventId),
              );
              setSyncError(err.message);
            } else {
              const msg =
                err instanceof Error ? err.message : "Network sync deferred.";
              await markOutboxRetryError(
                user.id,
                group.map((g) => g.clientEventId),
                msg,
              );
              setSyncError("Offline or server unreachable — scans queued locally.");
            }
          }
        }

        const remaining = await listPendingOutboxEvents(user.id);
        setPendingSyncCount(remaining.length);
      } finally {
        flushingRef.current = false;
      }
    },
    [activeSession?.id, clearWorkspaceState],
  );

  const loadPortalsAndSessions = useCallback(
    async (user: AuthUser) => {
      setLoadingBootstrap(true);
      setBootstrapError(null);
      try {
        const [portalRes, sessionsRes] = await Promise.all([
          api.getPortals(),
          api.listMySessions(),
        ]);
        const sortedPortals = [...portalRes.portals].sort(
          (a, b) => a.slotNumber - b.slotNumber,
        );
        setPortals(sortedPortals);
        setMySessions(sessionsRes.sessions);

        const latestActive = sessionsRes.sessions.find(
          (s) => s.status === "ACTIVE",
        );
        if (latestActive) {
          const detail = await api.getSessionDetail(latestActive.id);
          applyActiveSession(detail.session);
        }

        await refreshOutboxCount(user.id);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setAuthUser(null);
        } else {
          setBootstrapError(
            err instanceof Error
              ? err.message
              : "Failed to load station portals and sessions.",
          );
        }
      } finally {
        setLoadingBootstrap(false);
      }
    },
    [applyActiveSession, refreshOutboxCount],
  );

  // Initial authentication bootstrap
  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const me = await api.getMe();
        if (cancelled) return;
        setAuthUser(me.user);
        setStationTimezone(me.stationTimezone);
        setLegacyBackup(quarantineLegacyLocalStorage());

        const nextView = resolvePermittedView(
          window.location.pathname,
          me.user.role,
        );
        setView(nextView);
        if (window.location.pathname !== pathForView(nextView)) {
          window.history.replaceState(null, "", pathForView(nextView));
        }

        if (!me.user.mustChangePassword) {
          await loadPortalsAndSessions(me.user);
        }
      } catch {
        if (!cancelled) {
          setAuthUser(null);
        }
      } finally {
        if (!cancelled) {
          setAuthChecking(false);
        }
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [loadPortalsAndSessions]);

  // Listen to browser back/forward navigation with strict role gating
  useEffect(() => {
    const onPopState = () => {
      if (!authUser) return;
      const permitted = resolvePermittedView(
        window.location.pathname,
        authUser.role,
      );
      setView(permitted);
      if (window.location.pathname !== pathForView(permitted)) {
        window.history.replaceState(null, "", pathForView(permitted));
      }
      if (permitted !== "scanner") {
        setCameraEnabled(false);
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [authUser]);

  // Outbox background flush loop & online/offline reconnection listeners
  useEffect(() => {
    const onOffline = () => {
      setIsOffline(true);
    };
    const onOnlineStatus = () => {
      setIsOffline(false);
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnlineStatus);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnlineStatus);
    };
  }, []);

  useEffect(() => {
    if (!authUser || authUser.mustChangePassword) return;
    void flushOutbox(authUser);

    const onOnline = () => {
      setIsOffline(false);
      void flushOutbox(authUser);
    };
    const timer = window.setInterval(() => {
      void flushOutbox(authUser);
    }, 10_000);

    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.clearInterval(timer);
    };
  }, [authUser, flushOutbox]);

  // Teardown timers & shared AudioContext
  useEffect(() => {
    return () => {
      for (const entry of revokeTimersRef.current) {
        window.clearTimeout(entry.timerId);
        try {
          URL.revokeObjectURL(entry.url);
        } catch {
          // Ignore URL teardown errors
        }
      }
      revokeTimersRef.current = [];

      const audioContext = audioContextRef.current;
      audioContextRef.current = null;
      if (audioContext && audioContext.state !== "closed") {
        try {
          const closed = audioContext.close();
          if (closed && typeof closed.catch === "function") {
            void closed.catch(() => {});
          }
        } catch {
          // Ignore audio teardown errors
        }
      }
    };
  }, []);

  const navigateTo = (nextView: AppView) => {
    if (!authUser) return;
    const permitted = resolvePermittedView(pathForView(nextView), authUser.role);
    if (permitted !== "scanner") {
      setCameraEnabled(false);
    }
    setView(permitted);
    if (window.location.pathname !== pathForView(permitted)) {
      window.history.pushState(null, "", pathForView(permitted));
    }
  };

  const handleAuthenticated = async (user: AuthUser, tz: string) => {
    setAuthUser(user);
    setStationTimezone(tz);
    setLegacyBackup(quarantineLegacyLocalStorage());
    const initialView = resolvePermittedView(window.location.pathname, user.role);
    setView(initialView);
    window.history.replaceState(null, "", pathForView(initialView));
    if (!user.mustChangePassword) {
      await loadPortalsAndSessions(user);
    }
  };

  const handleLogout = async () => {
    if (authUser) {
      await flushOutbox(authUser);
      const stillPending = await listPendingOutboxEvents(authUser.id);
      if (stillPending.length > 0) {
        const proceed = window.confirm(
          `${stillPending.length} scan event(s) are still pending offline sync under ${authUser.userId}. They will stay isolated for ${authUser.userId} on this device and will NOT upload under another user's login. Sign out anyway?`,
        );
        if (!proceed) return;
      }
    }

    setCameraEnabled(false);
    clearWorkspaceState();
    try {
      await api.logout();
    } catch {
      // Even if network fails, clear client authenticated state cleanly.
    }
    setAuthUser(null);
    setView("scanner");
  };

  const processScan = (rawCode: string, source: ScanSource) => {
    if (!authUser || !activeSession) return;
    if (activeSession.status !== "ACTIVE") {
      setAlertBanner({
        kind: "error",
        awb: null,
        resultLabel: "Session closed",
        reason: "Completed sessions cannot accept new scans.",
        timestampIso: new Date().toISOString(),
      });
      return;
    }

    const code = cleanCode(rawCode);
    if (!code) return;

    const nowIso = new Date().toISOString();
    const clientEventId = crypto.randomUUID();

    let result: ScanResultType;
    let reason: string;
    let label: string;

    if (!isValidAwb(code)) {
      result = "invalid";
      reason = "Invalid AWB characters (letters A-Z and digits 0-9 only).";
      label = "INVALID BARCODE";
    } else if (!manifestSet.has(code)) {
      result = "unknown";
      reason = "AWB not found in active portal manifest.";
      label = "UNKNOWN AWB";
    } else if (scanned.has(code)) {
      result = "duplicate";
      reason = "Duplicate scan rejected — parcel already counted.";
      label = "DUPLICATE SCAN";
    } else {
      result = "accepted";
      reason = `Scanned at ${activeSession.portalName} (${source.toUpperCase()}).`;
      label = "ACCEPTED";
      setScanned((prev) => new Set(prev).add(code));
    }

    setEvents((prev) =>
      [
        {
          id: clientEventId,
          code,
          timeIso: nowIso,
          result,
          reason,
          source,
        },
        ...prev,
      ].slice(0, 100),
    );

    setAlertBanner({
      kind: result,
      awb: code,
      resultLabel: label,
      reason,
      timestampIso: nowIso,
    });

    announcedEventResultsRef.current.set(clientEventId, result);
    if (announcedEventResultsRef.current.size > 200) {
      const oldest = announcedEventResultsRef.current.keys().next().value;
      if (oldest) announcedEventResultsRef.current.delete(oldest);
    }

    playScanAudioCue(result, audioContextRef, voiceAlerts, {
      eventId: clientEventId,
      dedupeState: speechDedupeRef.current,
    });

    setPendingSyncCount((c) => c + 1);
    void enqueueOutboxEvent({
      clientEventId,
      userId: authUser.id,
      scanSessionId: activeSession.id,
      awb: code,
      source,
      clientCapturedAt: nowIso,
      attempts: 0,
      lastError: null,
    }).then(() => {
      void flushOutbox(authUser);
    });
  };

  processorRef.current = processScan;

  const onHidScan = useCallback((code: string) => {
    processorRef.current(code, "hid");
  }, []);

  const onCameraScan = useCallback((code: string) => {
    processorRef.current(code, "camera");
  }, []);

  useBarcodeScanner({
    enabled: Boolean(
      authUser &&
        !authUser.mustChangePassword &&
        view === "scanner" &&
        activeSession?.status === "ACTIVE" &&
        manifest.length > 0 &&
        !editingText,
    ),
    onScan: onHidScan,
    minLength: 5,
  });

  const camera = useBarcodeCamera({
    enabled: Boolean(
      authUser &&
        !authUser.mustChangePassword &&
        view === "scanner" &&
        cameraEnabled &&
        activeSession?.status === "ACTIVE" &&
        manifest.length > 0,
    ),
    onScan: onCameraScan,
    readers: ["code_128_reader", "ean_reader"],
  });

  const handleFile = async (file?: File) => {
    if (!file || !authUser) return;
    if (activeSession !== null) {
      setAlertBanner({
        kind: "error",
        awb: null,
        resultLabel: "Manifest locked",
        reason:
          "Only one immutable manifest is permitted per scanning task. Start a new task session to upload another manifest.",
        timestampIso: new Date().toISOString(),
      });
      return;
    }
    if (selectedPortalSlot === null) {
      setAlertBanner({
        kind: "error",
        awb: null,
        resultLabel: "Portal required",
        reason: "Select an active portal slot before uploading a manifest.",
        timestampIso: new Date().toISOString(),
      });
      return;
    }
    const chosenPortal = portals.find((p) => p.slotNumber === selectedPortalSlot);
    if (!chosenPortal?.isActive) {
      setAlertBanner({
        kind: "error",
        awb: null,
        resultLabel: "Inactive portal",
        reason: "Selected portal is inactive. Only active portals accept uploads.",
        timestampIso: new Date().toISOString(),
      });
      return;
    }

    setBusy(true);
    try {
      // Fast local structural check before network upload
      await readManifest(file);
      const uploaded = await api.uploadManifest(selectedPortalSlot, file);

      const sessionObj: ActiveScanSessionDto = {
        id: uploaded.session.id,
        manifestId: uploaded.manifest.id,
        portalSlot: uploaded.session.portalSlot,
        portalName: uploaded.session.portalName,
        portalCode: uploaded.session.portalCode,
        reportDate: uploaded.session.reportDate,
        status: uploaded.session.status,
        fileName: uploaded.manifest.fileName,
        manifestDuplicatesIgnored: uploaded.manifest.duplicatesIgnored,
        manifestInvalidIgnored: uploaded.manifest.invalidIgnored,
        counts: uploaded.session.counts,
        latestTaskOutcome: null,
        latestTaskReason: null,
        latestTaskRemarks: null,
        latestTaskRecordedAt: null,
        latestTaskByUserId: null,
        latestTaskByDisplayName: null,
        taskEvents: [],
        manifestAwbs: uploaded.session.awbs,
        scannedAwbs: [],
        recentEvents: [],
      };

      setCameraEnabled(false);
      applyActiveSession(sessionObj);
      setQuery("");
      setAlertBanner({
        kind: "accepted",
        awb: null,
        resultLabel: "Manifest ready",
        reason: `${uploaded.manifest.totalAwbs.toLocaleString()} unique AWBs loaded for ${uploaded.session.portalName}. Scanner is ready.`,
        timestampIso: uploaded.manifest.uploadedAt,
      });

      const listRes = await api.listMySessions();
      setMySessions(listRes.sessions);
    } catch (err) {
      setAlertBanner({
        kind: "error",
        awb: null,
        resultLabel: "Upload failed",
        reason:
          err instanceof Error ? err.message : "Manifest upload failed.",
        timestampIso: new Date().toISOString(),
      });
    } finally {
      setBusy(false);
      if (fileRef.current) {
        fileRef.current.value = "";
      }
    }
  };

  const openTaskCompleteModal = () => {
    if (activeSession?.status !== "ACTIVE") return;
    taskOutcomeReqIdRef.current = crypto.randomUUID();
    setTaskOutcomeError(null);
    setTaskCompleteModalOpen(true);
  };

  const handleCloseTaskCompleteModal = () => {
    if (taskOutcomeSubmitting) return;
    setTaskCompleteModalOpen(false);
    setTaskOutcomeError(null);
    taskOutcomeReqIdRef.current = null;
  };

  const handleSubmitTaskCompletion = async (payload: {
    reason: string;
    remarks: string;
  }) => {
    if (!authUser || !activeSession || taskOutcomeSubmitting) return;
    const trimmedReason = payload.reason.trim();
    const trimmedRemarks = payload.remarks.trim();
    if (!trimmedReason) {
      setTaskOutcomeError("Reason is required before submission.");
      return;
    }

    setTaskOutcomeSubmitting(true);
    setTaskOutcomeError(null);
    setBusy(true);
    try {
      await flushOutbox(authUser);
      const pending = await listPendingOutboxEvents(
        authUser.id,
        activeSession.id,
      );
      if (pending.length > 0) {
        setTaskOutcomeError(
          `${pending.length} scanned event(s) are still unsynchronized. Reconnect and sync before completing task.`,
        );
        return;
      }

      const clientRequestId =
        taskOutcomeReqIdRef.current ?? crypto.randomUUID();
      taskOutcomeReqIdRef.current = clientRequestId;

      const res = await workflowApi.submitTaskCompletion(activeSession.id, {
        reason: trimmedReason,
        remarks: trimmedRemarks,
        clientRequestId,
      });

      setCameraEnabled(false);
      setActiveSession((prev) =>
        prev
          ? {
              ...prev,
              status: "COMPLETED",
              counts: res.counts,
              latestTaskOutcome: "COMPLETED",
              latestTaskReason: res.taskEvent.reason,
              latestTaskRemarks: res.taskEvent.remarks ?? "",
              latestTaskRecordedAt: res.taskEvent.recordedAt,
              latestTaskByUserId: res.taskEvent.actorUserId,
              latestTaskByDisplayName:
                res.taskEvent.actorDisplayName ?? authUser.displayName,
              taskEvents: [res.taskEvent, ...(prev.taskEvents ?? [])],
            }
          : null,
      );
      setServerCounts(res.counts);
      setTaskCompleteModalOpen(false);
      setTaskOutcomeError(null);
      taskOutcomeReqIdRef.current = null;

      setAlertBanner({
        kind: "accepted",
        awb: null,
        resultLabel: "Task completed",
        reason: `Task completed (${res.counts.scannedCount} scanned, ${res.counts.pendingCount} pending). Reason: ${res.taskEvent.reason}`,
        timestampIso: res.taskEvent.recordedAt,
      });

      const listRes = await api.listMySessions();
      setMySessions(listRes.sessions);
    } catch (err) {
      setTaskOutcomeError(
        err instanceof Error ? err.message : "Could not complete task.",
      );
    } finally {
      setTaskOutcomeSubmitting(false);
      setBusy(false);
    }
  };

  const exportCsv = async (
    exportType: "MISSING_CSV" | "FULL_SESSION_CSV" = "MISSING_CSV",
    sessionIdOverride?: string,
  ) => {
    const targetSessionId = sessionIdOverride ?? activeSession?.id;
    if (!authUser || !targetSessionId) return;
    let url: string | null = null;
    let anchor: HTMLAnchorElement | null = null;
    setExportingType(exportType);

    try {
      await flushOutbox(authUser);
      const pending = await listPendingOutboxEvents(
        authUser.id,
        targetSessionId,
      );
      if (pending.length > 0) {
        const msg = `${pending.length} local scan(s) are not yet confirmed on the server; reconnect before final export.`;
        setSessionLoadError(sessionIdOverride ? msg : null);
        setAlertBanner({
          kind: "duplicate",
          awb: null,
          resultLabel: "Pending events",
          reason: msg,
          timestampIso: new Date().toISOString(),
        });
        return;
      }

      const exported = await api.createExport(targetSessionId, exportType);
      const blob = new Blob([exported.csv], {
        type: "text/csv;charset=utf-8;",
      });

      url = URL.createObjectURL(blob);
      anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = exported.fileName;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();

      setSessionLoadError(null);
      setAlertBanner({
        kind: "accepted",
        awb: null,
        resultLabel: "CSV exported",
        reason: `Exported ${exported.rowCount} row(s) cleanly and recorded export audit log.`,
        timestampIso: exported.exportedAt,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Unable to export CSV.";
      if (sessionIdOverride) {
        setSessionLoadError(msg);
      }
      setAlertBanner({
        kind: "error",
        awb: null,
        resultLabel: "Export failed",
        reason: msg,
        timestampIso: new Date().toISOString(),
      });
    } finally {
      setExportingType(null);
      if (anchor?.parentNode) {
        anchor.parentNode.removeChild(anchor);
      }
      if (url) {
        const objectUrl = url;
        const timerId = window.setTimeout(() => {
          revokeTimersRef.current = revokeTimersRef.current.filter(
            (entry) => entry.timerId !== timerId,
          );
          try {
            URL.revokeObjectURL(objectUrl);
          } catch {
            // Ignore cleanup errors
          }
        }, 1000);
        revokeTimersRef.current.push({ timerId, url: objectUrl });
      }
    }
  };

  const handleManualSyncNow = async () => {
    if (!authUser) return;
    setSyncingNow(true);
    try {
      await flushOutbox(authUser);
    } finally {
      setSyncingNow(false);
    }
  };

  const handleOpenSessionById = async (sessionId: string): Promise<boolean> => {
    setLoadingSessionId(sessionId);
    setSessionLoadError(null);
    try {
      const detail = await api.getSessionDetail(sessionId);
      setCameraEnabled(false);
      applyActiveSession(detail.session);
      setQuery("");
      return true;
    } catch (err) {
      setSessionLoadError(
        err instanceof Error ? err.message : "Failed to load scan session.",
      );
      return false;
    } finally {
      setLoadingSessionId(null);
    }
  };

  const handleRefreshMySessions = async () => {
    setRefreshingSessions(true);
    setSessionLoadError(null);
    try {
      const res = await api.listMySessions();
      setMySessions(res.sessions);
    } catch (err) {
      setSessionLoadError(
        err instanceof Error ? err.message : "Failed to refresh session history.",
      );
    } finally {
      setRefreshingSessions(false);
    }
  };

  const handleStartNewSession = () => {
    if (
      activeSession?.status === "ACTIVE" &&
      !window.confirm(
        "Leave current active session view? Server records remain saved.",
      )
    ) {
      return;
    }
    clearWorkspaceState();
  };

  const missing = useMemo(
    () => manifest.filter((awb) => !scanned.has(awb)),
    [manifest, scanned],
  );

  const scannedCount =
    pendingSyncCount > 0 || serverCounts === null
      ? Math.max(serverCounts?.scannedCount ?? 0, scanned.size)
      : serverCounts.scannedCount;
  const totalProducts = serverCounts?.totalProducts ?? manifest.length;
  const pendingCount = Math.max(0, totalProducts - scannedCount);
  const progress = totalProducts ? (scannedCount / totalProducts) * 100 : 0;

  const filteredMissing = useMemo(() => {
    const search = query.trim().toUpperCase();
    return missing.filter((awb) => awb.includes(search));
  }, [missing, query]);

  const isInsecureOrigin =
    typeof window !== "undefined" && window.isSecureContext === false;

  const isCameraApiMissing =
    typeof window !== "undefined" &&
    window.isSecureContext === true &&
    (typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia);

  const cameraStatusCopy = getCameraStatusCopy(
    camera.status,
    isInsecureOrigin,
    isCameraApiMissing,
  );

  if (authChecking) {
    return (
      <div className="login-shell">
        <div className="login-card" role="status" aria-live="polite">
          <div className="login-brand" style={{ marginBottom: 0 }}>
            <div className="login-brand-mark">
              <ScanBarcode size={22} />
            </div>
            <div>
              <h1>ArabianScanner</h1>
              <span>VERIFYING SESSION…</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!authUser) {
    return <LoginScreen onAuthenticated={handleAuthenticated} />;
  }

  if (authUser.mustChangePassword) {
    return (
      <ForcePasswordChangeModal
        user={authUser}
        onChanged={(updated) => {
          setAuthUser(updated);
          void loadPortalsAndSessions(updated);
        }}
        onLogout={() => void handleLogout()}
      />
    );
  }

  const canAdmin = authUser.role === "ADMIN" || authUser.role === "DEVELOPER";
  const canDev = authUser.role === "DEVELOPER";

  if (view === "admin" && canAdmin) {
    return (
      <div className="app-shell">
        <Suspense
          fallback={
            <div className="admin-rki-content">
              <div className="admin-rki-card">Loading Admin Operations Dashboard…</div>
            </div>
          }
        >
          <AdminDashboard
            currentUser={authUser}
            stationTimezone={stationTimezone}
            legacyBackup={legacyBackup}
            onLegacyCleared={() => setLegacyBackup(null)}
            onPortalsChanged={() => void loadPortalsAndSessions(authUser)}
            pendingSyncCount={pendingSyncCount}
            canDev={canDev}
            onNavigateView={navigateTo}
            onLogout={() => void handleLogout()}
          />
        </Suspense>
      </div>
    );
  }

  if (view === "scanner") {
    return (
      <UserDashboard
        authUser={authUser}
        stationTimezone={stationTimezone}
        canAdmin={canAdmin}
        canDev={canDev}
        portals={portals}
        selectedPortalSlot={selectedPortalSlot}
        mySessions={mySessions}
        activeSession={activeSession}
        alertBanner={alertBanner}
        pendingSyncCount={pendingSyncCount}
        syncError={syncError}
        isOffline={isOffline}
        syncingNow={syncingNow}
        loadingBootstrap={loadingBootstrap}
        bootstrapError={bootstrapError}
        loadingSessionId={loadingSessionId}
        sessionLoadError={sessionLoadError}
        refreshingSessions={refreshingSessions}
        busy={busy}
        exportingType={exportingType}
        voiceAlerts={voiceAlerts}
        cameraEnabled={cameraEnabled}
        cameraStatus={camera.status}
        cameraContainerRef={camera.containerRef}
        cameraScanArea={camera.scanArea}
        cameraStatusCopy={cameraStatusCopy}
        editingText={editingText}
        events={events}
        missing={missing}
        filteredMissing={filteredMissing}
        manifestCount={manifest.length}
        scannedCount={scannedCount}
        totalProducts={totalProducts}
        pendingCount={pendingCount}
        progress={progress}
        query={query}
        fileRef={fileRef}
        taskCompleteModalOpen={taskCompleteModalOpen}
        taskOutcomeError={taskOutcomeError}
        taskOutcomeSubmitting={taskOutcomeSubmitting}
        onEditingTextChange={setEditingText}
        onNavigateView={navigateTo}
        onSelectPortal={(slotNumber) => {
          if (activeSession !== null) return;
          const target = portals.find((p) => p.slotNumber === slotNumber);
          if (!target?.isActive) return;
          setSelectedPortalSlot(slotNumber);
        }}
        onImportClick={() => {
          if (activeSession !== null || selectedPortalSlot === null) return;
          unlockAudioPlayback(audioContextRef);
          fileRef.current?.click();
        }}
        onFileSelected={(file) => void handleFile(file)}
        onRetryBootstrap={() => void loadPortalsAndSessions(authUser)}
        onToggleVoiceAlerts={() =>
          setVoiceAlerts((prev) => {
            const next = !prev;
            if (next) {
              unlockAudioPlayback(audioContextRef);
            } else {
              cancelVoiceAnnouncement();
            }
            return next;
          })
        }
        onToggleCamera={() =>
          setCameraEnabled((previous) => {
            const next = !previous;
            if (next) {
              unlockAudioPlayback(audioContextRef);
            }
            return next;
          })
        }
        onSyncNow={() => void handleManualSyncNow()}
        onOpenTaskCompleteModal={openTaskCompleteModal}
        onCloseTaskCompleteModal={handleCloseTaskCompleteModal}
        onSubmitTaskCompletion={(payload) =>
          void handleSubmitTaskCompletion(payload)
        }
        onExportCsv={(exportType, sessionIdOverride) =>
          void exportCsv(exportType, sessionIdOverride)
        }
        onStartNewSession={handleStartNewSession}
        onChangeQuery={setQuery}
        onOpenSession={(sessionId) => handleOpenSessionById(sessionId)}
        onRefreshSessions={() => void handleRefreshMySessions()}
        onLogout={() => void handleLogout()}
      />
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <ScanBarcode size={23} />
          </div>
          <div>
            <strong>ArabianScanner</strong>
            <span>FIVE-PORTAL TERMINAL</span>
          </div>
        </div>

        <div className="side-label">WORKSPACE</div>

        <button
          type="button"
          className="nav-item nav-button"
          onClick={() => navigateTo("scanner")}
        >
          <Activity size={17} aria-hidden="true" /> AWB Scanner
        </button>

        {canAdmin && (
          <button
            type="button"
            className="nav-item nav-button"
            onClick={() => navigateTo("admin")}
          >
            <Layers size={17} aria-hidden="true" /> Admin Reports
          </button>
        )}

        {canDev && (
          <button
            type="button"
            className={`nav-item nav-button ${view === "developer" ? "active" : ""}`}
            onClick={() => navigateTo("developer")}
          >
            <Cpu size={17} aria-hidden="true" /> Developer Diagnostics
          </button>
        )}

        <div className="side-bottom">
          <div className="secure-note">
            <ShieldCheck size={17} />
            <span>
              Signed in: <b>{authUser.userId}</b>
              <br />
              Role: <b>{authUser.role}</b> · {stationTimezone}
            </span>
          </div>

          <button
            type="button"
            className="button button-outline"
            style={{ width: "100%", marginBottom: "10px" }}
            onClick={() => void handleLogout()}
          >
            <LogOut size={14} aria-hidden="true" /> Sign out
          </button>

          <span className="version">ARABIAN SCANNER · 1.0</span>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div>
            <div className="eyebrow">DEVELOPER / DIAGNOSTICS</div>
            <h1>Developer System Console</h1>

            <div className="mobile-nav-bar">
              <button
                type="button"
                className="tab-btn"
                onClick={() => navigateTo("scanner")}
              >
                Scanner
              </button>
              {canAdmin && (
                <button
                  type="button"
                  className="tab-btn"
                  onClick={() => navigateTo("admin")}
                >
                  Admin
                </button>
              )}
              {canDev && (
                <button
                  type="button"
                  className={`tab-btn ${view === "developer" ? "active" : ""}`}
                  onClick={() => navigateTo("developer")}
                >
                  Developer
                </button>
              )}
            </div>
          </div>

          <div className="user-chip">
            <span
              className={`sync-pill ${pendingSyncCount > 0 || syncError ? "pending" : ""}`}
              role="status"
              aria-label="Sync status"
            >
              <RefreshCw size={12} aria-hidden="true" />
              {pendingSyncCount > 0
                ? `Pending sync: ${pendingSyncCount}`
                : syncError
                  ? "Sync attention"
                  : "Synced"}
            </span>

            <span
              className={`role-badge ${
                authUser.role === "ADMIN"
                  ? "admin"
                  : authUser.role === "DEVELOPER"
                    ? "developer"
                    : ""
              }`}
            >
              {authUser.userId} · {authUser.role}
            </span>

            <button
              type="button"
              className="button button-outline"
              onClick={() => void handleLogout()}
            >
              <LogOut size={14} aria-hidden="true" /> Logout
            </button>
          </div>
        </header>

        <div style={{ paddingTop: "20px" }}>
          <Suspense
            fallback={
              <div className="panel">Loading Developer console…</div>
            }
          >
            <DeveloperDashboard
              stationTimezone={stationTimezone}
              onTimezoneUpdated={(nextTz) => setStationTimezone(nextTz)}
            />
          </Suspense>
        </div>
      </main>
    </div>
  );
}
