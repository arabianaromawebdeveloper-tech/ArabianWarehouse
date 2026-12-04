import {
  Activity,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FolderKanban,
  RefreshCw,
  Search,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatAlertTimestamp } from "../../alerts";
import { api } from "../../auth/api";
import type {
  AdminDailySessionDto,
  AdminPortalAwbReportResponseDto,
  AdminPortalEventsReportResponseDto,
  AdminSessionDrilldownDto,
  PortalDto,
  ScanResultType,
  ScanSource,
} from "../../auth/types";
import type { PlotPhase } from "../../ui/usePlotPhase";
import { PlotReveal } from "../PlotReveal";

export type PortalSubcategory =
  | "daily_operations"
  | "awb_reports"
  | "scan_history";

export type PortalReportTab = "awbs" | "events";

interface AdminPortalReportViewProps {
  phase: PlotPhase;
  reducedMotion: boolean;
  portal: PortalDto;
  subcategory: PortalSubcategory;
  reportDate: string;
  stationTimezone: string;
  dailySessions: AdminDailySessionDto[];
  loadingDailySessions: boolean;
  inspectedSession: AdminSessionDrilldownDto | null;
  loadingInspect?: boolean;
  inspectBackLabel?: string;
  onBackFromInspect: () => void;
  onChangeDate: (date: string) => void;
  onRefreshDailySessions: () => void;
  onInspectSession: (sessionId: string) => void;
}

const SUBCATEGORY_LABEL: Record<PortalSubcategory, string> = {
  daily_operations: "Daily Operations",
  awb_reports: "AWB Reports",
  scan_history: "Scan History",
};

