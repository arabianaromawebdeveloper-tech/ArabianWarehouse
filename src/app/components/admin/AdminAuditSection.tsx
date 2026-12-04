import {
  ChevronDown,
  ChevronRight,
  Download,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { formatAlertTimestamp } from "../../alerts";
import type { AuditLogDto } from "../../auth/types";
import type { LegacyBackupData } from "../../legacyMigration";
import type { PlotPhase } from "../../ui/usePlotPhase";
import { PlotReveal } from "../PlotReveal";

interface AdminAuditSectionProps {
  phase: PlotPhase;
  reducedMotion: boolean;
  stationTimezone: string;
  auditLogs: AuditLogDto[];
  loadingAudit: boolean;
  auditLimit: number;
  legacyBackup: LegacyBackupData | null;
  onChangeAuditLimit: (limit: number) => void;
  onRefreshAudit: () => void;
  onDownloadLegacyCsv: () => void;
  onDiscardLegacyBackup: () => void;
}

export function AdminAuditSection({
  phase,
  reducedMotion,
  stationTimezone,
  auditLogs,
  loadingAudit,
  auditLimit,
  legacyBackup,
  onChangeAuditLimit,
  onRefreshAudit,
  onDownloadLegacyCsv,
  onDiscardLegacyBackup,
}: AdminAuditSectionProps) {
  const [search, setSearch] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const pageSize = 25;

  const uniqueActions = useMemo(() => {
    const set = new Set(auditLogs.map((l) => l.action));
    return Array.from(set).sort();
  }, [auditLogs]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return auditLogs.filter((l) => {
      if (actionFilter && l.action !== actionFilter) return false;
      if (q) {
        const hay = `${l.action} ${l.actorUserId ?? ""} ${l.targetUserId ?? ""} ${l.ipAddress} ${JSON.stringify(l.newValue ?? {})}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [auditLogs, actionFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const pagedLogs = filteredLogs.slice(
    safePage * pageSize,
    safePage * pageSize + pageSize,
  );

  return (
    <PlotReveal
      phase={phase}
      step={5}
      reducedMotion={reducedMotion}
      ready={!loadingAudit}
      specCode="SEC-05 · AUDIT"
      blueprintTitle="Audit Trail"
    >
      <div style={{ display: "grid", gap: "14px" }}>
        {legacyBackup && (
          <section className="admin-rki-card">
            <div className="admin-rki-banner warning" style={{ marginBottom: "12px" }}>
              <span>
                Quarantined legacy pre-auth local session detected (
                <b>{legacyBackup.fileName}</b>, {legacyBackup.manifest.length}{" "}
                AWBs, {legacyBackup.scanned.length} scanned). It was isolated from
                operator accounts.
              </span>
            </div>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <button
                type="button"
                className="admin-rki-btn admin-rki-btn-outline"
                onClick={onDownloadLegacyCsv}
              >
                <Download size={14} aria-hidden="true" /> Export Legacy CSV
              </button>
              <button
                type="button"
                className="admin-rki-btn admin-rki-btn-danger"
                onClick={onDiscardLegacyBackup}
              >
                Discard Legacy Backup
              </button>
            </div>
          </section>
        )}

        <section className="admin-rki-card">
          <div className="admin-rki-card-head">
            <div>
              <h3>
                <ShieldAlert size={16} aria-hidden="true" /> Administrative Audit
                Trail ({filteredLogs.length})
              </h3>
              <p>
                Verified account, role, reset-token, portal, and runtime config
                records from the server audit ledger.
              </p>
            </div>
            <button
              type="button"
              className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
              onClick={onRefreshAudit}
              disabled={loadingAudit}
            >
              <RefreshCw size={14} aria-hidden="true" /> Refresh
            </button>
          </div>

          <div className="admin-rki-filters" style={{ marginBottom: "12px" }}>
            <div className="admin-rki-field">
              <label htmlFor="audit-search-input">Search Audit Trail</label>
              <input
                id="audit-search-input"
                className="admin-rki-input"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
                placeholder="Actor, target, action, IP..."
              />
            </div>

            <div className="admin-rki-field">
              <label htmlFor="audit-action-filter">Action Type</label>
              <select
                id="audit-action-filter"
                className="admin-rki-select"
                value={actionFilter}
                onChange={(e) => {
                  setActionFilter(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">All actions</option>
                {uniqueActions.map((act) => (
                  <option key={act} value={act}>
                    {act}
                  </option>
                ))}
              </select>
            </div>

            <div className="admin-rki-field">
              <label htmlFor="audit-limit-select">Fetch Limit</label>
              <select
                id="audit-limit-select"
                className="admin-rki-select"
                value={auditLimit}
                onChange={(e) =>
                  onChangeAuditLimit(Number.parseInt(e.target.value, 10) || 100)
                }
              >
                <option value={100}>Latest 100</option>
                <option value={200}>Latest 200 (API max)</option>
              </select>
            </div>
          </div>

          {loadingAudit ? (
            <div style={{ display: "grid", gap: "8px" }}>
              <div className="admin-rki-skeleton-bar" style={{ width: "88%" }} />
              <div className="admin-rki-skeleton-bar" style={{ width: "74%" }} />
            </div>
          ) : pagedLogs.length === 0 ? (
            <div className="admin-rki-empty">
              <ShieldAlert size={24} aria-hidden="true" />
              <strong>No matching audit logs</strong>
              <span>Try clearing search filters or refreshing the audit ledger.</span>
            </div>
          ) : (
            <>
              <section
                className="admin-rki-table-wrap is-card-mobile"
                aria-label="Administrative audit logs table"
              >
                <table className="admin-rki-table admin-rki-table-responsive">
                  <thead>
                    <tr>
                      <th>Details</th>
                      <th>Timestamp</th>
                      <th>Actor</th>
                      <th>Action</th>
                      <th>Target User</th>
                      <th>IP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedLogs.map((l) => {
                      const isExpanded = expandedId === l.id;
                      return (
                        <Fragment key={l.id}>
                          <tr>
                            <td data-label="Details">
                              <button
                                type="button"
                                className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                                aria-expanded={isExpanded}
                                aria-label={`Toggle details for audit event ${l.id}`}
                                onClick={() =>
                                  setExpandedId(isExpanded ? null : l.id)
                                }
                              >
                                {isExpanded ? (
                                  <ChevronDown size={14} aria-hidden="true" />
                                ) : (
                                  <ChevronRight size={14} aria-hidden="true" />
                                )}
                              </button>
                            </td>
                            <td data-label="Timestamp" className="admin-rki-mono">
                              {formatAlertTimestamp(l.createdAt, stationTimezone)}
                            </td>
                            <td data-label="Actor">
                              {l.actorUserId ?? "SYSTEM"}
                            </td>
                            <td data-label="Action">
                              <span className="admin-rki-pill muted">
                                {l.action}
                              </span>
                            </td>
                            <td data-label="Target User">
                              {l.targetUserId ?? "—"}
                            </td>
                            <td data-label="IP" className="admin-rki-mono">
                              {l.ipAddress}
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="admin-rki-expand-row">
                              <td
                                colSpan={6}
                                className="admin-rki-td-full"
                                style={{
                                  background: "var(--rki-surface-soft)",
                                  padding: "12px 14px",
                                  textAlign: "left",
                                }}
                              >
                                <div
                                  style={{
                                    display: "grid",
                                    gridTemplateColumns:
                                      "repeat(auto-fit, minmax(220px, 1fr))",
                                    gap: "12px",
                                    fontSize: "12px",
                                    width: "100%",
                                  }}
                                >
                                  <div>
                                    <b>Previous Value:</b>
                                    <pre
                                      className="admin-rki-mono"
                                      style={{
                                        margin: "4px 0 0",
                                        whiteSpace: "pre-wrap",
                                        wordBreak: "break-word",
                                      }}
                                    >
                                      {JSON.stringify(l.oldValue ?? null, null, 2)}
                                    </pre>
                                  </div>
                                  <div>
                                    <b>New Value:</b>
                                    <pre
                                      className="admin-rki-mono"
                                      style={{
                                        margin: "4px 0 0",
                                        whiteSpace: "pre-wrap",
                                        wordBreak: "break-word",
                                      }}
                                    >
                                      {JSON.stringify(l.newValue ?? {}, null, 2)}
                                    </pre>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </section>

              {totalPages > 1 && (
                <div className="admin-rki-pagination">
                  <span>
                    Page {safePage + 1} of {totalPages}
                  </span>
                  <div style={{ display: "flex", gap: "6px" }}>
                    <button
                      type="button"
                      className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                      disabled={safePage === 0}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                      disabled={safePage >= totalPages - 1}
                      onClick={() =>
                        setPage((p) => Math.min(totalPages - 1, p + 1))
                      }
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </PlotReveal>
  );
}
