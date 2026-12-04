import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Folder,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import { useState } from "react";
import { formatAlertTimestamp } from "../../alerts";
import type {
  AdminPortalFolderDto,
  AdminSessionDrilldownDto,
} from "../../auth/types";
import type { PlotPhase } from "../../ui/usePlotPhase";
import { AdminSplitPane } from "../AdminSplitPane";
import { PlotReveal } from "../PlotReveal";

interface AdminReportsSectionProps {
  phase: PlotPhase;
  reducedMotion: boolean;
  stationTimezone: string;
  reportDate: string;
  filterUserId: string;
  filterStatus: string;
  filterPortalSlot: number | "";
  loadingReports: boolean;
  portalFolders: AdminPortalFolderDto[];
  selectedPortalSlot: number;
  drilldown: AdminSessionDrilldownDto | null;
  awbOffset: number;
  awbLimit: number;
  loadingDrilldown: boolean;
  onChangeDate: (date: string) => void;
  onChangeUserId: (userId: string) => void;
  onChangeStatus: (status: string) => void;
  onChangePortalFilter: (slot: number | "") => void;
  onResetFilters: () => void;
  onRefresh: () => void;
  onSelectFolderSlot: (slot: number) => void;
  onInspectSession: (sessionId: string, awbOffset?: number) => void;
  onCloseDrilldown: () => void;
}

