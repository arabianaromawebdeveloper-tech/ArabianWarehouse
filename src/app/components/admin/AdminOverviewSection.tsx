import {
  Activity,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  FolderKanban,
  Layers,
  RotateCcw,
  ScanBarcode,
  Users,
} from "lucide-react";
import { formatAlertTimestamp } from "../../alerts";
import type {
  AdminDailySessionDto,
  AdminOverviewResponseDto,
  AdminPortalFolderDto,
  ManagedUserDto,
  PortalDto,
} from "../../auth/types";
import type { PlotPhase } from "../../ui/usePlotPhase";
import { PlotCountUp, PlotReveal } from "../PlotReveal";

interface AdminOverviewSectionProps {
  phase: PlotPhase;
  reducedMotion: boolean;
  reportsReady: boolean;
  loadingOverview: boolean;
  usersReady: boolean;
  overviewDate: string;
  stationTimezone: string;
  overviewData: AdminOverviewResponseDto | null;
  portals: PortalDto[];
  users: ManagedUserDto[];
  selectedSessionId: string | null;
  onChangeOverviewDate: (nextDate: string) => void;
  onResetOverviewDate: () => void;
  onInspectSession: (sessionId: string) => void;
  onNavigateTab: (tab: "overview" | "users" | "portals" | "audit") => void;
}