export function AdminPortalReportView({
  phase,
  reducedMotion,
  portal,
  subcategory,
  reportDate,
  stationTimezone,
  dailySessions,
  loadingDailySessions,
  inspectedSession,
  loadingInspect = false,
  inspectBackLabel = "Back",
  onBackFromInspect,
  onChangeDate,
  onRefreshDailySessions,
  onInspectSession,
}: AdminPortalReportViewProps) {
  const [activeTab, setActiveTab] = useState<PortalReportTab>(
    subcategory === "scan_history" ? "events" : "awbs",
  );
  const scopedSessionId = inspectedSession?.id;
  const awbSeqRef = useRef(0);
  const eventSeqRef = useRef(0);

  // Tab 1: Original AWB List state
  const [awbSearch, setAwbSearch] = useState("");
  const [awbStatus, setAwbStatus] = useState<"" | "PENDING" | "SCANNED">("");
  const [awbOffset, setAwbOffset] = useState(0);
  const awbLimit = 50;
  const [awbData, setAwbData] =
    useState<AdminPortalAwbReportResponseDto | null>(null);
  const [awbLoading, setAwbLoading] = useState(false);
  const [awbError, setAwbError] = useState<string | null>(null);

  // Tab 2: Scan Event state
  const [eventSearch, setEventSearch] = useState("");
  const [eventResult, setEventResult] = useState<ScanResultType | "">("");
  const [eventSource, setEventSource] = useState<ScanSource | "">("");
  const [eventOffset, setEventOffset] = useState(0);
  const eventLimit = 50;
  const [eventData, setEventData] =
    useState<AdminPortalEventsReportResponseDto | null>(null);
  const [eventLoading, setEventLoading] = useState(false);
  const [eventError, setEventError] = useState<string | null>(null);

  const loadAwbs = useCallback(async () => {
    const reqSeq = ++awbSeqRef.current;
    setAwbLoading(true);
    setAwbError(null);
    try {
      const res = await api.getAdminPortalAwbs(portal.slotNumber, {
        date: reportDate,
        status: awbStatus,
        search: awbSearch,
        sessionId: scopedSessionId,
        limit: awbLimit,
        offset: awbOffset,
      });
      if (reqSeq === awbSeqRef.current) {
        setAwbData(res);
      }
    } catch (err) {
      if (reqSeq === awbSeqRef.current) {
        setAwbError(
          err instanceof Error
            ? err.message
            : "Failed to load original AWB records.",
        );
      }
    } finally {
      if (reqSeq === awbSeqRef.current) {
        setAwbLoading(false);
      }
    }
  }, [
    portal.slotNumber,
    reportDate,
    awbStatus,
    awbSearch,
    scopedSessionId,
    awbOffset,
  ]);

  const loadEvents = useCallback(async () => {
    const reqSeq = ++eventSeqRef.current;
    setEventLoading(true);
    setEventError(null);
    try {
      const res = await api.getAdminPortalEvents(portal.slotNumber, {
        date: reportDate,
        result: eventResult,
        source: eventSource,
        search: eventSearch,
        sessionId: scopedSessionId,
        limit: eventLimit,
        offset: eventOffset,
      });
      if (reqSeq === eventSeqRef.current) {
        setEventData(res);
      }
    } catch (err) {
      if (reqSeq === eventSeqRef.current) {
        setEventError(
          err instanceof Error ? err.message : "Failed to load scan events.",
        );
      }
    } finally {
      if (reqSeq === eventSeqRef.current) {
        setEventLoading(false);
      }
    }
  }, [
    portal.slotNumber,
    reportDate,
    eventResult,
    eventSource,
    eventSearch,
    scopedSessionId,
    eventOffset,
  ]);

  useEffect(() => {
    if (activeTab === "awbs") {
      void loadAwbs();
    } else {
      void loadEvents();
    }
  }, [activeTab, loadAwbs, loadEvents]);

  const handleRefreshAll = () => {
    onRefreshDailySessions();
    if (activeTab === "awbs") {
      void loadAwbs();
    } else {
      void loadEvents();
    }
  };

  const awbTotal = awbData?.totalCount ?? 0;
  const eventTotal = eventData?.totalCount ?? 0;

  return (
    <PlotReveal
      phase={phase}
      step={3}
      reducedMotion={reducedMotion}
      ready={!awbLoading && !eventLoading}
      specCode={`PORTAL-0${portal.slotNumber} · ${portal.code}`}
      blueprintTitle={`${portal.name} — ${SUBCATEGORY_LABEL[subcategory]}`}
    >
      <div style={{ display: "grid", gap: "14px" }}>
        {/* Header & Date Selector */}
        <section className="admin-rki-card">
          <div className="admin-rki-portal-ws-head">
            <div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  flexWrap: "wrap",
                  marginBottom: "4px",
                }}
              >
                <span className="admin-rki-eyebrow">
                  Slot {portal.slotNumber} · {SUBCATEGORY_LABEL[subcategory]}
                </span>
                <span
                  className={`admin-rki-pill ${
                    portal.isActive ? "active" : "muted"
                  }`}
                >
                  {portal.isActive ? "ACTIVE" : "INACTIVE"}
                </span>
              </div>
              <h2 style={{ margin: 0, fontSize: "18px", fontWeight: 800 }}>
                {portal.name} ({portal.code})
              </h2>
            </div>

            <div className="admin-rki-portal-ws-date">
              <div className="admin-rki-field">
                <label htmlFor="portal-report-date">
                  Operational Date ({stationTimezone})
                </label>
                <input
                  id="portal-report-date"
                  className="admin-rki-input"
                  type="date"
                  value={reportDate}
                  onChange={(e) => {
                    setAwbOffset(0);
                    setEventOffset(0);
                    onChangeDate(e.target.value);
                  }}
                />
              </div>
              <button
                type="button"
                className="admin-rki-btn admin-rki-btn-primary"
                onClick={handleRefreshAll}
                disabled={awbLoading || eventLoading || loadingDailySessions}
              >
                <RefreshCw size={15} aria-hidden="true" /> Refresh
              </button>
            </div>
          </div>

          {subcategory === "daily_operations" && (
            <div style={{ marginTop: "14px", paddingTop: "14px", borderTop: "1px solid var(--rki-border-soft)" }}>
              {inspectedSession && (
                <section
                  aria-label="Inspected session details"
                  style={{
                    padding: "14px",
                    marginBottom: "16px",
                    borderRadius: "10px",
                    border: "1px solid var(--rki-teal-border)",
                    background: "var(--rki-surface-soft)",
                    display: "grid",
                    gap: "12px",
                  }}
                >
                  <div className="admin-rki-card-head" style={{ marginBottom: 0 }}>
                    <div>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "8px",
                          flexWrap: "wrap",
                          marginBottom: "4px",
                        }}
                      >
                        <span className="admin-rki-eyebrow">
                          Session Inspection · Slot {inspectedSession.portalSlot}
                        </span>
                        <span
                          className={`admin-rki-pill ${
                            inspectedSession.status === "ACTIVE"
                              ? "active"
                              : "muted"
                          }`}
                        >
                          {inspectedSession.status}
                        </span>
                        <span className="admin-rki-pill muted">
                          Snapshot: {inspectedSession.portalNameSnapshot} (
                          {inspectedSession.portalCodeSnapshot})
                        </span>
                      </div>
                      <h3 style={{ margin: 0 }}>
                        {inspectedSession.manifest.fileName}
                      </h3>
                      <p style={{ margin: "4px 0 0" }}>
                        Date: <b>{inspectedSession.reportDate}</b> · Uploaded by{" "}
                        <b>{inspectedSession.manifest.uploadedByUserId}</b> at{" "}
                        {formatAlertTimestamp(
                          inspectedSession.manifest.uploadedAt,
                          stationTimezone,
                        )}{" "}
                        · Created by <b>{inspectedSession.createdByUserId}</b>
                      </p>
                    </div>

                    <div
                      style={{
                        display: "flex",
                        gap: "8px",
                        flexWrap: "wrap",
                        alignItems: "center",
                      }}
                    >
                      <button
                        type="button"
                        className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                        onClick={onBackFromInspect}
                        disabled={loadingInspect}
                      >
                        <ArrowLeft size={14} aria-hidden="true" />{" "}
                        {inspectBackLabel}
                      </button>
                      <a
                        className="admin-rki-btn admin-rki-btn-primary admin-rki-btn-sm"
                        href={`/api/admin/manifests/${inspectedSession.manifestId}/download`}
                      >
                        <Download size={14} aria-hidden="true" /> Original File
                      </a>
                    </div>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      gap: "12px",
                      flexWrap: "wrap",
                      fontSize: "12px",
                      color: "var(--rki-text-sec)",
                    }}
                  >
                    <span>
                      AWBs:{" "}
                      <b className="admin-rki-mono">
                        {inspectedSession.counts.scannedCount}/
                        {inspectedSession.counts.totalAwbs}
                      </b>{" "}
                      ({inspectedSession.counts.pendingCount} pending)
                    </span>
                    <span>
                      Dup / Inv / Unk:{" "}
                      <b className="admin-rki-mono">
                        {inspectedSession.counts.duplicateCount} /{" "}
                        {inspectedSession.counts.invalidCount} /{" "}
                        {inspectedSession.counts.unknownCount}
                      </b>
                    </span>
                    <span>
                      SHA-256:{" "}
                      <code className="admin-rki-mono">
                        {inspectedSession.manifest.sha256.slice(0, 16)}…
                      </code>
                    </span>
                    <span>
                      Exports:{" "}
                      <b className="admin-rki-mono">
                        {inspectedSession.exports.length}
                      </b>
                    </span>
                  </div>

                  {inspectedSession.taskEvents &&
                    inspectedSession.taskEvents.length > 0 && (
                      <div
                        style={{
                          borderTop: "1px solid var(--rki-border-soft)",
                          paddingTop: "10px",
                          display: "grid",
                          gap: "6px",
                        }}
                      >
                        <strong style={{ fontSize: "12px" }}>
                          Task Completion Record ({inspectedSession.taskEvents.length})
                        </strong>
                        {inspectedSession.taskEvents.map((ev) => (
                          <div
                            key={ev.id}
                            style={{
                              display: "grid",
                              gap: "4px",
                              fontSize: "12px",
                              padding: "8px 10px",
                              borderRadius: "6px",
                              background: "var(--rki-surface)",
                              border: "1px solid var(--rki-border-soft)",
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
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "8px",
                                  flexWrap: "wrap",
                                }}
                              >
                                <span className="admin-rki-pill active">
                                  COMPLETED
                                </span>
                                <span className="admin-rki-mono">
                                  {ev.actorUserId}
                                </span>
                                {ev.actorDisplayName && (
                                  <span>({ev.actorDisplayName})</span>
                                )}
                              </div>
                              <time
                                className="admin-rki-mono"
                                style={{ color: "var(--rki-text-muted)" }}
                              >
                                {formatAlertTimestamp(
                                  ev.recordedAt,
                                  stationTimezone,
                                )}
                              </time>
                            </div>
                            <div>
                              <b>Reason:</b> {ev.reason}
                            </div>
                            {ev.remarks?.trim() && (
                              <div style={{ color: "var(--rki-text-sec)" }}>
                                <b>Remarks:</b> {ev.remarks}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                </section>
              )}

              <div className="admin-rki-card-head">
                <div>
                  <h3>
                    <FolderKanban size={16} aria-hidden="true" /> Daily
                    Operations Summary ({reportDate})
                  </h3>
                  <p>
                    Manifests and scan sessions strictly scoped to Slot{" "}
                    {portal.slotNumber} on {reportDate}.
                  </p>
                </div>
              </div>

              {loadingDailySessions ? (
                <div className="admin-rki-skeleton-bar" style={{ width: "65%" }} />
              ) : dailySessions.length === 0 ? (
                <div
                  style={{
                    fontSize: "13px",
                    color: "var(--rki-text-muted)",
                    padding: "8px 0",
                  }}
                >
                  No upload sessions recorded for {portal.name} on {reportDate}.
                </div>
              ) : (
                <section
                  className="admin-rki-table-wrap is-card-mobile"
                  aria-label="Portal daily sessions summary"
                >
                  <table className="admin-rki-table admin-rki-table-responsive">
                    <thead>
                      <tr>
                        <th>Portal Snapshot</th>
                        <th>Manifest File</th>
                        <th>Uploaded By</th>
                        <th>Scanned / Total</th>
                        <th>Dup / Inv / Unk</th>
                        <th>Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dailySessions.map((s) => (
                        <tr
                          key={s.id}
                          className={
                            inspectedSession?.id === s.id ? "selected-row" : ""
                          }
                        >
                          <td data-label="Snapshot">
                            {s.portalNameAtUpload} ({s.portalCodeAtUpload})
                          </td>
                          <td data-label="File" className="admin-rki-mono">
                            {s.fileName}
                          </td>
                          <td data-label="Uploaded By">{s.uploadedByUserId}</td>
                          <td data-label="Scanned" className="admin-rki-mono">
                            {s.scannedCount} / {s.totalAwbs}
                          </td>
                          <td data-label="Exceptions" className="admin-rki-mono">
                            {s.duplicateCount} / {s.invalidCount} /{" "}
                            {s.unknownCount}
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
                          <td data-label="Actions">
                            <div className="admin-rki-row-actions">
                              <button
                                type="button"
                                className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                                onClick={() => onInspectSession(s.id)}
                              >
                                Inspect
                              </button>
                              <a
                                className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                                href={`/api/admin/manifests/${s.manifestId}/download`}
                              >
                                <Download size={14} aria-hidden="true" /> File
                              </a>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              )}
            </div>
          )}
        </section>

        {/* Two Primary Workspace Tabs: Original AWB List & Scan Event */}
        <section className="admin-rki-card">
          {inspectedSession && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "8px",
                flexWrap: "wrap",
                marginBottom: "10px",
                fontSize: "12px",
                color: "var(--rki-teal)",
                fontWeight: 700,
              }}
            >
              <span>
                Scoped to selected session: {inspectedSession.manifest.fileName}{" "}
                ({inspectedSession.portalNameSnapshot} ·{" "}
                {inspectedSession.reportDate})
              </span>
            </div>
          )}
          <div
            className="admin-rki-ws-tabs"
            role="tablist"
            aria-label="Portal report views"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "awbs"}
              className={`admin-rki-ws-tab ${activeTab === "awbs" ? "active" : ""}`}
              onClick={() => setActiveTab("awbs")}
            >
              <FileSpreadsheet size={16} aria-hidden="true" />
              Original AWB List
              {awbData && (
                <span className="admin-rki-pill muted admin-rki-mono">
                  {awbData.summary.totalAwbs}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "events"}
              className={`admin-rki-ws-tab ${activeTab === "events" ? "active" : ""}`}
              onClick={() => setActiveTab("events")}
            >
              <Activity size={16} aria-hidden="true" />
              Scan Event
              {eventData && (
                <span className="admin-rki-pill muted admin-rki-mono">
                  {eventData.counts.totalEvents}
                </span>
              )}
            </button>
          </div>

          {activeTab === "awbs" ? (
            <div role="tabpanel" aria-label="Original AWB List">
              <div className="admin-rki-filters" style={{ marginBottom: "12px" }}>
                <div className="admin-rki-field">
                  <label htmlFor="portal-awb-search">
                    Search AWB, Manifest, or Operator
                  </label>
                  <div style={{ position: "relative" }}>
                    <input
                      id="portal-awb-search"
                      className="admin-rki-input"
                      value={awbSearch}
                      onChange={(e) => {
                        setAwbSearch(e.target.value);
                        setAwbOffset(0);
                      }}
                      placeholder="Filter AWB number..."
                      style={{ paddingLeft: "34px" }}
                    />
                    <Search
                      size={15}
                      aria-hidden="true"
                      style={{
                        position: "absolute",
                        left: "11px",
                        top: "50%",
                        transform: "translateY(-50%)",
                        color: "var(--rki-text-muted)",
                      }}
                    />
                  </div>
                </div>

                <div className="admin-rki-field">
                  <label htmlFor="portal-awb-status">AWB Status</label>
                  <select
                    id="portal-awb-status"
                    className="admin-rki-select"
                    value={awbStatus}
                    onChange={(e) => {
                      setAwbStatus(
                        e.target.value as "" | "PENDING" | "SCANNED",
                      );
                      setAwbOffset(0);
                    }}
                  >
                    <option value="">All ({awbData?.summary.totalAwbs ?? 0})</option>
                    <option value="PENDING">
                      PENDING ({awbData?.summary.pendingCount ?? 0})
                    </option>
                    <option value="SCANNED">
                      SCANNED ({awbData?.summary.scannedCount ?? 0})
                    </option>
                  </select>
                </div>
              </div>

              {awbError && (
                <div className="admin-rki-banner error" role="alert" style={{ marginBottom: "12px" }}>
                  <span>{awbError}</span>
                  <button
                    type="button"
                    className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                    onClick={() => void loadAwbs()}
                  >
                    Retry
                  </button>
                </div>
              )}

              {awbLoading ? (
                <div style={{ display: "grid", gap: "10px", padding: "12px 0" }}>
                  <div className="admin-rki-skeleton-bar" style={{ width: "90%" }} />
                  <div className="admin-rki-skeleton-bar" style={{ width: "75%" }} />
                  <div className="admin-rki-skeleton-bar" style={{ width: "80%" }} />
                </div>
              ) : !awbData || awbData.items.length === 0 ? (
                <div className="admin-rki-empty">
                  <FileSpreadsheet size={24} aria-hidden="true" />
                  <strong>
                    No original AWB records for {portal.name} on {reportDate}
                  </strong>
                  <span>
                    Upload a manifest to Slot {portal.slotNumber} or adjust your
                    date/search filters.
                  </span>
                </div>
              ) : (
                <>
                  <section
                    className="admin-rki-table-wrap is-card-mobile"
                    aria-label="Original AWB List records"
                  >
                    <table className="admin-rki-table admin-rki-table-responsive">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>AWB Number</th>
                          <th>Status</th>
                          <th>Manifest File</th>
                          <th>Portal Snapshot</th>
                          <th>Uploaded By</th>
                          <th>Uploaded At</th>
                          <th>Scanned By</th>
                          <th>Scanned At</th>
                        </tr>
                      </thead>
                      <tbody>
                        {awbData.items.map((item) => (
                          <tr key={`${item.sessionId}-${item.awb}`}>
                            <td data-label="#" className="admin-rki-mono">
                              {item.lineOrder}
                            </td>
                            <td data-label="AWB Number" className="admin-rki-mono">
                              <b>{item.awb}</b>
                            </td>
                            <td data-label="Status">
                              <span
                                className={`admin-rki-pill ${
                                  item.status === "SCANNED"
                                    ? "accepted"
                                    : "warning"
                                }`}
                              >
                                {item.status}
                              </span>
                            </td>
                            <td data-label="Manifest File" className="admin-rki-mono">
                              {item.fileName}
                            </td>
                            <td data-label="Portal Snapshot">
                              {item.portalNameSnapshot}
                            </td>
                            <td data-label="Uploaded By">
                              {item.uploadedByUserId}
                            </td>
                            <td data-label="Uploaded At" className="admin-rki-mono">
                              {formatAlertTimestamp(
                                item.uploadedAt,
                                stationTimezone,
                              )}
                            </td>
                            <td data-label="Scanned By">
                              {item.firstScannedByUserId ?? "—"}
                            </td>
                            <td data-label="Scanned At" className="admin-rki-mono">
                              {item.firstScannedAt
                                ? formatAlertTimestamp(
                                    item.firstScannedAt,
                                    stationTimezone,
                                  )
                                : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>

                  <div className="admin-rki-pagination">
                    <span>
                      Showing {awbOffset + 1}–
                      {Math.min(awbOffset + awbData.items.length, awbTotal)} of{" "}
                      {awbTotal} AWBs
                    </span>
                    <div style={{ display: "flex", gap: "6px" }}>
                      <button
                        type="button"
                        className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                        disabled={awbOffset === 0 || awbLoading}
                        onClick={() =>
                          setAwbOffset((prev) => Math.max(0, prev - awbLimit))
                        }
                      >
                        <ChevronLeft size={14} aria-hidden="true" /> Prev
                      </button>
                      <button
                        type="button"
                        className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                        disabled={
                          awbOffset + awbLimit >= awbTotal || awbLoading
                        }
                        onClick={() => setAwbOffset((prev) => prev + awbLimit)}
                      >
                        Next <ChevronRight size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div role="tabpanel" aria-label="Scan Event">
              {eventData && (
                <div
                  style={{
                    display: "flex",
                    gap: "8px",
                    flexWrap: "wrap",
                    marginBottom: "12px",
                  }}
                >
                  <span className="admin-rki-pill accepted">
                    Accepted: {eventData.counts.accepted}
                  </span>
                  <span className="admin-rki-pill duplicate">
                    Duplicate: {eventData.counts.duplicate}
                  </span>
                  <span className="admin-rki-pill invalid">
                    Invalid: {eventData.counts.invalid}
                  </span>
                  <span className="admin-rki-pill unknown">
                    Unknown: {eventData.counts.unknown}
                  </span>
                </div>
              )}

              <div className="admin-rki-filters" style={{ marginBottom: "12px" }}>
                <div className="admin-rki-field">
                  <label htmlFor="portal-event-search">
                    Search AWB, Operator, or Manifest
                  </label>
                  <div style={{ position: "relative" }}>
                    <input
                      id="portal-event-search"
                      className="admin-rki-input"
                      value={eventSearch}
                      onChange={(e) => {
                        setEventSearch(e.target.value);
                        setEventOffset(0);
                      }}
                      placeholder="Filter scan events..."
                      style={{ paddingLeft: "34px" }}
                    />
                    <Search
                      size={15}
                      aria-hidden="true"
                      style={{
                        position: "absolute",
                        left: "11px",
                        top: "50%",
                        transform: "translateY(-50%)",
                        color: "var(--rki-text-muted)",
                      }}
                    />
                  </div>
                </div>

                <div className="admin-rki-field">
                  <label htmlFor="portal-event-result">Scan Result</label>
                  <select
                    id="portal-event-result"
                    className="admin-rki-select"
                    value={eventResult}
                    onChange={(e) => {
                      setEventResult(e.target.value as ScanResultType | "");
                      setEventOffset(0);
                    }}
                  >
                    <option value="">All results</option>
                    <option value="accepted">accepted</option>
                    <option value="duplicate">duplicate</option>
                    <option value="invalid">invalid</option>
                    <option value="unknown">unknown</option>
                  </select>
                </div>

                <div className="admin-rki-field">
                  <label htmlFor="portal-event-source">Scanner Type</label>
                  <select
                    id="portal-event-source"
                    className="admin-rki-select"
                    value={eventSource}
                    onChange={(e) => {
                      setEventSource(e.target.value as ScanSource | "");
                      setEventOffset(0);
                    }}
                  >
                    <option value="">All sources</option>
                    <option value="hid">HID</option>
                    <option value="camera">Camera</option>
                  </select>
                </div>
              </div>

              {eventError && (
                <div className="admin-rki-banner error" role="alert" style={{ marginBottom: "12px" }}>
                  <span>{eventError}</span>
                  <button
                    type="button"
                    className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                    onClick={() => void loadEvents()}
                  >
                    Retry
                  </button>
                </div>
              )}

              {eventLoading ? (
                <div style={{ display: "grid", gap: "10px", padding: "12px 0" }}>
                  <div className="admin-rki-skeleton-bar" style={{ width: "90%" }} />
                  <div className="admin-rki-skeleton-bar" style={{ width: "70%" }} />
                </div>
              ) : !eventData || eventData.events.length === 0 ? (
                <div className="admin-rki-empty">
                  <Activity size={24} aria-hidden="true" />
                  <strong>
                    No scan events recorded for {portal.name} on {reportDate}
                  </strong>
                  <span>
                    Verify the operational date or filter criteria above.
                  </span>
                </div>
              ) : (
                <>
                  <section
                    className="admin-rki-table-wrap is-card-mobile"
                    aria-label="Scan Event history records"
                  >
                    <table className="admin-rki-table admin-rki-table-responsive">
                      <thead>
                        <tr>
                          <th>Timestamp</th>
                          <th>AWB Number</th>
                          <th>Scan Result</th>
                          <th>Scanner Type</th>
                          <th>Operator</th>
                          <th>Manifest File</th>
                          <th>Portal Snapshot</th>
                          <th>Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {eventData.events.map((ev) => (
                          <tr key={ev.clientEventId}>
                            <td data-label="Timestamp" className="admin-rki-mono">
                              {formatAlertTimestamp(
                                ev.serverRecordedAt,
                                stationTimezone,
                              )}
                            </td>
                            <td data-label="AWB Number" className="admin-rki-mono">
                              <b>{ev.awb}</b>
                            </td>
                            <td data-label="Scan Result">
                              <span className={`admin-rki-pill ${ev.result}`}>
                                {ev.result}
                              </span>
                            </td>
                            <td data-label="Scanner Type">
                              <span className="admin-rki-pill muted">
                                {ev.source.toUpperCase()}
                              </span>
                            </td>
                            <td data-label="Operator">{ev.userId}</td>
                            <td data-label="Manifest File" className="admin-rki-mono">
                              {ev.fileName}
                            </td>
                            <td data-label="Portal Snapshot">
                              {ev.portalNameSnapshot}
                            </td>
                            <td data-label="Reason">{ev.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>

                  <div className="admin-rki-pagination">
                    <span>
                      Showing {eventOffset + 1}–
                      {Math.min(eventOffset + eventData.events.length, eventTotal)}{" "}
                      of {eventTotal} events
                    </span>
                    <div style={{ display: "flex", gap: "6px" }}>
                      <button
                        type="button"
                        className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                        disabled={eventOffset === 0 || eventLoading}
                        onClick={() =>
                          setEventOffset((prev) =>
                            Math.max(0, prev - eventLimit),
                          )
                        }
                      >
                        <ChevronLeft size={14} aria-hidden="true" /> Prev
                      </button>
                      <button
                        type="button"
                        className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                        disabled={
                          eventOffset + eventLimit >= eventTotal || eventLoading
                        }
                        onClick={() =>
                          setEventOffset((prev) => prev + eventLimit)
                        }
                      >
                        Next <ChevronRight size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      </div>
    </PlotReveal>
  );
}
