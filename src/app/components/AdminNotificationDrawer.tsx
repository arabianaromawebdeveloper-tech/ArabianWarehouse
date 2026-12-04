import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  FileWarning,
  Info,
  X,
} from "lucide-react";
import { useEffect } from "react";
import { formatAlertTimestamp } from "../alerts";
import type {
  AdminPortalFolderDto,
  AuditLogDto,
  PortalDto,
} from "../auth/types";
import type { LegacyBackupData } from "../legacyMigration";

export interface AdminNotificationItem {
  id: string;
  severity: "error" | "warning" | "info" | "success";
  title: string;
  detail: string;
  timestampIso?: string;
}

interface AdminNotificationDrawerProps {
  open: boolean;
  onClose: () => void;
  stationTimezone: string;
  error: string | null;
  statusNote: string | null;
  portalFolders: AdminPortalFolderDto[];
  portals: PortalDto[];
  auditLogs: AuditLogDto[];
  legacyBackup: LegacyBackupData | null;
}

export function buildAdminNotifications(params: {
  error: string | null;
  statusNote: string | null;
  portalFolders: AdminPortalFolderDto[];
  portals: PortalDto[];
  auditLogs: AuditLogDto[];
  legacyBackup: LegacyBackupData | null;
}): AdminNotificationItem[] {
  const items: AdminNotificationItem[] = [];

  if (params.error) {
    items.push({
      id: "runtime-error",
      severity: "error",
      title: "Action Attention Required",
      detail: params.error,
    });
  }

  if (params.statusNote) {
    items.push({
      id: "runtime-status",
      severity: "success",
      title: "Operation Completed",
      detail: params.statusNote,
    });
  }

  if (params.legacyBackup) {
    items.push({
      id: "legacy-quarantine",
      severity: "warning",
      title: "Legacy Local Storage Quarantine",
      detail: `${params.legacyBackup.fileName} (${params.legacyBackup.manifest.length} AWBs) isolated from operator accounts.`,
    });
  }

  for (const folder of params.portalFolders) {
    for (const s of folder.sessions) {
      const anomalies = s.duplicateCount + s.invalidCount + s.unknownCount;
      if (anomalies > 0) {
        items.push({
          id: `anomaly-${s.id}`,
          severity: "warning",
          title: `Scan Exceptions in Slot ${s.portalSlot} (${s.portalNameAtUpload})`,
          detail: `${s.fileName}: ${s.duplicateCount} duplicate, ${s.invalidCount} invalid, ${s.unknownCount} unknown AWB event(s).`,
          timestampIso: s.uploadedAt,
        });
      }
      if (s.status === "ACTIVE") {
        items.push({
          id: `active-${s.id}`,
          severity: "info",
          title: `Open Session: ${s.portalNameAtUpload}`,
          detail: `${s.fileName} (${s.scannedCount}/${s.totalAwbs} scanned) uploaded by ${s.uploadedByUserId}.`,
          timestampIso: s.uploadedAt,
        });
      }
    }
  }

  const inactiveCount = params.portals.filter((p) => !p.isActive).length;
  if (params.portals.length > 0 && inactiveCount === params.portals.length) {
    items.push({
      id: "all-portals-inactive",
      severity: "error",
      title: "All Five Portal Slots Inactive",
      detail: "Operators cannot upload manifests until at least one portal slot is activated.",
    });
  }

  for (const log of params.auditLogs.slice(0, 8)) {
    if (
      log.action === "USER_DEACTIVATED" ||
      log.action === "PASSWORD_RESET_ISSUED" ||
      log.action === "PORTAL_UPDATED" ||
      log.action === "ROLE_CHANGED"
    ) {
      items.push({
        id: `audit-${log.id}`,
        severity: log.action === "USER_DEACTIVATED" ? "warning" : "info",
        title: `Audit: ${log.action.replaceAll("_", " ")}`,
        detail: `${log.actorUserId ?? "SYSTEM"}${log.targetUserId ? ` → ${log.targetUserId}` : ""}`,
        timestampIso: log.createdAt,
      });
    }
  }

  return items;
}

export function AdminNotificationDrawer({
  open,
  onClose,
  stationTimezone,
  error,
  statusNote,
  portalFolders,
  portals,
  auditLogs,
  legacyBackup,
}: AdminNotificationDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const items = buildAdminNotifications({
    error,
    statusNote,
    portalFolders,
    portals,
    auditLogs,
    legacyBackup,
  });

  return (
    <div className="admin-rki-drawer-host">
      <button
        type="button"
        className="admin-rki-backdrop-btn"
        aria-label="Close notifications overlay"
        onClick={onClose}
      />
      <aside
        className="admin-rki-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="System & Security Notifications"
      >
        <div className="admin-rki-drawer-head">
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <Bell size={18} aria-hidden="true" />
            <div>
              <h2>Notifications</h2>
              <span>Verified Admin operational &amp; audit alerts</span>
            </div>
          </div>
          <button
            type="button"
            className="admin-rki-icon-btn"
            aria-label="Close notifications"
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="admin-rki-drawer-body">
          {items.length === 0 ? (
            <div className="admin-rki-empty">
              <CheckCircle2 size={24} aria-hidden="true" />
              <strong>All clear</strong>
              <span>
                No pending exceptions or operational alerts from currently loaded reports or audit logs.
              </span>
            </div>
          ) : (
            <ul className="admin-rki-notif-list">
              {items.map((item) => (
                <li
                  key={item.id}
                  className={`admin-rki-notif-item severity-${item.severity}`}
                >
                  <div className="admin-rki-notif-icon">
                    {item.severity === "error" ? (
                      <FileWarning size={16} aria-hidden="true" />
                    ) : item.severity === "warning" ? (
                      <AlertTriangle size={16} aria-hidden="true" />
                    ) : item.severity === "success" ? (
                      <CheckCircle2 size={16} aria-hidden="true" />
                    ) : (
                      <Info size={16} aria-hidden="true" />
                    )}
                  </div>
                  <div className="admin-rki-notif-content">
                    <strong>{item.title}</strong>
                    <p>{item.detail}</p>
                    {item.timestampIso && (
                      <time>
                        {formatAlertTimestamp(item.timestampIso, stationTimezone)}
                      </time>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
