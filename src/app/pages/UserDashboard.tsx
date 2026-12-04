import {
  Activity,
  Cpu,
  History,
  Layers,
  ListChecks,
  LogOut,
  RefreshCw,
  ScanBarcode,
  ShieldCheck,
} from "lucide-react";
import { type RefObject, useState } from "react";
import type { BarcodeCameraStatus, ScanArea } from "../../use-barcode-camera";
import type { ScanAlertBanner } from "../alerts";
import type {
  ActiveScanSessionDto,
  AuthUser,
  PortalDto,
  UserSessionSummaryDto,
} from "../auth/types";
import { UserPortalSetupCard } from "../components/user/UserPortalSetupCard";
import {
  UserReconciliationPanel,
  type UserUiScanEvent,
} from "../components/user/UserReconciliationPanel";
import { UserScannerPanel } from "../components/user/UserScannerPanel";
import { UserSessionsPanel } from "../components/user/UserSessionsPanel";
import { UserTaskOutcomeModal } from "../components/user/UserTaskOutcomeModal";

export type UserBoardSection = "scan" | "awbs" | "sessions";

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  if (target instanceof HTMLInputElement) {
    return (
      target.type !== "file" &&
      target.type !== "checkbox" &&
      target.type !== "radio" &&
      target.type !== "button" &&
      target.type !== "submit" &&
      !target.disabled &&
      !target.readOnly
    );
  }

  return (
    (target instanceof HTMLTextAreaElement &&
      !target.disabled &&
      !target.readOnly) ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  );
}

interface UserDashboardProps {
  authUser: AuthUser;
  stationTimezone: string;
  canAdmin: boolean;
  canDev: boolean;
  portals: PortalDto[];
  selectedPortalSlot: number | null;
  mySessions: UserSessionSummaryDto[];
  activeSession: ActiveScanSessionDto | null;
  alertBanner: ScanAlertBanner;
  pendingSyncCount: number;
  syncError: string | null;
  isOffline: boolean;
  syncingNow: boolean;
  loadingBootstrap: boolean;
  bootstrapError: string | null;
  loadingSessionId: string | null;
  sessionLoadError: string | null;
  refreshingSessions: boolean;
  busy: boolean;
  exportingType: "MISSING_CSV" | "FULL_SESSION_CSV" | null;
  voiceAlerts: boolean;
  cameraEnabled: boolean;
  cameraStatus: BarcodeCameraStatus;
  cameraContainerRef: RefObject<HTMLDivElement | null>;
  cameraScanArea: ScanArea;
  cameraStatusCopy: { title: string; detail: string };
  editingText: boolean;
  events: UserUiScanEvent[];
  missing: string[];
  filteredMissing: string[];
  manifestCount: number;
  scannedCount: number;
  totalProducts: number;
  pendingCount: number;
  progress: number;
  query: string;
  fileRef: RefObject<HTMLInputElement | null>;
  onEditingTextChange: (editing: boolean) => void;
  onNavigateView: (nextView: "scanner" | "admin" | "developer") => void;
  onSelectPortal: (slotNumber: number) => void;
  onImportClick: () => void;
  onFileSelected: (file?: File) => void;
  onRetryBootstrap: () => void;
  onToggleVoiceAlerts: () => void;
  onToggleCamera: () => void;
  onSyncNow: () => void;
  taskCompleteModalOpen: boolean;
  taskOutcomeError: string | null;
  taskOutcomeSubmitting: boolean;
  onOpenTaskCompleteModal: () => void;
  onCloseTaskCompleteModal: () => void;
  onSubmitTaskCompletion: (payload: { reason: string; remarks: string }) => void;
  onExportCsv: (
    exportType: "MISSING_CSV" | "FULL_SESSION_CSV",
    sessionIdOverride?: string,
  ) => void;
  onStartNewSession: () => void;
  onChangeQuery: (value: string) => void;
  onOpenSession: (sessionId: string) => Promise<boolean>;
  onRefreshSessions: () => void;
  onLogout: () => void;
}

