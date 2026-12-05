import {
  AlertCircle,
  Download,
  History,
  RefreshCw,
  Search,
} from "lucide-react";
import { useMemo, useState } from "react";
import { formatAlertTimestamp } from "../../alerts";
import type { UserSessionSummaryDto } from "../../auth/types";

interface UserSessionsPanelProps {
  sessions: UserSessionSummaryDto[];
  activeSessionId: string | null;
  stationTimezone: string;
  loadingSessionId: string | null;
  sessionLoadError: string | null;
  refreshingSessions: boolean;
  onRefreshSessions: () => void;
  onExportSessionCsv: (
    sessionId: string,
    exportType: "MISSING_CSV" | "FULL_SESSION_CSV",
  ) => void;
  onBackToScan?: () => void;
}

export function UserSessionsPanel({
  sessions,
  activeSessionId,
  stationTimezone,
  loadingSessionId,
  sessionLoadError,
  refreshingSessions,
  onRefreshSessions,
  onExportSessionCsv,
  onBackToScan,
}: UserSessionsPanelProps) {
  const [statusFilter, setStatusFilter] = useState<"" | "ACTIVE" | "COMPLETED">(
    "",
  );
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase();
    return sessions.filter((s) => {
      if (statusFilter && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (s.referenceId ?? "").toUpperCase().includes(q) ||
        s.fileName.toUpperCase().includes(q) ||
        s.portalName.toUpperCase().includes(q) ||
        s.portalCode.toUpperCase().includes(q) ||
        s.reportDate.includes(q)
      );
    });
  }, [sessions, statusFilter, search]);

  return (
    <section className="user-ops-card" aria-label="Task and upload history">
      <div className="user-ops-card-head">
        <div>
          <h2>
            <History size={18} aria-hidden="true" /> Task &amp; Upload History
          </h2>
          <p>
            Automatic processing history and CSV exports identified by Reference
            ID ({sessions.length} recorded).
          </p>
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          {onBackToScan && (
            <button
              type="button"
              className="user-ops-btn user-ops-btn-outline"
              onClick={onBackToScan}
            >
              Back to Scan Station
            </button>
          )}
          <button
            type="button"
            className="user-ops-btn user-ops-btn-outline"
            onClick={onRefreshSessions}
            disabled={refreshingSessions}
          >
            <RefreshCw size={15} aria-hidden="true" />
            {refreshingSessions ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {sessionLoadError && (
        <div
          className="notice notice-error"
          role="alert"
          style={{ marginBottom: "12px" }}
        >
          <AlertCircle size={18} aria-hidden="true" />
          <span>{sessionLoadError}</span>
        </div>
      )}

      <div
        style={{
          display: "flex",
          gap: "10px",
          flexWrap: "wrap",
          marginBottom: "14px",
        }}
      >
        <div className="user-ops-input-wrap" style={{ flex: 1, minWidth: "200px" }}>
          <Search size={16} aria-hidden="true" />
          <input
            className="user-ops-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by Reference ID, portal, or YYYY-MM-DD..."
            aria-label="Filter task history"
          />
        </div>

        <select
          className="user-ops-select"
          aria-label="Filter task status"
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(e.target.value as "" | "ACTIVE" | "COMPLETED")
          }
        >
          <option value="">All tasks ({sessions.length})</option>
          <option value="ACTIVE">
            IN PROGRESS ({sessions.filter((s) => s.status === "ACTIVE").length})
          </option>
          <option value="COMPLETED">
            COMPLETED ({sessions.filter((s) => s.status === "COMPLETED").length})
          </option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="user-ops-empty">
          <History size={24} aria-hidden="true" />
          <strong>
            {sessions.length === 0
              ? "No tasks recorded yet"
              : "No tasks match your filter"}
          </strong>
          <span>
            {sessions.length === 0
              ? "Upload a manifest from the Scan Station to begin."
              : "Clear or adjust your status/search filter above."}
          </span>
        </div>
      ) : (
        <div style={{ display: "grid", gap: "10px" }}>
          {filtered.map((s) => {
            const isCurrent = s.id === activeSessionId;
            const missingRemaining = Math.max(0, s.totalAwbs - s.scannedCount);
            const isCleanCompleted =
              s.status === "COMPLETED" &&
              s.totalAwbs > 0 &&
              s.scannedCount >= s.totalAwbs;
            const statusLabel = isCleanCompleted
              ? "100% — Completed"
              : s.status === "COMPLETED"
                ? "Completed (Partial)"
                : "In Progress";

            return (
              <article
                key={s.id}
                className={`user-ops-session-row ${isCurrent ? "is-current" : ""}`}
              >
                <div style={{ minWidth: 0, flex: "1 1 260px" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      flexWrap: "wrap",
                      marginBottom: "4px",
                    }}
                  >
                    <span
                      className={`user-ops-pill ${
                        isCleanCompleted || s.status === "ACTIVE"
                          ? "ok"
                          : "muted"
                      }`}
                    >
                      {statusLabel}
                    </span>
                    <span className="user-ops-pill muted">
                      Slot {s.portalSlot} · {s.portalName}
                    </span>
                    {isCurrent && (
                      <span className="user-ops-pill ok">ACTIVE TASK</span>
                    )}
                  </div>

                  <strong
                    className="user-ops-mono"
                    style={{ display: "block", fontSize: "14px" }}
                  >
                    {s.referenceId ?? s.fileName}
                  </strong>
                  <span
                    style={{
                      display: "block",
                      fontSize: "12px",
                      color: "var(--u-text-muted)",
                      marginTop: "2px",
                    }}
                  >
                    {s.referenceId ? `File: ${s.fileName} · ` : ""}Date:{" "}
                    <b>{s.reportDate}</b> · Created{" "}
                    {formatAlertTimestamp(s.createdAt, stationTimezone)} ·{" "}
                    <b className="user-ops-mono">
                      {s.scannedCount}/{s.totalAwbs}
                    </b>{" "}
                    scanned
                  </span>
                  {s.latestTaskReason && (
                    <span
                      style={{
                        display: "block",
                        fontSize: "12px",
                        color: "var(--u-text-sec)",
                        marginTop: "4px",
                      }}
                    >
                      <b>Completion reason:</b> {s.latestTaskReason}
                      {s.latestTaskRemarks ? ` — Remarks: ${s.latestTaskRemarks}` : ""}
                    </span>
                  )}
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    flexWrap: "wrap",
                  }}
                >
                  {missingRemaining > 0 && (
                    <button
                      type="button"
                      className="user-ops-btn user-ops-btn-outline"
                      onClick={() => onExportSessionCsv(s.id, "MISSING_CSV")}
                      disabled={loadingSessionId !== null}
                    >
                      <Download size={15} aria-hidden="true" /> Export missing
                    </button>
                  )}

                  <button
                    type="button"
                    className="user-ops-btn user-ops-btn-outline"
                    onClick={() => onExportSessionCsv(s.id, "FULL_SESSION_CSV")}
                    disabled={loadingSessionId !== null}
                  >
                    <Download size={15} aria-hidden="true" /> Export all
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
