import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  Layers,
  RefreshCw,
  ShieldCheck,
  Upload,
} from "lucide-react";
import type { RefObject } from "react";
import type { ActiveScanSessionDto, PortalDto } from "../../auth/types";

interface UserPortalSetupCardProps {
  portals: PortalDto[];
  selectedPortalSlot: number | null;
  activeSession: ActiveScanSessionDto | null;
  busy: boolean;
  loadingBootstrap: boolean;
  bootstrapError: string | null;
  fileRef: RefObject<HTMLInputElement | null>;
  onSelectPortal: (slotNumber: number) => void;
  onImportClick: () => void;
  onFileSelected: (file?: File) => void;
  onRetryBootstrap: () => void;
}

export function UserPortalSetupCard({
  portals,
  selectedPortalSlot,
  activeSession,
  busy,
  loadingBootstrap,
  bootstrapError,
  fileRef,
  onSelectPortal,
  onImportClick,
  onFileSelected,
  onRetryBootstrap,
}: UserPortalSetupCardProps) {
  const totalProducts = activeSession
    ? activeSession.counts.totalProducts
    : 0;
  const selectedPortal = portals.find(
    (p) => p.slotNumber === selectedPortalSlot,
  );
  const uploadLockedAfterUpload = activeSession !== null;
  const canUploadNow =
    !busy &&
    !uploadLockedAfterUpload &&
    selectedPortalSlot !== null &&
    Boolean(selectedPortal?.isActive);

  return (
    <section className="user-ops-card" aria-label="Portal and manifest setup">
      <div className="user-ops-card-head">
        <div>
          <h2>Parcel scanning station</h2>
          <p>
            Follow steps sequentially: select an active portal, upload one
            immutable manifest, scan AWBs, then submit task completion.
          </p>
        </div>

        <span className="user-ops-pill muted">
          <ShieldCheck size={14} aria-hidden="true" />
          Write-once manifest
        </span>
      </div>

      {bootstrapError && (
        <div
          className="notice notice-error"
          role="alert"
          style={{ marginBottom: "12px", justifyContent: "space-between" }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <AlertCircle size={18} aria-hidden="true" />
            <span>{bootstrapError}</span>
          </div>
          <button
            type="button"
            className="user-ops-btn user-ops-btn-outline"
            onClick={onRetryBootstrap}
            disabled={loadingBootstrap}
          >
            <RefreshCw size={14} aria-hidden="true" /> Retry
          </button>
        </div>
      )}

      <div className="user-ops-setup-grid">
        <div>
          <strong style={{ fontSize: "13px", display: "block" }}>
            1. Select Portal (Mandatory Step 1)
          </strong>
          <span
            style={{
              fontSize: "13px",
              color: "var(--u-text-muted)",
              display: "block",
              marginTop: "2px",
            }}
          >
            {loadingBootstrap
              ? "Loading station portals..."
              : activeSession
                ? `Selected Portal locked: Slot ${activeSession.portalSlot} · ${activeSession.portalName} (${activeSession.portalCode})`
                : selectedPortal
                  ? `Selected Portal: Slot ${selectedPortal.slotNumber} · ${selectedPortal.name} (${selectedPortal.code})`
                  : portals.some((p) => p.isActive)
                    ? "Choose an active portal below to unlock manifest upload. Inactive portals cannot be selected."
                    : "No active portals configured. Contact an Admin."}
          </span>

          <fieldset
            className="user-ops-portal-grid"
            style={{ border: 0, padding: 0, margin: 0 }}
          >
            <legend
              style={{
                position: "absolute",
                width: 1,
                height: 1,
                overflow: "hidden",
              }}
            >
              Station portals
            </legend>
            {portals.map((portal) => {
              const isSelected = selectedPortalSlot === portal.slotNumber;
              const isDisabled = !portal.isActive || activeSession !== null;
              return (
                <button
                  key={portal.slotNumber}
                  type="button"
                  className={`user-ops-portal-btn ${isSelected ? "selected" : ""} ${!portal.isActive ? "is-inactive" : ""}`}
                  aria-pressed={isSelected}
                  disabled={isDisabled}
                  onClick={() => onSelectPortal(portal.slotNumber)}
                >
                  <Layers size={15} aria-hidden="true" />
                  <span>
                    {portal.slotNumber}. {portal.name}
                    {!portal.isActive ? " (INACTIVE)" : ""}
                  </span>
                </button>
              );
            })}
          </fieldset>
        </div>

        <div className="user-ops-upload-row">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "10px",
              minWidth: 0,
              flex: 1,
            }}
          >
            <div
              style={{
                width: "40px",
                height: "40px",
                borderRadius: "9px",
                background: "var(--u-teal-soft)",
                color: "var(--u-teal)",
                display: "grid",
                placeItems: "center",
                flexShrink: 0,
              }}
            >
              <FileSpreadsheet size={20} aria-hidden="true" />
            </div>
            <div style={{ minWidth: 0 }}>
              <strong style={{ display: "block", fontSize: "13px" }}>
                {activeSession
                  ? (activeSession.referenceId ?? activeSession.fileName)
                  : "2. Upload Manifest (CSV, TXT, or XLSX) — 1 File Per Task"}
              </strong>
              <span
                style={{
                  display: "block",
                  fontSize: "12px",
                  color: "var(--u-text-muted)",
                }}
              >
                {activeSession
                  ? `Locked for ${activeSession.portalName} · ${totalProducts.toLocaleString()} unique AWBs${activeSession.referenceId ? ` · File: ${activeSession.fileName}` : ""}`
                  : !selectedPortalSlot || !selectedPortal?.isActive
                    ? "Step 2 locked — select an active portal above first."
                    : `Ready to upload one manifest for Slot ${selectedPortalSlot} (${selectedPortal.name}).`}
              </span>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            {activeSession && (
              <span className="user-ops-pill ok">
                <CheckCircle2 size={14} aria-hidden="true" />
                Uploaded &amp; locked
              </span>
            )}
            <button
              type="button"
              className="user-ops-btn user-ops-btn-primary"
              onClick={onImportClick}
              disabled={!canUploadNow}
            >
              <Upload size={16} aria-hidden="true" />
              {busy
                ? "Uploading..."
                : uploadLockedAfterUpload
                  ? "Manifest locked"
                  : "Import manifest"}
            </button>
          </div>

          <input
            ref={fileRef}
            type="file"
            accept=".csv,.txt,.xlsx"
            aria-label="Upload manifest file"
            disabled={!canUploadNow}
            hidden
            onChange={(event) => onFileSelected(event.target.files?.[0])}
          />
        </div>

        {(activeSession?.manifestDuplicatesIgnored ?? 0) > 0 && (
          <div className="notice notice-warning" role="status">
            <AlertCircle size={16} aria-hidden="true" />
            <span>
              {activeSession?.manifestDuplicatesIgnored} duplicate manifest
              row(s) ignored during import.
            </span>
          </div>
        )}
        {(activeSession?.manifestInvalidIgnored ?? 0) > 0 && (
          <div className="notice notice-warning" role="status">
            <AlertCircle size={16} aria-hidden="true" />
            <span>
              {activeSession?.manifestInvalidIgnored} invalid manifest row(s)
              ignored (must be A–Z, 0–9).
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
