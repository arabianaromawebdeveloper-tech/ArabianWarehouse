import {
  AlertCircle,
  Camera,
  CameraOff,
  Check,
  CheckCircle2,
  CircleHelp,
  Download,
  Lock,
  ScanBarcode,
  Volume2,
  X,
} from "lucide-react";
import type { RefObject } from "react";
import type { BarcodeCameraStatus, ScanArea } from "../../../use-barcode-camera";
import {
  formatAlertTimestamp,
  noticeClassForKind,
  type ScanAlertBanner,
} from "../../alerts";
import type { ActiveScanSessionDto } from "../../auth/types";

interface UserScannerPanelProps {
  activeSession: ActiveScanSessionDto | null;
  stationTimezone: string;
  alertBanner: ScanAlertBanner;
  syncError: string | null;
  pendingSyncCount: number;
  isOffline: boolean;
  voiceAlerts: boolean;
  cameraEnabled: boolean;
  cameraStatus: BarcodeCameraStatus;
  cameraContainerRef: RefObject<HTMLDivElement | null>;
  cameraScanArea: ScanArea;
  cameraStatusCopy: { title: string; detail: string };
  editingText: boolean;
  lastScanCode: string | null;
  scannedCount: number;
  totalProducts: number;
  pendingCount: number;
  progress: number;
  busy: boolean;
  exportingType: "MISSING_CSV" | "FULL_SESSION_CSV" | null;
  hasMissingAwbs: boolean;
  onToggleVoiceAlerts: () => void;
  onToggleCamera: () => void;
  onOpenTaskCompleteModal: () => void;
  onExportCsv: (exportType: "MISSING_CSV" | "FULL_SESSION_CSV") => void;
  onStartNewSession: () => void;
}

