import {
  Activity,
  AlertCircle,
  Check,
  Clock3,
  FileUp,
  Search,
  X,
} from "lucide-react";
import { formatAlertTimestamp } from "../../alerts";
import type { ScanResultType, ScanSource } from "../../auth/types";

export interface UserUiScanEvent {
  id: string;
  code: string;
  timeIso: string;
  result: ScanResultType;
  reason: string;
  source: ScanSource;
}

interface UserReconciliationPanelProps {
  manifestCount: number;
  missing: string[];
  filteredMissing: string[];
  query: string;
  editingText: boolean;
  events: UserUiScanEvent[];
  stationTimezone: string;
  onChangeQuery: (value: string) => void;
}

export function UserReconciliationPanel({
  manifestCount,
  missing,
  filteredMissing,
  query,
  editingText,
  events,
  stationTimezone,
  onChangeQuery,
}: UserReconciliationPanelProps) {
  const latest = events.slice(0, 15);

  return (
    <div style={{ display: "grid", gap: "14px" }}>
      <section className="user-ops-card" aria-label="Pending AWBs">
        <div className="user-ops-card-head">
          <div>
            <h3>
              <AlertCircle size={18} aria-hidden="true" /> Pending AWBs
            </h3>
            <p>Parcels remaining to be scanned in this session.</p>
          </div>
          <span className="user-ops-pill pending user-ops-mono">
            {missing.length}
          </span>
        </div>

        <div className="user-ops-input-wrap" style={{ marginBottom: "10px" }}>
          <Search size={16} aria-hidden="true" />
          <input
            className="user-ops-input"
            value={query}
            onChange={(event) => onChangeQuery(event.target.value)}
            placeholder="Search AWB..."
            aria-label="Search missing AWBs"
          />
          {query && (
            <button
              type="button"
              className="user-ops-btn user-ops-btn-outline"
              style={{ minHeight: "36px", padding: "4px 10px", fontSize: "12px" }}
              onClick={() => onChangeQuery("")}
            >
              Clear
            </button>
          )}
        </div>

        {editingText && (
          <div className="user-ops-hid-paused" role="status" style={{ marginBottom: "10px" }}>
            Scanner input paused while search is focused
          </div>
        )}

        <div className="user-ops-list">
          {manifestCount === 0 ? (
            <div className="user-ops-empty">
              <FileUp size={24} aria-hidden="true" />
              <strong>No manifest loaded</strong>
              <span>Select a portal and import a file.</span>
            </div>
          ) : filteredMissing.length > 0 ? (
            filteredMissing.slice(0, 100).map((awb) => (
              <div className="user-ops-list-row" key={awb}>
                <span className="user-ops-awb">{awb}</span>
                <span className="user-ops-pill pending">Pending</span>
              </div>
            ))
          ) : (
            <div className="user-ops-empty">
              <Check size={24} aria-hidden="true" />
              <strong>
                {missing.length > 0 ? "No matching AWBs" : "All parcels scanned"}
              </strong>
              <span>
                {missing.length > 0
                  ? "Try another search."
                  : "Every manifest AWB has been scanned."}
              </span>
            </div>
          )}
        </div>

        {missing.length > 100 && (
          <div
            style={{
              marginTop: "8px",
              fontSize: "12px",
              color: "var(--u-text-muted)",
            }}
          >
            Showing first 100 of {missing.length} pending AWBs. Export missing CSV
            for the full list.
          </div>
        )}
      </section>

      <section className="user-ops-card" aria-label="Recent scan activity">
        <div className="user-ops-card-head">
          <div>
            <h3>
              <Clock3 size={18} aria-hidden="true" /> Recent activity
            </h3>
            <p>Latest scanner events ({stationTimezone}).</p>
          </div>
          <span className="user-ops-pill muted user-ops-mono">
            {events.length}
          </span>
        </div>

        <div className="user-ops-list">
          {latest.length === 0 ? (
            <div className="user-ops-empty">
              <Activity size={24} aria-hidden="true" />
              <strong>No scan activity</strong>
              <span>Scanned parcels will appear here.</span>
            </div>
          ) : (
            latest.map((ev) => (
              <div className="user-ops-list-row" key={ev.id}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "10px",
                    minWidth: 0,
                  }}
                >
                  <span className={`activity-icon ${ev.result}`}>
                    {ev.result === "accepted" ? (
                      <Check size={15} aria-hidden="true" />
                    ) : ev.result === "duplicate" ? (
                      <AlertCircle size={15} aria-hidden="true" />
                    ) : (
                      <X size={15} aria-hidden="true" />
                    )}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <strong
                      className="user-ops-mono"
                      style={{ display: "block", fontSize: "13px" }}
                    >
                      {ev.code} ({ev.source})
                    </strong>
                    <span
                      style={{
                        display: "block",
                        fontSize: "12px",
                        color: "var(--u-text-muted)",
                      }}
                    >
                      {ev.reason}
                    </span>
                  </div>
                </div>

                <time
                  className="user-ops-mono"
                  style={{
                    fontSize: "12px",
                    color: "var(--u-text-muted)",
                    whiteSpace: "nowrap",
                  }}
                >
                  {formatAlertTimestamp(ev.timeIso, stationTimezone)}
                </time>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