export function AdminReportsSection({
  phase,
  reducedMotion,
  stationTimezone,
  reportDate,
  filterUserId,
  filterStatus,
  filterPortalSlot,
  loadingReports,
  portalFolders,
  selectedPortalSlot,
  drilldown,
  awbOffset,
  awbLimit,
  loadingDrilldown,
  onChangeDate,
  onChangeUserId,
  onChangeStatus,
  onChangePortalFilter,
  onResetFilters,
  onRefresh,
  onSelectFolderSlot,
  onInspectSession,
  onCloseDrilldown,
}: AdminReportsSectionProps) {
  const [splitPct, setSplitPct] = useState(52);
  const [awbStatusFilter, setAwbStatusFilter] = useState<
    "ALL" | "SCANNED" | "PENDING"
  >("ALL");
  const [eventResultFilter, setEventResultFilter] = useState<string>("");

  const activeFolder =
    portalFolders.find((f) => f.slotNumber === selectedPortalSlot) ??
    portalFolders[0] ??
    null;

  const filteredItems =
    drilldown?.items.filter((item) =>
      awbStatusFilter === "ALL" ? true : item.status === awbStatusFilter,
    ) ?? [];

  const filteredEvents =
    drilldown?.events.filter((ev) =>
      eventResultFilter ? ev.result === eventResultFilter : true,
    ) ?? [];

  const totalAwbsCount = drilldown?.counts.totalAwbs ?? 0;
  const hasPrevAwbPage = awbOffset > 0;
  const hasNextAwbPage = awbOffset + awbLimit < totalAwbsCount;

  const sessionsListPane = (
    <div className="admin-rki-card">
      <div className="admin-rki-filters" style={{ marginBottom: "14px" }}>
        <div className="admin-rki-field">
          <label htmlFor="admin-report-date">
            Operational Date ({stationTimezone})
          </label>
          <input
            id="admin-report-date"
            className="admin-rki-input"
            type="date"
            value={reportDate}
            onChange={(e) => onChangeDate(e.target.value)}
          />
        </div>

        <div className="admin-rki-field">
          <label htmlFor="admin-filter-portal">Portal Slot Filter</label>
          <select
            id="admin-filter-portal"
            className="admin-rki-select"
            value={filterPortalSlot}
            onChange={(e) => {
              const raw = e.target.value;
              onChangePortalFilter(raw ? Number.parseInt(raw, 10) : "");
            }}
          >
            <option value="">All 5 portals</option>
            {portalFolders.map((p) => (
              <option key={p.slotNumber} value={p.slotNumber}>
                Slot {p.slotNumber}: {p.currentName}
              </option>
            ))}
          </select>
        </div>

        <div className="admin-rki-field">
          <label htmlFor="admin-filter-user">User ID</label>
          <input
            id="admin-filter-user"
            className="admin-rki-input"
            type="text"
            value={filterUserId}
            onChange={(e) => onChangeUserId(e.target.value)}
            placeholder="Optional operator ID"
          />
        </div>

        <div className="admin-rki-field">
          <label htmlFor="admin-filter-status">Session Status</label>
          <select
            id="admin-filter-status"
            className="admin-rki-select"
            value={filterStatus}
            onChange={(e) => onChangeStatus(e.target.value)}
          >
            <option value="">All statuses</option>
            <option value="ACTIVE">ACTIVE</option>
            <option value="COMPLETED">COMPLETED</option>
          </select>
        </div>

        <div className="admin-rki-filter-actions">
          <button
            type="button"
            className="admin-rki-btn admin-rki-btn-primary"
            onClick={onRefresh}
            disabled={loadingReports}
          >
            <RefreshCw size={15} aria-hidden="true" />
            {loadingReports ? "Loading..." : "Refresh Reports"}
          </button>
          <button
            type="button"
            className="admin-rki-btn admin-rki-btn-outline"
            onClick={onResetFilters}
          >
            <RotateCcw size={15} aria-hidden="true" /> Reset
          </button>
        </div>
      </div>

      <div className="admin-rki-portal-grid" style={{ marginBottom: "14px" }}>
        {portalFolders.map((folder) => (
          <button
            key={folder.slotNumber}
            type="button"
            className={`admin-rki-folder-btn ${
              selectedPortalSlot === folder.slotNumber ? "selected" : ""
            }`}
            onClick={() => onSelectFolderSlot(folder.slotNumber)}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <strong
                style={{
                  fontSize: "13px",
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                <Folder size={14} aria-hidden="true" />
                {folder.slotNumber}. {folder.currentName}
              </strong>
              <span
                className={`admin-rki-pill ${
                  folder.isActive ? "active" : "muted"
                }`}
              >
                {folder.isActive ? "ACTIVE" : "INACTIVE"}
              </span>
            </div>
            <div style={{ fontSize: "12px", color: "var(--rki-text-sec)" }}>
              Sessions: <b className="admin-rki-mono">{folder.sessionCount}</b> ·
              AWBs: <b className="admin-rki-mono">{folder.totalAwbs}</b>
            </div>
            <div style={{ fontSize: "12px", color: "var(--rki-text-muted)" }}>
              Scanned {folder.scannedCount} · Pending {folder.pendingCount}
            </div>
          </button>
        ))}
      </div>

      {activeFolder && (
        <div>
          <div className="admin-rki-card-head">
            <div>
              <h3>
                Slot {activeFolder.slotNumber}: {activeFolder.currentName} —{" "}
                {reportDate} ({activeFolder.sessions.length} session(s))
              </h3>
            </div>
          </div>

          {!activeFolder.sessions.length ? (
            <div className="admin-rki-empty">
              <FileSpreadsheet size={24} aria-hidden="true" />
              <strong>No sessions on {reportDate}</strong>
              <span>
                Upload &amp; scan records for this portal slot will appear here.
              </span>
            </div>
          ) : (
            <section
              className="admin-rki-table-wrap is-card-mobile"
              aria-label="Portal daily sessions"
            >
              <table className="admin-rki-table admin-rki-table-responsive">
                <thead>
                  <tr>
                    <th>Portal Snapshot</th>
                    <th>Manifest File</th>
                    <th>Uploaded By</th>
                    <th>Uploaded At</th>
                    <th>Scanners</th>
                    <th>Totals (S/P/T)</th>
                    <th>Dup / Inv / Unk</th>
                    <th>Status</th>
                    <th>Exports</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {activeFolder.sessions.map((s) => (
                    <tr
                      key={s.id}
                      className={drilldown?.id === s.id ? "selected-row" : ""}
                    >
                      <td data-label="Portal">
                        Slot {s.portalSlot}: {s.portalNameAtUpload}
                      </td>
                      <td data-label="Manifest File" className="admin-rki-mono">
                        {s.fileName}
                      </td>
                      <td data-label="Uploaded By">{s.uploadedByUserId}</td>
                      <td data-label="Uploaded At" className="admin-rki-mono">
                        {formatAlertTimestamp(s.uploadedAt, stationTimezone)}
                      </td>
                      <td data-label="Scanners">
                        {s.scanningUserIds.length
                          ? s.scanningUserIds.join(", ")
                          : s.createdByUserId}
                      </td>
                      <td data-label="Totals (S/P/T)" className="admin-rki-mono">
                        {s.scannedCount} / {s.pendingCount} / {s.totalAwbs}
                      </td>
                      <td data-label="Exceptions" className="admin-rki-mono">
                        {s.duplicateCount} / {s.invalidCount} / {s.unknownCount}
                      </td>
                      <td data-label="Status">
                        <span
                          className={`admin-rki-pill ${
                            s.status === "ACTIVE" ? "active" : "muted"
                          }`}
                        >
                          {s.status}
                        </span>
                      </td>
                      <td data-label="Exports" className="admin-rki-mono">
                        {s.exportCount}
                      </td>
                      <td data-label="Action">
                        <button
                          type="button"
                          className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                          onClick={() => onInspectSession(s.id, 0)}
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>
      )}
    </div>
  );

  const drilldownPane = drilldown ? (
    <section
      className="admin-rki-card"
      aria-label="Session drill-down inspector"
    >
      <div className="admin-rki-card-head">
        <div>
          <h3>
            Session Drill-Down: Slot {drilldown.portalSlot} (
            {drilldown.portalNameSnapshot})
          </h3>
          <p>
            File: <span className="admin-rki-mono">{drilldown.manifest.fileName}</span>{" "}
            · SHA-256:{" "}
            <code className="admin-rki-mono">
              {drilldown.manifest.sha256.slice(0, 16)}…
            </code>
          </p>
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <a
            className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
            href={`/api/admin/manifests/${drilldown.manifestId}/download`}
          >
            <Download size={14} aria-hidden="true" /> Original File
          </a>
          <button
            type="button"
            className="admin-rki-icon-btn"
            aria-label="Close session inspector"
            onClick={onCloseDrilldown}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {loadingDrilldown && (
        <div style={{ marginBottom: "10px", fontSize: "12px", color: "var(--rki-teal)" }}>
          Loading session detail page...
        </div>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
          gap: "10px",
          padding: "10px 12px",
          borderRadius: "8px",
          background: "var(--rki-surface-soft)",
          border: "1px solid var(--rki-border-soft)",
          marginBottom: "14px",
          fontSize: "12px",
        }}
      >
        <div>
          <b>Uploaded By:</b> {drilldown.manifest.uploadedByUserId}
          <br />
          <b>Uploaded:</b>{" "}
          {formatAlertTimestamp(drilldown.manifest.uploadedAt, stationTimezone)}
        </div>
        <div>
          <b>Started:</b>{" "}
          {drilldown.startedAt
            ? formatAlertTimestamp(drilldown.startedAt, stationTimezone)
            : "Not started"}
          <br />
          <b>Completed:</b>{" "}
          {drilldown.completedAt
            ? formatAlertTimestamp(drilldown.completedAt, stationTimezone)
            : "Active"}
        </div>
        <div>
          <b>Items:</b> Total {drilldown.counts.totalAwbs} · Scanned{" "}
          {drilldown.counts.scannedCount} · Pending{" "}
          {drilldown.counts.pendingCount}
          <br />
          <b>Import Ignored:</b> {drilldown.manifest.duplicatesIgnored} dup /{" "}
          {drilldown.manifest.invalidIgnored} invalid
        </div>
        <div>
          <b>Scan Attempts:</b> Acc {drilldown.counts.acceptedCount} · Dup{" "}
          {drilldown.counts.duplicateCount} · Inv {drilldown.counts.invalidCount} ·
          Unk {drilldown.counts.unknownCount}
        </div>
      </div>

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "8px",
          flexWrap: "wrap",
          marginBottom: "8px",
        }}
      >
        <h4 style={{ margin: 0, fontSize: "13px" }}>
          Original AWB List ({drilldown.items.length} shown of {totalAwbsCount})
        </h4>
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          {(["ALL", "SCANNED", "PENDING"] as const).map((statusOpt) => (
            <button
              key={statusOpt}
              type="button"
              className={`admin-rki-btn admin-rki-btn-sm ${
                awbStatusFilter === statusOpt
                  ? "admin-rki-btn-primary"
                  : "admin-rki-btn-outline"
              }`}
              onClick={() => setAwbStatusFilter(statusOpt)}
            >
              {statusOpt}
            </button>
          ))}
        </div>
      </div>

      <section
        className="admin-rki-table-wrap"
        style={{ maxHeight: "240px", marginBottom: "8px" }}
        aria-label="Original AWB list table"
      >
        <table className="admin-rki-table">
          <thead>
            <tr>
              <th>#</th>
              <th>AWB</th>
              <th>Status</th>
              <th>Scanned By</th>
              <th>Scanned At</th>
            </tr>
          </thead>
          <tbody>
            {filteredItems.map((item) => (
              <tr key={item.awb}>
                <td className="admin-rki-mono">{item.lineOrder}</td>
                <td className="admin-rki-mono">{item.awb}</td>
                <td>
                  <span
                    className={`admin-rki-pill ${
                      item.status === "SCANNED" ? "accepted" : "warning"
                    }`}
                  >
                    {item.status}
                  </span>
                </td>
                <td>{item.firstScannedByUserId ?? "—"}</td>
                <td className="admin-rki-mono">
                  {item.firstScannedAt
                    ? formatAlertTimestamp(item.firstScannedAt, stationTimezone)
                    : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {(hasPrevAwbPage || hasNextAwbPage) && (
        <div className="admin-rki-pagination" style={{ marginBottom: "12px" }}>
          <span>
            AWB rows {awbOffset + 1}–
            {Math.min(awbOffset + drilldown.items.length, totalAwbsCount)} of{" "}
            {totalAwbsCount}
          </span>
          <div style={{ display: "flex", gap: "6px" }}>
            <button
              type="button"
              className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
              disabled={!hasPrevAwbPage || loadingDrilldown}
              onClick={() =>
                onInspectSession(drilldown.id, Math.max(0, awbOffset - awbLimit))
              }
            >
              <ChevronLeft size={14} aria-hidden="true" /> Prev
            </button>
            <button
              type="button"
              className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
              disabled={!hasNextAwbPage || loadingDrilldown}
              onClick={() => onInspectSession(drilldown.id, awbOffset + awbLimit)}
            >
              Next <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "8px",
          flexWrap: "wrap",
          marginBottom: "8px",
        }}
      >
        <h4 style={{ margin: 0, fontSize: "13px" }}>
          Scan Event Ledger ({filteredEvents.length})
        </h4>
        <select
          aria-label="Filter scan events by result"
          className="admin-rki-select"
          style={{ width: "auto", minWidth: "140px", minHeight: "34px" }}
          value={eventResultFilter}
          onChange={(e) => setEventResultFilter(e.target.value)}
        >
          <option value="">All results</option>
          <option value="accepted">accepted</option>
          <option value="duplicate">duplicate</option>
          <option value="invalid">invalid</option>
          <option value="unknown">unknown</option>
        </select>
      </div>

      <section
        className="admin-rki-table-wrap"
        style={{ maxHeight: "220px", marginBottom: "14px" }}
        aria-label="Scan event ledger table"
      >
        <table className="admin-rki-table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Operator</th>
              <th>Source</th>
              <th>AWB</th>
              <th>Result</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            {filteredEvents.map((ev) => (
              <tr key={ev.clientEventId}>
                <td className="admin-rki-mono">
                  {formatAlertTimestamp(ev.serverRecordedAt, stationTimezone)}
                </td>
                <td>{ev.userId}</td>
                <td>{ev.source}</td>
                <td className="admin-rki-mono">{ev.awb}</td>
                <td>
                  <span className={`admin-rki-pill ${ev.result}`}>
                    {ev.result}
                  </span>
                </td>
                <td>{ev.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <h4 style={{ margin: "0 0 8px", fontSize: "13px" }}>
        Export History ({drilldown.exports.length})
      </h4>
      <section
        className="admin-rki-table-wrap"
        aria-label="Export history table"
      >
        <table className="admin-rki-table">
          <thead>
            <tr>
              <th>Exported At</th>
              <th>Exporter</th>
              <th>Type</th>
              <th>Filename</th>
              <th>Rows</th>
            </tr>
          </thead>
          <tbody>
            {drilldown.exports.map((ex) => (
              <tr key={ex.id}>
                <td className="admin-rki-mono">
                  {formatAlertTimestamp(ex.exportedAt, stationTimezone)}
                </td>
                <td>{ex.exportedByUserId}</td>
                <td>{ex.exportType}</td>
                <td className="admin-rki-mono">{ex.fileName}</td>
                <td className="admin-rki-mono">{ex.rowCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </section>
  ) : null;

  return (
    <PlotReveal
      phase={phase}
      step={4}
      reducedMotion={reducedMotion}
      ready={!loadingReports}
      specCode="SEC-02 · REPORTS"
      blueprintTitle="Daily Operations Reports"
    >
      {drilldownPane ? (
        <AdminSplitPane
          orientation="horizontal"
          ariaLabel="Resize daily reports list and session drill-down inspector"
          controlsId="admin-reports-list-pane"
          valuePct={splitPct}
          minPct={30}
          maxPct={75}
          defaultPct={52}
          onChangePct={setSplitPct}
          primary={sessionsListPane}
          secondary={drilldownPane}
        />
      ) : (
        sessionsListPane
      )}
    </PlotReveal>
  );
}
