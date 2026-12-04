import {
  Bell,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FolderKanban,
  Layers,
  LayoutDashboard,
  LogOut,
  Play,
  ScanBarcode,
  ShieldAlert,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { workflowApi } from "../api/workflowApi";
import { api } from "../auth/api";
import type {
  AdminOverviewResponseDto,
  AdminPortalFolderDto,
  AdminSessionDrilldownDto,
  AuditLogDto,
  AuthUser,
  ManagedUserDto,
  PortalDto,
  UserRole,
} from "../auth/types";
import { AdminAuditSection } from "../components/admin/AdminAuditSection";
import { AdminOverviewSection } from "../components/admin/AdminOverviewSection";
import {
  AdminPortalReportView,
  type PortalSubcategory,
} from "../components/admin/AdminPortalReportView";
import { AdminPortalsSection } from "../components/admin/AdminPortalsSection";
import { AdminReportsSection } from "../components/admin/AdminReportsSection";
import { AdminUsersSection } from "../components/admin/AdminUsersSection";
import {
  AdminNotificationDrawer,
  buildAdminNotifications,
} from "../components/AdminNotificationDrawer";
import { PlotReveal } from "../components/PlotReveal";
import {
  buildLegacyBackupCsv,
  clearLegacyBackup,
  type LegacyBackupData,
} from "../legacyMigration";
import { usePlotPhase } from "../ui/usePlotPhase";

type AdminTab =
  | "overview"
  | "reports"
  | "portal_report"
  | "users"
  | "portals"
  | "audit";

interface AdminDashboardProps {
  currentUser: AuthUser;
  stationTimezone: string;
  legacyBackup: LegacyBackupData | null;
  onLegacyCleared: () => void;
  onPortalsChanged: () => void;
  pendingSyncCount?: number;
  canDev?: boolean;
  onNavigateView?: (nextView: "scanner" | "admin" | "developer") => void;
  onLogout?: () => void;
}

const DEFAULT_REPORT_DATE = (tz: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());

export default function AdminDashboard({
  currentUser,
  stationTimezone,
  legacyBackup,
  onLegacyCleared,
  onPortalsChanged,
  pendingSyncCount = 0,
  canDev = false,
  onNavigateView,
  onLogout,
}: AdminDashboardProps) {
  const [tab, setTab] = useState<AdminTab>("overview");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(252);
  const [notifOpen, setNotifOpen] = useState(false);
  const [portalsMenuExpanded, setPortalsMenuExpanded] = useState(true);
  const [expandedPortalSlots, setExpandedPortalSlots] = useState<
    Record<number, boolean>
  >({ 1: true });
  const [mobilePortalMenuOpen, setMobilePortalMenuOpen] = useState(false);
  const [activePortalSlot, setActivePortalSlot] = useState<number>(1);
  const [activePortalSubcategory, setActivePortalSubcategory] =
    useState<PortalSubcategory>("daily_operations");

  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // Daily Reports & Overview state
  const [overviewDate, setOverviewDate] = useState("");
  const [overviewData, setOverviewData] =
    useState<AdminOverviewResponseDto | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const overviewSeqRef = useRef(0);
  const [reportDate, setReportDate] = useState(() =>
    DEFAULT_REPORT_DATE(stationTimezone),
  );
  const [filterUserId, setFilterUserId] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterPortalSlot, setFilterPortalSlot] = useState<number | "">("");
  const [portalFolders, setPortalFolders] = useState<AdminPortalFolderDto[]>([]);
  const [selectedPortalSlot, setSelectedPortalSlot] = useState<number>(1);
  const [inspectedSession, setInspectedSession] =
    useState<AdminSessionDrilldownDto | null>(null);
  const [inspectReturnTab, setInspectReturnTab] = useState<
    "overview" | "portal_report"
  >("overview");
  const [inspectReturnDate, setInspectReturnDate] = useState<string | null>(
    null,
  );
  const inspectSeqRef = useRef(0);
  const [loadingReports, setLoadingReports] = useState(false);
  const [reportsReady, setReportsReady] = useState(false);
  const [loadingDrilldown, setLoadingDrilldown] = useState(false);

  // Portals state
  const [portals, setPortals] = useState<PortalDto[]>([]);
  const [portalEdits, setPortalEdits] = useState<
    Record<number, { name: string; code: string; isActive: boolean }>
  >({});
  const [loadingPortals, setLoadingPortals] = useState(false);
  const [savingSlot, setSavingSlot] = useState<number | null>(null);

  // Users state
  const [users, setUsers] = useState<ManagedUserDto[]>([]);
  const [usersReady, setUsersReady] = useState(false);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [newUserId, setNewUserId] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<UserRole>("USER");
  const [issuedReset, setIssuedReset] = useState<{
    userId: string;
    resetToken: string;
    expiresAt: string;
  } | null>(null);
  const [confirmDeactivateUser, setConfirmDeactivateUser] =
    useState<ManagedUserDto | null>(null);

  // Audit logs state
  const [auditLogs, setAuditLogs] = useState<AuditLogDto[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditLimit, setAuditLimit] = useState(100);

  const plot = usePlotPhase(reportsReady);

  const loadOverview = useCallback(async () => {
    const reqSeq = ++overviewSeqRef.current;
    setLoadingOverview(true);
    setError(null);
    try {
      const res = await workflowApi.getAdminOverview(overviewDate || undefined);
      if (reqSeq !== overviewSeqRef.current) return;
      setOverviewData(res);
      setReportsReady(true);
    } catch (err) {
      if (reqSeq !== overviewSeqRef.current) return;
      setError(
        err instanceof Error ? err.message : "Failed to load admin overview.",
      );
      setReportsReady(true);
    } finally {
      if (reqSeq === overviewSeqRef.current) {
        setLoadingOverview(false);
      }
    }
  }, [overviewDate]);

  const loadReports = useCallback(async () => {
    setLoadingReports(true);
    setError(null);
    try {
      const res = await api.getDailyReports({
        date: reportDate,
        portalSlot:
          typeof filterPortalSlot === "number" ? filterPortalSlot : undefined,
        userId: filterUserId.trim() || undefined,
        status: filterStatus || undefined,
      });
      setPortalFolders(res.portals);
      setReportsReady(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load daily reports.",
      );
      setReportsReady(true);
    } finally {
      setLoadingReports(false);
    }
  }, [reportDate, filterPortalSlot, filterUserId, filterStatus]);

  const loadPortals = useCallback(async () => {
    setLoadingPortals(true);
    try {
      const res = await api.getPortals();
      setPortals(res.portals);
      const map: Record<number, { name: string; code: string; isActive: boolean }> =
        {};
      for (const p of res.portals) {
        map[p.slotNumber] = { name: p.name, code: p.code, isActive: p.isActive };
      }
      setPortalEdits(map);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load portals.");
    } finally {
      setLoadingPortals(false);
    }
  }, []);

  const loadUsers = useCallback(async (silent = false) => {
    if (!silent) setLoadingUsers(true);
    try {
      const res = await api.getUsers();
      setUsers(res.users);
      setUsersReady(true);
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : "Failed to load users.");
      }
    } finally {
      if (!silent) setLoadingUsers(false);
    }
  }, []);

  const loadAudit = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const res = await api.getAuditLogs(auditLimit);
      setAuditLogs(res.logs);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load audit logs.",
      );
    } finally {
      setLoadingAudit(false);
    }
  }, [auditLimit]);

  useEffect(() => {
    void loadPortals();
  }, [loadPortals]);

  useEffect(() => {
    if (tab === "overview") {
      void loadOverview();
      void loadUsers(true);
    } else if (tab === "reports" || tab === "portal_report") {
      void loadReports();
    } else if (tab === "portals") {
      void loadPortals();
    } else if (tab === "users") {
      void loadUsers(false);
    } else {
      void loadAudit();
    }
  }, [tab, loadOverview, loadReports, loadPortals, loadUsers, loadAudit]);

  const openSession = async (sessionId: string) => {
    const reqSeq = ++inspectSeqRef.current;
    const originTab: "overview" | "portal_report" =
      tab === "overview" ? "overview" : "portal_report";
    setError(null);
    setLoadingDrilldown(true);
    try {
      const res = await api.getAdminSessionDrilldown(sessionId, {
        awbLimit: 1,
        awbOffset: 0,
        eventLimit: 1,
      });
      if (reqSeq !== inspectSeqRef.current) {
        return;
      }
      const session = res.session;
      setInspectedSession(session);
      setInspectReturnTab(originTab);
      setInspectReturnDate(originTab === "overview" ? reportDate : null);
      setActivePortalSlot(session.portalSlot);
      setSelectedPortalSlot(session.portalSlot);
      setExpandedPortalSlots((prev) => ({
        ...prev,
        [session.portalSlot]: true,
      }));
      setActivePortalSubcategory("daily_operations");
      setReportDate(session.reportDate);
      setTab("portal_report");
      setMobilePortalMenuOpen(false);
    } catch (err) {
      if (reqSeq === inspectSeqRef.current) {
        setError(
          err instanceof Error
            ? err.message
            : "Failed to load session detail.",
        );
      }
    } finally {
      if (reqSeq === inspectSeqRef.current) {
        setLoadingDrilldown(false);
      }
    }
  };

  const handleSavePortal = async (slotNumber: number) => {
    const edit = portalEdits[slotNumber];
    if (!edit) return;
    setError(null);
    setStatusNote(null);
    setSavingSlot(slotNumber);
    try {
      await api.updatePortal(slotNumber, edit);
      setStatusNote(`Portal Slot ${slotNumber} updated.`);
      await loadPortals();
      onPortalsChanged();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update portal.",
      );
    } finally {
      setSavingSlot(null);
    }
  };

  const handleCreateUser = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setStatusNote(null);
    try {
      await api.createUser({
        userId: newUserId.trim(),
        displayName: newDisplayName.trim(),
        password: newPassword,
        role: newRole,
      });
      setNewUserId("");
      setNewDisplayName("");
      setNewPassword("");
      setStatusNote("Account created cleanly.");
      await loadUsers(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to create account.",
      );
    }
  };

  const handleChangeUserRole = async (u: ManagedUserDto, nextRole: UserRole) => {
    setError(null);
    setStatusNote(null);
    try {
      await api.updateUser(u.id, { role: nextRole });
      setStatusNote(`Updated ${u.userId} role to ${nextRole}.`);
      await loadUsers(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change role.");
    }
  };

  const executeToggleActive = async (u: ManagedUserDto) => {
    setError(null);
    setStatusNote(null);
    try {
      await api.updateUser(u.id, { isActive: !u.isActive });
      setStatusNote(
        `User ${u.userId} ${!u.isActive ? "activated" : "deactivated"}.`,
      );
      await loadUsers(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update user status.",
      );
    }
  };

  const handleToggleActive = (u: ManagedUserDto) => {
    if (u.isActive) {
      setConfirmDeactivateUser(u);
      return;
    }
    void executeToggleActive(u);
  };

  const handleIssueReset = async (u: ManagedUserDto) => {
    setError(null);
    setIssuedReset(null);
    try {
      const res = await api.issuePasswordReset(u.id);
      setIssuedReset(res);
      setStatusNote(`Issued single-use reset token for ${res.userId}.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to issue reset token.",
      );
    }
  };

  const handleDownloadLegacyCsv = () => {
    if (!legacyBackup) return;
    const csv = buildLegacyBackupCsv(legacyBackup);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "arabian-scanner-legacy-backup.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const notifications = buildAdminNotifications({
    error,
    statusNote,
    portalFolders: overviewData?.portals ?? portalFolders,
    portals,
    auditLogs,
    legacyBackup,
  });

  const sidebarPortals = useMemo<PortalDto[]>(() => {
    if (portals.length > 0) {
      return [...portals].sort((a, b) => a.slotNumber - b.slotNumber);
    }
    return portalFolders
      .map((f) => ({
        slotNumber: f.slotNumber,
        code: f.code,
        name: f.currentName,
        isActive: f.isActive,
        updatedAt: "",
      }))
      .sort((a, b) => a.slotNumber - b.slotNumber);
  }, [portals, portalFolders]);

  const selectedPortalObj: PortalDto = sidebarPortals.find(
    (p) => p.slotNumber === activePortalSlot,
  ) ??
    sidebarPortals[0] ?? {
      slotNumber: activePortalSlot,
      code: `PORTAL_${activePortalSlot}`,
      name: `Portal ${activePortalSlot}`,
      isActive: false,
      updatedAt: "",
    };

  const selectedPortalDailySessions =
    portalFolders.find((f) => f.slotNumber === activePortalSlot)?.sessions ?? [];

  const handleOpenPortalSubcategory = (
    slotNumber: number,
    subcategory: PortalSubcategory,
  ) => {
    inspectSeqRef.current += 1;
    setInspectedSession(null);
    setActivePortalSlot(slotNumber);
    setActivePortalSubcategory(subcategory);
    setExpandedPortalSlots((prev) => ({ ...prev, [slotNumber]: true }));
    setTab("portal_report");
    setMobilePortalMenuOpen(false);
  };

  const handleBackFromInspect = () => {
    inspectSeqRef.current += 1;
    setInspectedSession(null);
    if (inspectReturnTab === "overview") {
      if (inspectReturnDate) {
        setReportDate(inspectReturnDate);
      }
      setInspectReturnDate(null);
      setTab("overview");
    }
  };

  const navItems: Array<{
    id: AdminTab;
    shortLabel: string;
    accessibleLabel: string;
    icon: React.ReactNode;
    mobileOnly?: boolean;
  }> = [
    {
      id: "overview",
      shortLabel: "Overview",
      accessibleLabel: "Overview",
      icon: <LayoutDashboard size={18} aria-hidden="true" />,
    },
    {
      id: "reports",
      shortLabel: "Reports",
      accessibleLabel: "Daily Reports",
      icon: <Calendar size={18} aria-hidden="true" />,
      mobileOnly: true,
    },
    {
      id: "users",
      shortLabel: "Users",
      accessibleLabel: "User Accounts",
      icon: <Users size={18} aria-hidden="true" />,
    },
    {
      id: "portals",
      shortLabel: "Slots",
      accessibleLabel: "Portal Slots (1–5)",
      icon: <Layers size={18} aria-hidden="true" />,
    },
    {
      id: "audit",
      shortLabel: "Audit",
      accessibleLabel: "Audit Logs",
      icon: <ShieldAlert size={18} aria-hidden="true" />,
    },
  ];

  return (
    <div
      className={`admin-rki-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}
      style={{ "--rki-sidebar-width": `${sidebarWidth}px` } as React.CSSProperties}
    >
      <aside className="admin-rki-sidebar" aria-label="Admin navigation">
        <div className="admin-rki-brand">
          <div className="admin-rki-brand-id">
            <div className="admin-rki-brand-mark">
              <ScanBarcode size={20} aria-hidden="true" />
            </div>
            <div className="admin-rki-brand-text">
              <strong>ArabianScanner</strong>
              <span>Admin Operations</span>
            </div>
          </div>

          <button
            type="button"
            className="admin-rki-icon-btn"
            style={{ width: "32px", height: "32px" }}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setSidebarCollapsed((c) => !c)}
          >
            {sidebarCollapsed ? (
              <ChevronRight size={16} aria-hidden="true" />
            ) : (
              <ChevronLeft size={16} aria-hidden="true" />
            )}
          </button>
        </div>

        <nav className="admin-rki-nav">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`admin-rki-nav-btn ${item.mobileOnly ? "admin-rki-nav-btn-mobile-only" : ""} ${tab === item.id ? "active" : ""}`}
              aria-current={tab === item.id ? "page" : undefined}
              onClick={() => {
                inspectSeqRef.current += 1;
                setInspectedSession(null);
                setTab(item.id);
                setMobilePortalMenuOpen(false);
              }}
            >
              {item.icon}
              <span className="admin-rki-nav-label-short" aria-hidden="true">
                {item.shortLabel}
              </span>
              <span className="admin-rki-nav-label-full">
                {item.accessibleLabel}
              </span>
            </button>
          ))}
        </nav>

        <section
          className={`admin-rki-portal-tree ${mobilePortalMenuOpen ? "mobile-open" : ""}`}
          aria-label="Portal-wise reports navigation"
        >
          <div className="admin-rki-portal-tree-close">
            <strong style={{ fontSize: "14px" }}>Portal Reports (1–5)</strong>
            <button
              type="button"
              className="admin-rki-icon-btn"
              aria-label="Close portal menu"
              onClick={() => setMobilePortalMenuOpen(false)}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            className="admin-rki-portal-group-btn"
            aria-expanded={portalsMenuExpanded}
            onClick={() => setPortalsMenuExpanded((v) => !v)}
          >
            <span>Portals</span>
            {portalsMenuExpanded ? (
              <ChevronDown size={14} aria-hidden="true" />
            ) : (
              <ChevronRight size={14} aria-hidden="true" />
            )}
          </button>

          {portalsMenuExpanded && (
            <div className="admin-rki-portal-list">
              {sidebarPortals.map((p) => {
                const isExpanded = Boolean(expandedPortalSlots[p.slotNumber]);
                const isSlotSelected =
                  tab === "portal_report" && activePortalSlot === p.slotNumber;
                return (
                  <div key={p.slotNumber} className="admin-rki-portal-node">
                    <button
                      type="button"
                      className={`admin-rki-portal-slot-btn ${isSlotSelected ? "active" : ""}`}
                      aria-expanded={isExpanded}
                      onClick={() =>
                        setExpandedPortalSlots((prev) => ({
                          ...prev,
                          [p.slotNumber]: !prev[p.slotNumber],
                        }))
                      }
                    >
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "7px",
                          minWidth: 0,
                        }}
                      >
                        <span
                          className={`admin-rki-portal-slot-dot ${p.isActive ? "is-active" : ""}`}
                          aria-hidden="true"
                        />
                        <span>
                          {p.slotNumber}. {p.name}
                        </span>
                      </span>
                      {isExpanded ? (
                        <ChevronDown size={14} aria-hidden="true" />
                      ) : (
                        <ChevronRight size={14} aria-hidden="true" />
                      )}
                    </button>

                    {isExpanded && (
                      <div className="admin-rki-portal-sublist">
                        {(
                          [
                            ["daily_operations", "Daily Operations"],
                            ["awb_reports", "AWB Reports"],
                            ["scan_history", "Scan History"],
                          ] as const
                        ).map(([subKey, subLabel]) => {
                          const isSubActive =
                            isSlotSelected &&
                            activePortalSubcategory === subKey;
                          return (
                            <button
                              key={`${p.slotNumber}-${subKey}`}
                              type="button"
                              className={`admin-rki-portal-subbtn ${isSubActive ? "active" : ""}`}
                              aria-label={`${p.name} ${subLabel}`}
                              onClick={() =>
                                handleOpenPortalSubcategory(
                                  p.slotNumber,
                                  subKey,
                                )
                              }
                            >
                              {subLabel}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <div className="admin-rki-sidebar-footer">
          <div className="admin-rki-sidebar-meta">
            <div>
              Station TZ: <b>{stationTimezone}</b>
            </div>
            <div>
              Width:{" "}
              <input
                type="range"
                aria-label="Adjust sidebar width"
                min={210}
                max={310}
                value={sidebarWidth}
                disabled={sidebarCollapsed}
                onChange={(e) =>
                  setSidebarWidth(Number.parseInt(e.target.value, 10) || 240)
                }
                style={{ width: "100%", accentColor: "#0F766E" }}
              />
            </div>
          </div>
        </div>
      </aside>

      <div className="admin-rki-workspace">
        <PlotReveal
          phase={plot.phase}
          step={1}
          reducedMotion={plot.reducedMotion}
          ready={reportsReady}
          specCode="OPS · CTRL-ROOM"
          blueprintTitle="Admin Operations Dashboard"
        >
          <header className="admin-rki-topbar">
            <div className="admin-rki-topbar-left">
              <div className="admin-rki-mobile-mark">
                <ScanBarcode size={18} aria-hidden="true" />
              </div>
              <div className="admin-rki-title-group">
                <span className="admin-rki-eyebrow">
                  ArabianScanner · Admin Operations
                </span>
                <h1>Admin Operations Dashboard</h1>
              </div>
            </div>

            <div className="admin-rki-topbar-actions">
              {onNavigateView && (
                <fieldset
                  className="admin-rki-view-switch"
                  aria-label="Workspace mode"
                  style={{ margin: 0 }}
                >
                  <button
                    type="button"
                    className="admin-rki-switch-btn"
                    onClick={() => onNavigateView("scanner")}
                  >
                    Scanner
                  </button>
                  <button
                    type="button"
                    className="admin-rki-switch-btn active"
                    onClick={() => onNavigateView("admin")}
                  >
                    Admin
                  </button>
                  {canDev && (
                    <button
                      type="button"
                      className="admin-rki-switch-btn"
                      onClick={() => onNavigateView("developer")}
                    >
                      Developer
                    </button>
                  )}
                </fieldset>
              )}

              <span className="admin-rki-identity-pill" title="Sync & operator">
                <span
                  className={`admin-rki-sync-dot ${
                    pendingSyncCount > 0 ? "pending" : ""
                  }`}
                />
                <span>
                  {currentUser.userId} · {currentUser.role}
                </span>
              </span>

              <button
                type="button"
                className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm admin-rki-mobile-portal-trigger"
                onClick={() => setMobilePortalMenuOpen((v) => !v)}
              >
                <FolderKanban size={14} aria-hidden="true" /> Portal Reports
              </button>

              <button
                type="button"
                className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                onClick={() => plot.replay()}
                title="Replay PlotReveal blueprint animation without refeching APIs"
              >
                <Play size={14} aria-hidden="true" /> Replay
              </button>

              <button
                type="button"
                className="admin-rki-icon-btn"
                aria-label="Open notifications"
                onClick={() => setNotifOpen(true)}
              >
                <Bell size={18} aria-hidden="true" />
                {notifications.length > 0 && (
                  <span className="admin-rki-badge-count">
                    {notifications.length}
                  </span>
                )}
              </button>

              {onLogout && (
                <button
                  type="button"
                  className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                  onClick={onLogout}
                >
                  <LogOut size={14} aria-hidden="true" /> Logout
                </button>
              )}
            </div>
          </header>
        </PlotReveal>

        <main className="admin-rki-content">
          {error && (
            <div className="admin-rki-banner error" role="alert">
              <span>{error}</span>
            </div>
          )}
          {statusNote && (
            <div className="admin-rki-banner success" role="status">
              <span>{statusNote}</span>
            </div>
          )}

          <PlotReveal
            phase={plot.phase}
            step={2}
            reducedMotion={plot.reducedMotion}
            ready={reportsReady}
          >
            {tab === "overview" && (
              <AdminOverviewSection
                phase={plot.phase}
                reducedMotion={plot.reducedMotion}
                reportsReady={reportsReady}
                loadingOverview={loadingOverview}
                usersReady={usersReady}
                overviewDate={overviewDate}
                stationTimezone={stationTimezone}
                overviewData={overviewData}
                portals={portals}
                users={users}
                selectedSessionId={inspectedSession?.id ?? null}
                onChangeOverviewDate={setOverviewDate}
                onResetOverviewDate={() => setOverviewDate("")}
                onInspectSession={(id) => void openSession(id)}
                onNavigateTab={setTab}
              />
            )}

            {tab === "reports" && (
              <AdminReportsSection
                phase={plot.phase}
                reducedMotion={plot.reducedMotion}
                stationTimezone={stationTimezone}
                reportDate={reportDate}
                filterUserId={filterUserId}
                filterStatus={filterStatus}
                filterPortalSlot={filterPortalSlot}
                loadingReports={loadingReports}
                portalFolders={portalFolders}
                selectedPortalSlot={selectedPortalSlot}
                drilldown={null}
                awbOffset={0}
                awbLimit={500}
                loadingDrilldown={loadingDrilldown}
                onChangeDate={(date) => {
                  inspectSeqRef.current += 1;
                  setReportDate(date);
                  setInspectedSession(null);
                }}
                onChangeUserId={setFilterUserId}
                onChangeStatus={setFilterStatus}
                onChangePortalFilter={(slot) => {
                  inspectSeqRef.current += 1;
                  setFilterPortalSlot(slot);
                  setInspectedSession(null);
                }}
                onResetFilters={() => {
                  inspectSeqRef.current += 1;
                  setReportDate(DEFAULT_REPORT_DATE(stationTimezone));
                  setFilterUserId("");
                  setFilterStatus("");
                  setFilterPortalSlot("");
                  setInspectedSession(null);
                }}
                onRefresh={() => void loadReports()}
                onSelectFolderSlot={(slot) => {
                  setSelectedPortalSlot(slot);
                }}
                onInspectSession={(id) => void openSession(id)}
                onCloseDrilldown={() => setInspectedSession(null)}
              />
            )}

            {tab === "portal_report" && (
              <AdminPortalReportView
                key={`${activePortalSlot}-${activePortalSubcategory}-${inspectedSession?.id ?? "all"}`}
                phase={plot.phase}
                reducedMotion={plot.reducedMotion}
                portal={selectedPortalObj}
                subcategory={activePortalSubcategory}
                reportDate={reportDate}
                stationTimezone={stationTimezone}
                dailySessions={selectedPortalDailySessions}
                loadingDailySessions={loadingReports}
                inspectedSession={
                  inspectedSession?.portalSlot === activePortalSlot
                    ? inspectedSession
                    : null
                }
                loadingInspect={loadingDrilldown}
                inspectBackLabel={
                  inspectReturnTab === "overview"
                    ? "Back to Overview"
                    : "Back to Daily Operations"
                }
                onBackFromInspect={handleBackFromInspect}
                onChangeDate={(date) => {
                  inspectSeqRef.current += 1;
                  setReportDate(date);
                  setInspectedSession(null);
                }}
                onRefreshDailySessions={() => void loadReports()}
                onInspectSession={(id) => void openSession(id)}
              />
            )}

            {tab === "users" && (
              <AdminUsersSection
                phase={plot.phase}
                reducedMotion={plot.reducedMotion}
                currentUser={currentUser}
                stationTimezone={stationTimezone}
                users={users}
                loadingUsers={loadingUsers}
                newUserId={newUserId}
                newDisplayName={newDisplayName}
                newPassword={newPassword}
                newRole={newRole}
                issuedReset={issuedReset}
                onChangeNewUserId={setNewUserId}
                onChangeNewDisplayName={setNewDisplayName}
                onChangeNewPassword={setNewPassword}
                onChangeNewRole={setNewRole}
                onCreateUser={handleCreateUser}
                onChangeUserRole={(u, role) => void handleChangeUserRole(u, role)}
                onToggleActive={handleToggleActive}
                onIssueReset={(u) => void handleIssueReset(u)}
              />
            )}

            {tab === "portals" && (
              <AdminPortalsSection
                phase={plot.phase}
                reducedMotion={plot.reducedMotion}
                portals={portals}
                portalEdits={portalEdits}
                loadingPortals={loadingPortals}
                savingSlot={savingSlot}
                onChangePortalEdit={(slot, draft) =>
                  setPortalEdits((prev) => ({ ...prev, [slot]: draft }))
                }
                onSavePortal={(slot) => void handleSavePortal(slot)}
              />
            )}

            {tab === "audit" && (
              <AdminAuditSection
                phase={plot.phase}
                reducedMotion={plot.reducedMotion}
                stationTimezone={stationTimezone}
                auditLogs={auditLogs}
                loadingAudit={loadingAudit}
                auditLimit={auditLimit}
                legacyBackup={legacyBackup}
                onChangeAuditLimit={setAuditLimit}
                onRefreshAudit={() => void loadAudit()}
                onDownloadLegacyCsv={handleDownloadLegacyCsv}
                onDiscardLegacyBackup={() => {
                  clearLegacyBackup();
                  onLegacyCleared();
                }}
              />
            )}
          </PlotReveal>
        </main>
      </div>

      <AdminNotificationDrawer
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        stationTimezone={stationTimezone}
        error={error}
        statusNote={statusNote}
        portalFolders={overviewData?.portals ?? portalFolders}
        portals={portals}
        auditLogs={auditLogs}
        legacyBackup={legacyBackup}
      />

      {confirmDeactivateUser && (
        <div className="admin-rki-modal-host">
          <button
            type="button"
            className="admin-rki-backdrop-btn"
            aria-label="Cancel account deactivation"
            onClick={() => setConfirmDeactivateUser(null)}
          />
          <div
            className="modal-card"
            role="alertdialog"
            aria-modal="true"
            aria-label="Confirm account deactivation"
          >
            <h3 style={{ margin: "0 0 8px", fontSize: "16px" }}>
              Deactivate account {confirmDeactivateUser.userId}?
            </h3>
            <p
              style={{
                margin: "0 0 16px",
                fontSize: "13px",
                color: "#475569",
                lineHeight: 1.5,
              }}
            >
              Active sessions for {confirmDeactivateUser.userId} will be revoked
              immediately. Historical scan and audit records remain preserved.
            </p>
            <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end" }}>
              <button
                type="button"
                className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                onClick={() => setConfirmDeactivateUser(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="admin-rki-btn admin-rki-btn-danger admin-rki-btn-sm"
                onClick={() => {
                  const target = confirmDeactivateUser;
                  setConfirmDeactivateUser(null);
                  void executeToggleActive(target);
                }}
              >
                Confirm Deactivate
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