export function AdminOverviewSection({
  phase,
  reducedMotion,
  reportsReady,
  loadingOverview,
  usersReady,
  overviewDate,
  stationTimezone,
  overviewData,
  portals,
  users,
  selectedSessionId,
  onChangeOverviewDate,
  onResetOverviewDate,
  onInspectSession,
  onNavigateTab,
}: AdminOverviewSectionProps) {
  const isDateFiltered =
    overviewDate.trim().length > 0 && overviewData?.mode === "date";
  const scopeLabel = isDateFiltered
    ? `Date: ${overviewData?.date ?? overviewDate} (${stationTimezone})`
    : "Full Historical Overview (All Dates)";

  const portalFolders: AdminPortalFolderDto[] = overviewData?.portals ?? [];
  const allSessions: AdminDailySessionDto[] = (
    overviewData?.sessions ?? portalFolders.flatMap((f) => f.sessions)
  )
    .slice()
    .sort((a, b) => Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt));

  const summary = overviewData?.summary;
  const totalSessions = summary?.totalSessions ?? allSessions.length;
  const activeSessions =
    summary?.activeSessions ??
    allSessions.filter((s) => s.status === "ACTIVE").length;
  const completedSessions =
    summary?.completedSessions ?? Math.max(0, totalSessions - activeSessions);
  const totalAwbs =
    summary?.totalAwbs ??
    portalFolders.reduce((sum, f) => sum + f.totalAwbs, 0);
  const scannedTotal =
    summary?.scannedCount ??
    portalFolders.reduce((sum, f) => sum + f.scannedCount, 0);
  const acceptedTotal =
    summary?.acceptedCount ??
    allSessions.reduce((sum, s) => sum + s.acceptedCount, 0);
  const duplicateTotal =
    summary?.duplicateCount ??
    allSessions.reduce((sum, s) => sum + s.duplicateCount, 0);
  const invalidTotal =
    summary?.invalidCount ??
    allSessions.reduce((sum, s) => sum + s.invalidCount, 0);
  const unknownTotal =
    summary?.unknownCount ??
    allSessions.reduce((sum, s) => sum + s.unknownCount, 0);
  const exceptionTotal = duplicateTotal + invalidTotal + unknownTotal;

  const activeUsers = users.filter((u) => u.isActive).length;
  const effectivePortals =
    portals.length > 0
      ? portals
      : portalFolders.map((f) => ({
          slotNumber: f.slotNumber,
          code: f.code,
          name: f.currentName,
          isActive: f.isActive,
          updatedAt: "",
        }));
  const activePortals = effectivePortals.filter((p) => p.isActive).length;

  const taskHistory = overviewData?.taskHistory ?? [];

  return (
    <>
      <section
        className="admin-rki-card"
        aria-label="Overview operational scope"
        style={{ marginBottom: "14px" }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "space-between",
            gap: "12px",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "grid", gap: "4px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <span className="admin-rki-eyebrow">Operations Scope</span>
              <span
                className={`admin-rki-pill ${isDateFiltered ? "active" : "muted"}`}
              >
                {scopeLabel}
              </span>
            </div>
            <h2 style={{ margin: 0, fontSize: "17px", fontWeight: 800 }}>
              {isDateFiltered
                ? `Overview for ${overviewData?.date ?? overviewDate}`
                : "Full Station Overview — All Historical Operations"}
            </h2>
            <p style={{ margin: 0, fontSize: "12px", color: "var(--rki-text-muted)" }}>
              {isDateFiltered
                ? `Showing all station sessions, KPIs, and task outcomes recorded on ${overviewData?.date ?? overviewDate} (${stationTimezone}).`
                : `Showing cumulative totals across all operational dates (${stationTimezone}). Choose a date to view a single day.`}
            </p>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "flex-end",
              gap: "8px",
              flexWrap: "wrap",
            }}
          >
            <div className="admin-rki-field" style={{ minWidth: "175px" }}>
              <label htmlFor="overview-date-filter">
                <Calendar size={12} aria-hidden="true" /> Overview Date (
                {stationTimezone})
              </label>
              <input
                id="overview-date-filter"
                className="admin-rki-input"
                type="date"
                value={overviewDate}
                disabled={loadingOverview}
                onChange={(e) => onChangeOverviewDate(e.target.value)}
              />
            </div>

            {overviewDate.trim().length > 0 && (
              <button
                type="button"
                className="admin-rki-btn admin-rki-btn-primary"
                onClick={onResetOverviewDate}
                disabled={loadingOverview}
              >
                <RotateCcw size={15} aria-hidden="true" />
                Back to Full Overview
              </button>
            )}
          </div>
        </div>
      </section>

      <PlotReveal
        phase={phase}
        step={3}
        reducedMotion={reducedMotion}
        ready={reportsReady}
        specCode="SEC-01 · METRICS"
        blueprintTitle="Operational Telemetry"
      >
        <section className="admin-rki-kpi-grid" aria-label="Operational summary">
          <div className="admin-rki-kpi-card accent-teal">
            <div className="admin-rki-kpi-top">
              <span>Total Scan Sessions</span>
              <span className="admin-rki-kpi-icon">
                <ScanBarcode size={16} aria-hidden="true" />
              </span>
            </div>
            <div className="admin-rki-kpi-value">
              <PlotCountUp
                value={totalSessions}
                ready={reportsReady}
                phase={phase}
                reducedMotion={reducedMotion}
              />
            </div>
            <div className="admin-rki-kpi-sub">
              {activeSessions} active · {completedSessions} completed (
              {isDateFiltered ? overviewData?.date : "All Dates"})
            </div>
          </div>

          <div className="admin-rki-kpi-card">
            <div className="admin-rki-kpi-top">
              <span>Total Active Users</span>
              <span className="admin-rki-kpi-icon">
                <Users size={16} aria-hidden="true" />
              </span>
            </div>
            <div className="admin-rki-kpi-value">
              <PlotCountUp
                value={activeUsers}
                ready={usersReady}
                phase={phase}
                reducedMotion={reducedMotion}
              />
            </div>
            <div className="admin-rki-kpi-sub">
              {usersReady
                ? `${users.length} permitted account(s)`
                : "Open User Accounts to sync"}
            </div>
          </div>

          <div className="admin-rki-kpi-card">
            <div className="admin-rki-kpi-top">
              <span>Accepted AWBs</span>
              <span className="admin-rki-kpi-icon">
                <CheckCircle2 size={16} aria-hidden="true" />
              </span>
            </div>
            <div className="admin-rki-kpi-value">
              <PlotCountUp
                value={acceptedTotal}
                ready={reportsReady}
                phase={phase}
                reducedMotion={reducedMotion}
              />
            </div>
            <div className="admin-rki-kpi-sub">
              {scannedTotal.toLocaleString()} / {totalAwbs.toLocaleString()} manifest AWBs
            </div>
          </div>

          <div className="admin-rki-kpi-card">
            <div className="admin-rki-kpi-top">
              <span>Duplicate / Invalid / Unknown</span>
              <span className="admin-rki-kpi-icon">
                <AlertTriangle size={16} aria-hidden="true" />
              </span>
            </div>
            <div className="admin-rki-kpi-value">
              <PlotCountUp
                value={exceptionTotal}
                ready={reportsReady}
                phase={phase}
                reducedMotion={reducedMotion}
              />
            </div>
            <div className="admin-rki-kpi-sub">
              {duplicateTotal} dup · {invalidTotal} inv · {unknownTotal} unk
            </div>
          </div>

          <div className="admin-rki-kpi-card">
            <div className="admin-rki-kpi-top">
              <span>Portal Active Status</span>
              <span className="admin-rki-kpi-icon">
                <Layers size={16} aria-hidden="true" />
              </span>
            </div>
            <div className="admin-rki-kpi-value">
              <PlotCountUp
                value={activePortals}
                ready={reportsReady || portals.length > 0}
                phase={phase}
                reducedMotion={reducedMotion}
                suffix=" / 5"
              />
            </div>
            <div className="admin-rki-kpi-sub">
              {Math.max(0, 5 - activePortals)} inactive slot placeholder(s)
            </div>
          </div>
        </section>
      </PlotReveal>

      <PlotReveal
        phase={phase}
        step={4}
        reducedMotion={reducedMotion}
        ready={reportsReady}
        specCode="SEC-02 · OPERATIONS"
        blueprintTitle="Sessions & Portal Health"
      >
        <div className="admin-rki-overview-split">
          <section className="admin-rki-card">
            <div className="admin-rki-card-head">
              <div>
                <h3>
                  <FolderKanban size={17} aria-hidden="true" />{" "}
                  {isDateFiltered
                    ? `Operations Sessions (${overviewData?.date ?? overviewDate})`
                    : "All Operational Sessions (Historical Overview)"}
                </h3>
                <p>
                  {isDateFiltered
                    ? `All sessions recorded on ${overviewData?.date ?? overviewDate}. Select Inspect for item, event, and export drill-down.`
                    : "Live server session summary across all five portal slots. Select Inspect for item, event, and export drill-down."}
                </p>
              </div>
            </div>

            {!reportsReady ? (
              <div style={{ display: "grid", gap: "10px" }}>
                <div className="admin-rki-skeleton-bar" style={{ width: "85%" }} />
                <div className="admin-rki-skeleton-bar" style={{ width: "65%" }} />
                <div className="admin-rki-skeleton-bar" style={{ width: "75%" }} />
              </div>
            ) : allSessions.length === 0 ? (
              <div className="admin-rki-empty">
                <ScanBarcode size={24} aria-hidden="true" />
                <strong>
                  {isDateFiltered
                    ? `No scan sessions on ${overviewData?.date ?? overviewDate}`
                    : "No scan sessions recorded yet"}
                </strong>
                <span>
                  Manifest uploads and station scanning activity for this scope
                  will appear automatically.
                </span>
              </div>
            ) : (
              <section
                className="admin-rki-table-wrap is-card-mobile"
                aria-label="Overview operations sessions"
              >
                <table className="admin-rki-table admin-rki-table-responsive">
                  <thead>
                    <tr>
                      <th>Portal Snapshot</th>
                      <th>Manifest File</th>
                      <th>Date</th>
                      <th>Uploaded By</th>
                      <th>Progress</th>
                      <th>Status / Outcome</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(isDateFiltered ? allSessions : allSessions.slice(0, 12)).map(
                      (s) => (
                        <tr
                          key={s.id}
                          className={
                            selectedSessionId === s.id ? "selected-row" : ""
                          }
                        >
                          <td data-label="Portal">
                            Slot {s.portalSlot}: {s.portalNameAtUpload}
                          </td>
                          <td
                            data-label="Manifest File"
                            className="admin-rki-mono"
                          >
                            {s.fileName}
                          </td>
                          <td data-label="Date" className="admin-rki-mono">
                            {s.reportDate ?? "—"}
                          </td>
                          <td data-label="Uploaded By">{s.uploadedByUserId}</td>
                          <td data-label="Progress" className="admin-rki-mono">
                            {s.scannedCount}/{s.totalAwbs}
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
                          <td data-label="Action">
                            <button
                              type="button"
                              className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                              onClick={() => onInspectSession(s.id)}
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </section>
            )}
          </section>

          <section className="admin-rki-card">
            <div className="admin-rki-card-head">
              <div>
                <h3>
                  <Activity size={17} aria-hidden="true" />{" "}
                  {isDateFiltered
                    ? `Portal Breakdown (${overviewData?.date ?? overviewDate})`
                    : "Recent Scan Activity & Portal Status"}
                </h3>
                <p>
                  Five permanent slots ({stationTimezone}) · {scopeLabel}
                </p>
              </div>
              <button
                type="button"
                className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                onClick={() => onNavigateTab("portals")}
              >
                Manage Slots
              </button>
            </div>

            <div style={{ display: "grid", gap: "8px", marginBottom: "14px" }}>
              {portalFolders.map((folder) => (
                <div
                  key={folder.slotNumber}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "8px",
                    padding: "9px 10px",
                    borderRadius: "8px",
                    border: "1px solid var(--rki-border-soft)",
                    background: "var(--rki-surface-soft)",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ fontSize: "13px" }}>
                      {folder.slotNumber}. {folder.currentName}
                    </strong>
                    <div
                      style={{
                        fontSize: "12px",
                        color: "var(--rki-text-muted)",
                      }}
                    >
                      {folder.sessionCount} session(s) · {folder.scannedCount}/
                      {folder.totalAwbs} AWBs
                    </div>
                  </div>
                  <span
                    className={`admin-rki-pill ${
                      folder.isActive ? "active" : "muted"
                    }`}
                  >
                    {folder.isActive ? "ACTIVE" : "INACTIVE"}
                  </span>
                </div>
              ))}
            </div>

            {allSessions.length > 0 && (
              <div style={{ display: "grid", gap: "8px" }}>
                <strong
                  style={{
                    fontSize: "12px",
                    color: "var(--rki-text-sec)",
                    textTransform: "uppercase",
                    letterSpacing: "0.04em",
                  }}
                >
                  Recent Session Uploads
                </strong>
                {allSessions.slice(0, 4).map((s) => (
                  <div
                    key={`act-${s.id}`}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "8px",
                      fontSize: "12px",
                      borderBottom: "1px solid var(--rki-border-soft)",
                      paddingBottom: "6px",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <strong>
                        Slot {s.portalSlot}: {s.portalNameAtUpload}
                      </strong>
                      <div style={{ color: "var(--rki-text-muted)" }}>
                        {s.uploadedByUserId} · {s.scannedCount}/{s.totalAwbs}{" "}
                        AWBs · {s.status}
                      </div>
                    </div>
                    <time
                      className="admin-rki-mono"
                      style={{
                        fontSize: "11px",
                        color: "var(--rki-text-muted)",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {formatAlertTimestamp(s.uploadedAt, stationTimezone)}
                    </time>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </PlotReveal>

      <PlotReveal
        phase={phase}
        step={5}
        reducedMotion={reducedMotion}
        ready={reportsReady}
        specCode="SEC-03 · TASK OUTCOMES"
        blueprintTitle="Task Completion & Pending History"
      >
        <section
          className="admin-rki-card"
          aria-label="Task Completion History"
          style={{ marginTop: "14px" }}
        >
          <div className="admin-rki-card-head">
            <div>
              <h3>
                <ClipboardCheck size={17} aria-hidden="true" /> Task Completion
                History ({scopeLabel})
              </h3>
              <p>
                Append-only server-timestamped task completions with operator
                identity, historical portal snapshot, reason, and remarks.
              </p>
            </div>
          </div>

          {!reportsReady ? (
            <div className="admin-rki-skeleton-bar" style={{ width: "70%" }} />
          ) : taskHistory.length === 0 ? (
            <div className="admin-rki-empty">
              <ClipboardCheck size={24} aria-hidden="true" />
              <strong>No task completion records in this view</strong>
              <span>
                Submitted Task Completion forms will appear here
                chronologically.
              </span>
            </div>
          ) : (
            <section
              className="admin-rki-table-wrap is-card-mobile"
              aria-label="Task completion history records"
            >
              <table className="admin-rki-table admin-rki-table-responsive">
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>User ID &amp; Name</th>
                    <th>Portal &amp; Slot</th>
                    <th>Session &amp; Manifest</th>
                    <th>Reason</th>
                    <th>Remarks</th>
                    <th>Timestamp ({stationTimezone})</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {taskHistory.map((item) => (
                    <tr key={item.id}>
                      <td data-label="Status">
                        <span className="admin-rki-pill active">
                          COMPLETED
                        </span>
                      </td>
                      <td data-label="User">
                        <div className="admin-rki-mono">{item.actorUserId}</div>
                        {item.actorDisplayName && (
                          <div
                            style={{
                              fontSize: "12px",
                              color: "var(--rki-text-sec)",
                            }}
                          >
                            {item.actorDisplayName}
                          </div>
                        )}
                      </td>
                      <td data-label="Portal">
                        Slot {item.portalSlot}: {item.portalNameSnapshot}
                        {item.currentPortalName &&
                          item.currentPortalName !== item.portalNameSnapshot && (
                            <div
                              style={{
                                fontSize: "11px",
                                color: "var(--rki-text-muted)",
                              }}
                            >
                              Current slot name: {item.currentPortalName}
                            </div>
                          )}
                      </td>
                      <td data-label="Session &amp; Manifest">
                        <div className="admin-rki-mono">{item.fileName}</div>
                        {item.scanSessionId && (
                          <div
                            className="admin-rki-mono"
                            style={{
                              fontSize: "11px",
                              color: "var(--rki-text-muted)",
                            }}
                          >
                            {item.scanSessionId.slice(0, 8)}… ·{" "}
                            {item.scannedCount ?? 0}/{item.totalAwbs ?? 0} AWBs ·{" "}
                            {item.reportDate}
                          </div>
                        )}
                      </td>
                      <td data-label="Reason" style={{ maxWidth: "260px" }}>
                        {item.reason}
                      </td>
                      <td data-label="Remarks" style={{ maxWidth: "260px" }}>
                        {item.remarks?.trim() ? item.remarks : "—"}
                      </td>
                      <td data-label="Timestamp" className="admin-rki-mono">
                        {formatAlertTimestamp(item.recordedAt, stationTimezone)}
                      </td>
                      <td data-label="Action">
                        {item.scanSessionId && (
                          <button
                            type="button"
                            className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                            onClick={() =>
                              onInspectSession(item.scanSessionId as string)
                            }
                          >
                            Inspect
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </section>
      </PlotReveal>
    </>
  );
}
