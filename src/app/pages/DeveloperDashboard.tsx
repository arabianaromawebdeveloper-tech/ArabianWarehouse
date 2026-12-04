import { Activity, Cpu, Settings, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { formatAlertTimestamp } from "../alerts";
import { api } from "../auth/api";
import type {
  AppConfigEntryDto,
  DeveloperDiagnosticsDto,
  SecurityEventDto,
} from "../auth/types";

type DevTab = "diagnostics" | "security" | "config";

interface DeveloperDashboardProps {
  stationTimezone: string;
  onTimezoneUpdated: (nextTz: string) => void;
}

export default function DeveloperDashboard({
  stationTimezone,
  onTimezoneUpdated,
}: DeveloperDashboardProps) {
  const [tab, setTab] = useState<DevTab>("diagnostics");
  const [diagnostics, setDiagnostics] =
    useState<DeveloperDiagnosticsDto | null>(null);
  const [securityEvents, setSecurityEvents] = useState<SecurityEventDto[]>([]);
  const [severityFilter, setSeverityFilter] = useState<
    "" | "INFO" | "WARN" | "HIGH"
  >("");
  const [configEntries, setConfigEntries] = useState<AppConfigEntryDto[]>([]);
  const [tzInput, setTzInput] = useState(stationTimezone);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const loadDiagnostics = useCallback(async () => {
    setError(null);
    try {
      const data = await api.getDeveloperDiagnostics();
      setDiagnostics(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load diagnostics.",
      );
    }
  }, []);

  const loadSecurity = useCallback(async () => {
    setError(null);
    try {
      const res = await api.getSecurityEvents(
        severityFilter ? severityFilter : undefined,
      );
      setSecurityEvents(res.events);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load security events.",
      );
    }
  }, [severityFilter]);

  const loadConfig = useCallback(async () => {
    setError(null);
    try {
      const res = await api.getDeveloperConfig();
      setConfigEntries(res.config);
      const tzEntry = res.config.find((c) => c.key === "station_timezone");
      if (typeof tzEntry?.value === "string") {
        setTzInput(tzEntry.value);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load configuration.",
      );
    }
  }, []);

  useEffect(() => {
    if (tab === "diagnostics") void loadDiagnostics();
    else if (tab === "security") void loadSecurity();
    else void loadConfig();
  }, [tab, loadDiagnostics, loadSecurity, loadConfig]);

  const handleSaveTimezone = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setSavedMsg(null);
    try {
      const res = await api.updateDeveloperConfig({
        stationTimezone: tzInput.trim(),
      });
      setConfigEntries(res.config);
      onTimezoneUpdated(tzInput.trim());
      setSavedMsg("Runtime configuration updated.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update configuration.",
      );
    }
  };

  return (
    <div>
      <div className="admin-tabs">
        <button
          type="button"
          className={`tab-btn ${tab === "diagnostics" ? "active" : ""}`}
          onClick={() => setTab("diagnostics")}
        >
          <Cpu size={14} aria-hidden="true" /> System Diagnostics
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === "security" ? "active" : ""}`}
          onClick={() => setTab("security")}
        >
          <ShieldAlert size={14} aria-hidden="true" /> Security Monitoring
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === "config" ? "active" : ""}`}
          onClick={() => setTab("config")}
        >
          <Settings size={14} aria-hidden="true" /> Runtime Configuration
        </button>
      </div>

      {error && (
        <div className="notice notice-error" role="alert">
          <span>{error}</span>
        </div>
      )}
      {savedMsg && (
        <div className="notice notice-success" role="status">
          <span>{savedMsg}</span>
        </div>
      )}

      {tab === "diagnostics" && diagnostics && (
        <div style={{ display: "grid", gap: "16px" }}>
          <section className="stats-grid">
            <div className="stat-card">
              <div className="stat-top">
                <span>DATABASE</span>
                <Activity size={16} aria-hidden="true" />
              </div>
              <strong className={diagnostics.database.ok ? "green-text" : ""}>
                {diagnostics.database.ok ? "ONLINE" : "ERROR"}
              </strong>
              <small>{diagnostics.database.latencyMs} ms query latency</small>
            </div>
            <div className="stat-card">
              <div className="stat-top">
                <span>OBJECT STORAGE</span>
              </div>
              <strong className={diagnostics.storage.ok ? "green-text" : ""}>
                {diagnostics.storage.ok ? "READY" : "ERROR"}
              </strong>
              <small>
                {diagnostics.storage.driver}: {diagnostics.storage.detail}
              </small>
            </div>
            <div className="stat-card">
              <div className="stat-top">
                <span>SCAN SESSIONS / EVENTS</span>
              </div>
              <strong>{diagnostics.counts.scanSessionsTotal}</strong>
              <small>
                Active: {diagnostics.counts.scanSessionsActive} · Events:{" "}
                {diagnostics.counts.scanEventsTotal}
              </small>
            </div>
            <div className="stat-card">
              <div className="stat-top">
                <span>AUTH / RUNTIME</span>
              </div>
              <strong>v{diagnostics.appVersion}</strong>
              <small>
                {diagnostics.nodeVersion} · Uptime {diagnostics.uptimeSeconds}s
              </small>
            </div>
          </section>

          <div className="panel">
            <h3 style={{ fontSize: "13px", marginBottom: "10px" }}>
              Applied Migrations ({diagnostics.migrations.length})
            </h3>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Migration Version</th>
                    <th>Applied At</th>
                  </tr>
                </thead>
                <tbody>
                  {diagnostics.migrations.map((m) => (
                    <tr key={m.version}>
                      <td>{m.version}</td>
                      <td>{formatAlertTimestamp(m.appliedAt, stationTimezone)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel">
            <h3 style={{ fontSize: "13px", marginBottom: "10px" }}>
              Recent Server Errors ({diagnostics.recentErrors.length})
            </h3>
            {!diagnostics.recentErrors.length ? (
              <p style={{ fontSize: "11px", color: "#6b7a8a" }}>
                No server errors recorded in current process uptime.
              </p>
            ) : (
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Route</th>
                      <th>Message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diagnostics.recentErrors.map((e) => (
                      <tr key={`${e.time}-${e.route}-${e.message}`}>
                        <td>{formatAlertTimestamp(e.time, stationTimezone)}</td>
                        <td>{e.route}</td>
                        <td>{e.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "security" && (
        <div className="panel">
          <div className="filter-bar">
            <div className="field-group" style={{ marginBottom: 0 }}>
              <label htmlFor="sec-sev-filter">Severity Filter</label>
              <select
                id="sec-sev-filter"
                className="field-select"
                value={severityFilter}
                onChange={(e) =>
                  setSeverityFilter(
                    e.target.value as "" | "INFO" | "WARN" | "HIGH",
                  )
                }
              >
                <option value="">All severities</option>
                <option value="HIGH">HIGH</option>
                <option value="WARN">WARN</option>
                <option value="INFO">INFO</option>
              </select>
            </div>
            <button
              type="button"
              className="button button-primary"
              onClick={() => void loadSecurity()}
            >
              Refresh Events
            </button>
          </div>

          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Severity</th>
                  <th>Event</th>
                  <th>Actor / Attempted</th>
                  <th>IP</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {securityEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td>
                      {formatAlertTimestamp(ev.createdAt, stationTimezone)}
                    </td>
                    <td>{ev.severity}</td>
                    <td>{ev.eventType}</td>
                    <td>{ev.actorUserId ?? ev.attemptedUserId ?? "—"}</td>
                    <td>{ev.ipAddress}</td>
                    <td>
                      <code>{JSON.stringify(ev.detail ?? {})}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "config" && (
        <div className="panel">
          <form className="filter-bar" onSubmit={handleSaveTimezone}>
            <div className="field-group" style={{ marginBottom: 0 }}>
              <label htmlFor="dev-tz-input">Station Timezone (IANA)</label>
              <input
                id="dev-tz-input"
                className="field-input"
                value={tzInput}
                onChange={(e) => setTzInput(e.target.value)}
                placeholder="Asia/Kolkata"
              />
            </div>
            <button type="submit" className="button button-primary">
              Save Timezone
            </button>
          </form>

          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Config Key</th>
                  <th>Value</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {configEntries.map((c) => (
                  <tr key={c.key}>
                    <td>{c.key}</td>
                    <td>
                      <code>{JSON.stringify(c.value)}</code>
                    </td>
                    <td>{formatAlertTimestamp(c.updatedAt, stationTimezone)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