export function UserDashboard({
  authUser,
  stationTimezone,
  canAdmin,
  canDev,
  portals,
  selectedPortalSlot,
  mySessions,
  activeSession,
  alertBanner,
  pendingSyncCount,
  syncError,
  isOffline,
  syncingNow,
  loadingBootstrap,
  bootstrapError,
  loadingSessionId,
  sessionLoadError,
  refreshingSessions,
  busy,
  exportingType,
  voiceAlerts,
  cameraEnabled,
  cameraStatus,
  cameraContainerRef,
  cameraScanArea,
  cameraStatusCopy,
  editingText,
  events,
  missing,
  filteredMissing,
  manifestCount,
  scannedCount,
  totalProducts,
  pendingCount,
  progress,
  query,
  fileRef,
  onEditingTextChange,
  onNavigateView,
  onSelectPortal,
  onImportClick,
  onFileSelected,
  onRetryBootstrap,
  onToggleVoiceAlerts,
  onToggleCamera,
  onSyncNow,
  taskCompleteModalOpen,
  taskOutcomeError,
  taskOutcomeSubmitting,
  onOpenTaskCompleteModal,
  onCloseTaskCompleteModal,
  onSubmitTaskCompletion,
  onExportCsv,
  onStartNewSession,
  onChangeQuery,
  onOpenSession,
  onRefreshSessions,
  onLogout,
}: UserDashboardProps) {
  const [boardTab, setBoardTab] = useState<UserBoardSection>("scan");

  const inSessionsView = boardTab === "sessions";
  const inAwbsMobileTab = boardTab === "awbs";

  const step1State: "completed" | "current" =
    activeSession || selectedPortalSlot !== null ? "completed" : "current";
  const step2State: "completed" | "current" | "locked" = activeSession
    ? "completed"
    : selectedPortalSlot !== null
      ? "current"
      : "locked";
  const step3State: "completed" | "current" | "locked" = !activeSession
    ? "locked"
    : activeSession.status === "COMPLETED"
      ? "completed"
      : "current";
  const step4State: "completed" | "current" | "locked" = !activeSession
    ? "locked"
    : activeSession.status === "COMPLETED"
      ? "completed"
      : "current";

  const steps: Array<{
    num: number;
    label: string;
    detail: string;
    state: "completed" | "current" | "locked";
  }> = [
    {
      num: 1,
      label: "Select Portal",
      detail: activeSession
        ? `Slot ${activeSession.portalSlot} (${activeSession.portalName})`
        : selectedPortalSlot !== null
          ? `Slot ${selectedPortalSlot} selected`
          : "Mandatory first step",
      state: step1State,
    },
    {
      num: 2,
      label: "Upload Manifest",
      detail: activeSession
        ? `${activeSession.fileName} (locked)`
        : selectedPortalSlot !== null
          ? "1 file allowed"
          : "Locked until portal selected",
      state: step2State,
    },
    {
      num: 3,
      label: "Start Scanning",
      detail: !activeSession
        ? "Locked until upload"
        : activeSession.status === "COMPLETED"
          ? `${scannedCount}/${totalProducts} finalized`
          : `Active (${scannedCount}/${totalProducts})`,
      state: step3State,
    },
    {
      num: 4,
      label: "Task Complete",
      detail:
        activeSession?.status === "COMPLETED"
          ? "Completed"
          : activeSession
            ? "Submit completion form"
            : "Locked until scanning",
      state: step4State,
    },
  ];

  const handleOpenSessionAndReturn = async (sessionId: string) => {
    const opened = await onOpenSession(sessionId);
    if (opened) {
      setBoardTab("scan");
    }
  };

  return (
    <div
      className="user-ops-shell"
      onFocusCapture={(event) =>
        onEditingTextChange(isEditableTarget(event.target))
      }
      onBlurCapture={(event) =>
        onEditingTextChange(isEditableTarget(event.relatedTarget))
      }
    >
      <aside className="user-ops-sidebar" aria-label="Scanner navigation">
        <div className="user-ops-brand">
          <div className="user-ops-brand-mark">
            <ScanBarcode size={22} aria-hidden="true" />
          </div>
          <div>
            <strong>ArabianScanner</strong>
            <span>FIVE-PORTAL TERMINAL</span>
          </div>
        </div>

        <div className="user-ops-nav-label-section">Operations</div>

        <nav className="user-ops-nav" aria-label="Station sections">
          <button
            type="button"
            className={`user-ops-nav-btn ${boardTab === "scan" ? "active" : ""}`}
            aria-current={boardTab === "scan" ? "page" : undefined}
            onClick={() => setBoardTab("scan")}
          >
            <Activity size={18} aria-hidden="true" />
            <span>Scan</span>
          </button>

          <button
            type="button"
            className={`user-ops-nav-btn user-ops-nav-btn-mobile-only ${boardTab === "awbs" ? "active" : ""}`}
            aria-current={boardTab === "awbs" ? "page" : undefined}
            onClick={() => setBoardTab("awbs")}
          >
            <ListChecks size={18} aria-hidden="true" />
            <span>
              AWBs &amp; Log{" "}
              {missing.length > 0 && (
                <span className="user-ops-nav-badge">{missing.length}</span>
              )}
            </span>
          </button>

          <button
            type="button"
            className={`user-ops-nav-btn ${boardTab === "sessions" ? "active" : ""}`}
            aria-current={boardTab === "sessions" ? "page" : undefined}
            onClick={() => setBoardTab("sessions")}
          >
            <History size={18} aria-hidden="true" />
            <span>
              Sessions{" "}
              {mySessions.length > 0 && (
                <span className="user-ops-nav-badge">{mySessions.length}</span>
              )}
            </span>
          </button>

          {canAdmin && (
            <button
              type="button"
              className="user-ops-nav-btn user-ops-nav-btn-desktop-only"
              onClick={() => onNavigateView("admin")}
            >
              <Layers size={18} aria-hidden="true" />
              <span>Admin Reports</span>
            </button>
          )}

          {canDev && (
            <button
              type="button"
              className="user-ops-nav-btn user-ops-nav-btn-desktop-only"
              onClick={() => onNavigateView("developer")}
            >
              <Cpu size={18} aria-hidden="true" />
              <span>Developer Diagnostics</span>
            </button>
          )}
        </nav>

        <div className="user-ops-sidebar-footer">
          <div style={{ display: "flex", gap: "8px", alignItems: "flex-start" }}>
            <ShieldCheck
              size={18}
              style={{ color: "#5eead4", flexShrink: 0 }}
              aria-hidden="true"
            />
            <span>
              Signed in: <b>{authUser.userId}</b>
              <br />
              Role: <b>{authUser.role}</b> · {stationTimezone}
            </span>
          </div>

          <button
            type="button"
            className="user-ops-btn user-ops-btn-outline"
            style={{ width: "100%" }}
            onClick={onLogout}
          >
            <LogOut size={15} aria-hidden="true" /> Sign out
          </button>
        </div>
      </aside>

      <div className="user-ops-workspace">
        <header className="user-ops-topbar">
          <div className="user-ops-topbar-id">
            <div className="user-ops-mobile-mark">
              <ScanBarcode size={20} aria-hidden="true" />
            </div>
            <div className="user-ops-topbar-title">
              <span className="user-ops-eyebrow">
                Operations / Scanning · {stationTimezone}
              </span>
              <h1>AWB Reconciliation</h1>
            </div>
          </div>

          <div className="user-ops-topbar-actions">
            {(canAdmin || canDev) && (
              <div
                className="mobile-nav-bar"
                style={{ paddingTop: 0, width: "auto" }}
              >
                {canAdmin && (
                  <button
                    type="button"
                    className="user-ops-btn user-ops-btn-outline"
                    onClick={() => onNavigateView("admin")}
                  >
                    Admin
                  </button>
                )}
                {canDev && (
                  <button
                    type="button"
                    className="user-ops-btn user-ops-btn-outline"
                    onClick={() => onNavigateView("developer")}
                  >
                    Developer
                  </button>
                )}
              </div>
            )}

            <span
              className={`user-ops-pill ${
                isOffline
                  ? "offline"
                  : pendingSyncCount > 0 || syncError
                    ? "pending"
                    : "ok"
              }`}
              role="status"
              aria-label="Sync status"
            >
              <RefreshCw size={13} aria-hidden="true" />
              {isOffline
                ? `Offline${pendingSyncCount > 0 ? ` (${pendingSyncCount})` : ""}`
                : pendingSyncCount > 0
                  ? `Pending sync: ${pendingSyncCount}`
                  : syncError
                    ? "Sync attention"
                    : "Synced"}
            </span>

            {(pendingSyncCount > 0 || syncError) && !isOffline && (
              <button
                type="button"
                className="user-ops-btn user-ops-btn-outline"
                onClick={onSyncNow}
                disabled={syncingNow}
              >
                <RefreshCw size={14} aria-hidden="true" />
                {syncingNow ? "Syncing..." : "Sync now"}
              </button>
            )}

            <span className="user-ops-pill muted user-ops-identity-desktop">
              {authUser.userId} · {authUser.role}
            </span>

            <button
              type="button"
              className="user-ops-btn user-ops-btn-outline"
              onClick={onLogout}
            >
              <LogOut size={15} aria-hidden="true" /> Logout
            </button>
          </div>
        </header>

        <main className="user-ops-content">
          {inSessionsView ? (
            <UserSessionsPanel
              sessions={mySessions}
              activeSessionId={activeSession?.id ?? null}
              stationTimezone={stationTimezone}
              loadingSessionId={loadingSessionId}
              sessionLoadError={sessionLoadError}
              refreshingSessions={refreshingSessions}
              onRefreshSessions={onRefreshSessions}
              onOpenSession={(sid) => void handleOpenSessionAndReturn(sid)}
              onExportSessionCsv={(sid, exportType) =>
                onExportCsv(exportType, sid)
              }
              onBackToScan={() => setBoardTab("scan")}
            />
          ) : (
            <>
              <nav
                className="user-ops-stepper"
                aria-label="Scanning workflow steps"
              >
                {steps.map((step) => (
                  <div
                    key={step.num}
                    className={`user-ops-step is-${step.state}`}
                    aria-current={step.state === "current" ? "step" : undefined}
                  >
                    <span className="user-ops-step-num" aria-hidden="true">
                      {step.state === "completed" ? "✓" : step.num}
                    </span>
                    <div className="user-ops-step-copy">
                      <strong>
                        Step {step.num}: {step.label}
                      </strong>
                      <span>{step.detail}</span>
                    </div>
                  </div>
                ))}
              </nav>

              <div
                className={`user-ops-pane ${inAwbsMobileTab ? "is-mobile-hidden" : ""}`}
              >
                <UserPortalSetupCard
                  portals={portals}
                  selectedPortalSlot={selectedPortalSlot}
                  activeSession={activeSession}
                  busy={busy}
                  loadingBootstrap={loadingBootstrap}
                  bootstrapError={bootstrapError}
                  fileRef={fileRef}
                  onSelectPortal={onSelectPortal}
                  onImportClick={onImportClick}
                  onFileSelected={onFileSelected}
                  onRetryBootstrap={onRetryBootstrap}
                />
              </div>

              <div className="user-ops-station-grid">
                <div
                  className={`user-ops-pane ${inAwbsMobileTab ? "is-mobile-hidden" : ""}`}
                >
                  <UserScannerPanel
                    activeSession={activeSession}
                    stationTimezone={stationTimezone}
                    alertBanner={alertBanner}
                    syncError={syncError}
                    pendingSyncCount={pendingSyncCount}
                    isOffline={isOffline}
                    voiceAlerts={voiceAlerts}
                    cameraEnabled={cameraEnabled}
                    cameraStatus={cameraStatus}
                    cameraContainerRef={cameraContainerRef}
                    cameraScanArea={cameraScanArea}
                    cameraStatusCopy={cameraStatusCopy}
                    editingText={editingText}
                    lastScanCode={events[0]?.code ?? null}
                    scannedCount={scannedCount}
                    totalProducts={totalProducts}
                    pendingCount={pendingCount}
                    progress={progress}
                    busy={busy}
                    exportingType={exportingType}
                    hasMissingAwbs={missing.length > 0}
                    onToggleVoiceAlerts={onToggleVoiceAlerts}
                    onToggleCamera={onToggleCamera}
                    onOpenTaskCompleteModal={onOpenTaskCompleteModal}
                    onExportCsv={(exportType) => onExportCsv(exportType)}
                    onStartNewSession={onStartNewSession}
                  />
                </div>

                <div
                  className={`user-ops-pane ${!inAwbsMobileTab ? "is-mobile-hidden" : ""}`}
                >
                  <UserReconciliationPanel
                    manifestCount={manifestCount}
                    missing={missing}
                    filteredMissing={filteredMissing}
                    query={query}
                    editingText={editingText}
                    events={events}
                    stationTimezone={stationTimezone}
                    onChangeQuery={onChangeQuery}
                  />
                </div>
              </div>
            </>
          )}

          <footer
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              fontSize: "12px",
              color: "var(--u-text-muted)",
              paddingTop: "4px",
            }}
          >
            <ShieldCheck
              size={15}
              style={{ color: "var(--u-teal)", flexShrink: 0 }}
              aria-hidden="true"
            />
            <span>
              ArabianScanner confirms parcel passage through this scanning
              station only. Historical records persist on the server per portal
              and operator.
            </span>
          </footer>
        </main>
      </div>

      {activeSession && (
        <UserTaskOutcomeModal
          isOpen={taskCompleteModalOpen}
          userId={authUser.userId}
          userName={authUser.displayName}
          sessionId={activeSession.id}
          portalSlot={activeSession.portalSlot}
          portalName={activeSession.portalName}
          fileName={activeSession.fileName}
          scannedCount={scannedCount}
          totalProducts={totalProducts}
          stationTimezone={stationTimezone}
          submitting={taskOutcomeSubmitting}
          error={taskOutcomeError}
          onClose={onCloseTaskCompleteModal}
          onSubmit={onSubmitTaskCompletion}
        />
      )}
    </div>
  );
}