export function UserScannerPanel({
  activeSession,
  stationTimezone,
  alertBanner,
  syncError,
  pendingSyncCount,
  isOffline,
  voiceAlerts,
  cameraEnabled,
  cameraStatus,
  cameraContainerRef,
  cameraScanArea,
  cameraStatusCopy,
  editingText,
  lastScanCode,
  scannedCount,
  totalProducts,
  pendingCount,
  progress,
  busy,
  exportingType,
  hasMissingAwbs,
  onToggleVoiceAlerts,
  onToggleCamera,
  onOpenTaskCompleteModal,
  onExportCsv,
  onStartNewSession,
}: UserScannerPanelProps) {
  const isSessionActive = activeSession?.status === "ACTIVE";
  const isLockedUntilUpload = activeSession === null;
  const allAwbsScanned = totalProducts > 0 && scannedCount >= totalProducts;
  const isSynced = pendingSyncCount === 0 && !syncError;
  const isGenuinelyComplete =
    activeSession?.status === "COMPLETED" && allAwbsScanned && isSynced;
  const isPartialCompleted =
    activeSession?.status === "COMPLETED" && (!allAwbsScanned || !isSynced);
  const displayPercent = isGenuinelyComplete
    ? 100
    : !totalProducts
      ? 0
      : allAwbsScanned || progress >= 100
        ? 99.0
        : Math.max(0, Math.min(99.9, progress));

  const progressStatusLabel = !activeSession
    ? "Waiting for Upload"
    : syncError
      ? "Sync Attention Required"
      : pendingSyncCount > 0
        ? `Sync Pending (${pendingSyncCount})`
        : isGenuinelyComplete
          ? "100% — Completed"
          : isPartialCompleted
            ? "Completed (Partial)"
            : allAwbsScanned
              ? "Awaiting Task Confirmation"
              : "In Progress";

  return (
    <section className="user-ops-card" aria-label="Scanner terminal">
      <div className="user-ops-card-head">
        <div>
          <h3>
            <ScanBarcode size={18} aria-hidden="true" /> 3. Scanner terminal
          </h3>
          <p>
            {isLockedUntilUpload
              ? "Locked until Step 1 (Portal) and Step 2 (Manifest Upload) are completed."
              : "Capture AWBs via USB/Bluetooth HID keyboard mode or rear mobile camera."}
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <span
            className={`user-ops-pill ${isSessionActive ? "ok" : "muted"}`}
          >
            {isLockedUntilUpload && <Lock size={12} aria-hidden="true" />}
            {isSessionActive
              ? "LISTENING"
              : activeSession?.status ?? "LOCKED"}
          </span>
          <button
            type="button"
            className="user-ops-btn user-ops-btn-outline"
            onClick={onToggleVoiceAlerts}
            aria-pressed={voiceAlerts}
          >
            <Volume2 size={15} aria-hidden="true" />
            {voiceAlerts ? "Voice cues: ON" : "Voice cues: OFF"}
          </button>
        </div>
      </div>

      {activeSession?.status === "COMPLETED" &&
        activeSession.latestTaskReason && (
          <div className="notice notice-accepted" role="status" style={{ marginBottom: "12px" }}>
            <CheckCircle2 size={18} aria-hidden="true" />
            <div className="alert-detail-block">
              <div className="alert-title-row">
                <b>TASK COMPLETED</b>
                <span>{activeSession.latestTaskReason}</span>
              </div>
              {activeSession.latestTaskRemarks && (
                <span className="alert-meta">
                  Remarks: {activeSession.latestTaskRemarks}
                </span>
              )}
              {activeSession.latestTaskRecordedAt && (
                <span className="alert-meta">
                  Submitted by{" "}
                  {activeSession.latestTaskByDisplayName
                    ? `${activeSession.latestTaskByDisplayName} (${activeSession.latestTaskByUserId ?? "Operator"})`
                    : (activeSession.latestTaskByUserId ?? "Operator")}{" "}
                  at{" "}
                  {formatAlertTimestamp(
                    activeSession.latestTaskRecordedAt,
                    stationTimezone,
                  )}
                </span>
              )}
            </div>
          </div>
        )}

      {/* Pinned Scan Feedback Directly Above Capture */}
      <div style={{ display: "grid", gap: "10px", marginBottom: "14px" }}>
        <section
          className={noticeClassForKind(alertBanner.kind)}
          role="status"
          aria-label="Scan alert"
          aria-live="polite"
        >
          {alertBanner.kind === "accepted" ? (
            <CheckCircle2 size={20} aria-hidden="true" />
          ) : alertBanner.kind === "duplicate" ? (
            <AlertCircle size={20} aria-hidden="true" />
          ) : alertBanner.kind === "invalid" ||
            alertBanner.kind === "unknown" ||
            alertBanner.kind === "error" ? (
            <X size={20} aria-hidden="true" />
          ) : (
            <CircleHelp size={20} aria-hidden="true" />
          )}

          <div className="alert-detail-block">
            <div className="alert-title-row">
              <b>{alertBanner.resultLabel}</b>
              {alertBanner.awb && <code>{alertBanner.awb}</code>}
              <span>{alertBanner.reason}</span>
            </div>
            <span className="alert-meta">
              {formatAlertTimestamp(alertBanner.timestampIso, stationTimezone)}
            </span>
          </div>

          {activeSession && (
            <span className="notice-tag">
              SLOT {activeSession.portalSlot} · {activeSession.portalCode} ·{" "}
              {activeSession.status}
            </span>
          )}
        </section>

        {(syncError || isOffline || pendingSyncCount > 0) && (
          <section className="notice notice-warning" role="alert">
            <AlertCircle size={18} aria-hidden="true" />
            <span>
              {syncError ??
                (isOffline
                  ? `Device offline — ${pendingSyncCount} scan(s) waiting locally.`
                  : `${pendingSyncCount} local scan(s) queued for server confirmation.`)}
            </span>
          </section>
        )}
      </div>

      {/* Compact Single Progress Strip */}
      <div className="user-ops-progress-strip" style={{ marginBottom: "14px" }}>
        <div className="user-ops-progress-top">
          <span className="user-ops-progress-pct">
            {isGenuinelyComplete
              ? "100% — Completed"
              : `${displayPercent.toFixed(1)}%`}
          </span>
          <div className="user-ops-progress-counts">
            <span className="user-ops-pill muted">{progressStatusLabel}</span>
            <span>
              {scannedCount} of {totalProducts} scanned
            </span>
            <span>·</span>
            <span>
              Pending: <b className="user-ops-mono">{pendingCount}</b>
            </span>
          </div>
        </div>

        <div
          className="user-ops-progress-track"
          role="progressbar"
          aria-label="Manifest scan progress"
          aria-valuenow={Math.round(displayPercent)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div style={{ width: `${displayPercent}%` }} />
        </div>

        {activeSession && (
          <div className="user-ops-manifest-strip">
            <span>
              Portal:{" "}
              <b>
                Slot {activeSession.portalSlot} ({activeSession.portalName})
              </b>
            </span>
            {activeSession.referenceId && (
              <span>
                Reference ID:{" "}
                <b className="user-ops-mono">{activeSession.referenceId}</b>
              </span>
            )}
            <span
              className="user-ops-mono"
              style={{ color: "var(--u-text-muted)", fontSize: "12px" }}
              title="Original file metadata"
            >
              {activeSession.fileName}
            </span>
          </div>
        )}
      </div>

      {/* Camera & HID Controls */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          flexWrap: "wrap",
          marginBottom: "10px",
        }}
      >
        <div>
          <strong style={{ fontSize: "14px", display: "block" }}>
            Mobile camera scanner
          </strong>
          <span style={{ fontSize: "13px", color: "var(--u-text-muted)" }}>
            Use rear camera to scan AWB barcodes inside the green frame.
          </span>
        </div>

        <button
          type="button"
          className={`user-ops-btn ${cameraEnabled ? "user-ops-btn-dark" : "user-ops-btn-primary"}`}
          onClick={onToggleCamera}
          disabled={!isSessionActive}
        >
          {cameraEnabled ? (
            <>
              <CameraOff size={16} aria-hidden="true" /> Stop camera
            </>
          ) : (
            <>
              <Camera size={16} aria-hidden="true" /> Start camera
            </>
          )}
        </button>
      </div>

      {cameraEnabled ? (
        <div className="camera-preview" style={{ marginBottom: "10px" }}>
          <div ref={cameraContainerRef} className="camera-feed" />

          <div
            className="camera-scan-frame"
            style={{
              left: cameraScanArea.left,
              right: cameraScanArea.right,
              top: cameraScanArea.top,
              bottom: cameraScanArea.bottom,
            }}
          />

          {cameraStatus !== "running" && (
            <div className="camera-overlay">
              <Camera size={30} aria-hidden="true" />
              <strong>{cameraStatusCopy.title}</strong>
              <span>{cameraStatusCopy.detail}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="user-ops-hid-bar" style={{ marginBottom: "10px" }}>
          <div>
            <strong style={{ display: "block", fontSize: "13px" }}>
              {activeSession?.status === "ACTIVE"
                ? "Ready to scan"
                : activeSession?.status === "COMPLETED"
                  ? "Session completed"
                  : "Portal & manifest required"}
            </strong>
            <span style={{ fontSize: "12px", color: "var(--u-text-muted)" }}>
              {activeSession?.status === "ACTIVE"
                ? "Start the camera or scan directly with your paired Bluetooth/USB HID scanner."
                : activeSession?.status === "COMPLETED"
                  ? "Export CSV results or start a new session."
                  : "Select an active portal above and upload a CSV, TXT, or XLSX manifest."}
            </span>
          </div>
        </div>
      )}

      <div
        className="user-ops-hid-bar"
        style={{ marginBottom: "12px", fontSize: "12px" }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
          <span
            className={`mini-dot ${
              isSessionActive && !editingText ? "camera-active" : ""
            }`}
          />
          {!isSessionActive
            ? "HID scanner inactive until active manifest uploaded"
            : editingText
              ? "HID capture paused while typing in search"
              : "Bluetooth / USB HID keyboard listening"}
        </span>
        <span>
          {cameraEnabled
            ? cameraStatus === "running"
              ? "Camera running"
              : cameraStatus === "starting"
                ? "Starting camera..."
                : "Camera standby"
            : lastScanCode
              ? `Last scan: ${lastScanCode}`
              : "Waiting for scan activity"}
        </span>
      </div>

      {/* Step 4: Single Task Complete Action */}
      <div
        style={{
          borderTop: "1px solid var(--u-border-soft)",
          paddingTop: "12px",
          display: "grid",
          gap: "10px",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "8px",
            flexWrap: "wrap",
          }}
        >
          <strong style={{ fontSize: "13px" }}>
            4. Complete Task
          </strong>
          <span style={{ fontSize: "12px", color: "var(--u-text-muted)" }}>
            {activeSession?.status === "COMPLETED"
              ? "Task closed with server-recorded completion form."
              : activeSession
                ? "Click Task Complete to submit your completion reason and remarks."
                : "Locked until manifest upload succeeds."}
          </span>
        </div>

        <div className="user-ops-action-bar">
          <button
            type="button"
            className="user-ops-btn user-ops-btn-primary"
            onClick={onOpenTaskCompleteModal}
            disabled={busy || !activeSession || activeSession.status !== "ACTIVE"}
          >
            <Check size={16} aria-hidden="true" />
            Task Complete
          </button>

          <button
            type="button"
            className="user-ops-btn user-ops-btn-outline"
            onClick={() => onExportCsv("MISSING_CSV")}
            disabled={!activeSession || !hasMissingAwbs || exportingType !== null}
          >
            <Download size={16} aria-hidden="true" />
            {exportingType === "MISSING_CSV" ? "Exporting..." : "Export missing"}
          </button>

          <button
            type="button"
            className="user-ops-btn user-ops-btn-outline"
            onClick={() => onExportCsv("FULL_SESSION_CSV")}
            disabled={!activeSession || exportingType !== null}
          >
            <Download size={16} aria-hidden="true" />
            {exportingType === "FULL_SESSION_CSV" ? "Exporting..." : "Export all"}
          </button>

          {activeSession?.status === "COMPLETED" && (
            <button
              type="button"
              className="user-ops-btn user-ops-btn-dark"
              onClick={onStartNewSession}
              disabled={busy}
            >
              Upload Next Manifest
            </button>
          )}
        </div>
      </div>

      <details
        style={{
          marginTop: "12px",
          fontSize: "12px",
          color: "var(--u-text-muted)",
          lineHeight: 1.5,
        }}
      >
        <summary style={{ cursor: "pointer", fontWeight: 700 }}>
          Bluetooth scanner help (HID keyboard mode)
        </summary>
        <ol style={{ margin: "6px 0 0", paddingLeft: "18px" }}>
          <li>
            Pair the scanner in your device <b>Bluetooth settings</b>.
          </li>
          <li>
            Use <b>Bluetooth HID keyboard mode</b> with an <b>Enter suffix</b>{" "}
            (no-suffix idle flush also works; avoid Tab suffix).
          </li>
          <li>
            Physical USB and Bluetooth HID keystrokes submit under the{" "}
            <code>hid</code> source; manual typed AWB entry is disabled.
          </li>
        </ol>
      </details>
    </section>
  );
}
