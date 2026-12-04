import { Check, Copy, KeyRound, Search, UserPlus, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { formatAlertTimestamp } from "../../alerts";
import type { AuthUser, ManagedUserDto, UserRole } from "../../auth/types";
import type { PlotPhase } from "../../ui/usePlotPhase";
import { PlotReveal } from "../PlotReveal";

interface AdminUsersSectionProps {
  phase: PlotPhase;
  reducedMotion: boolean;
  currentUser: AuthUser;
  stationTimezone: string;
  users: ManagedUserDto[];
  loadingUsers: boolean;
  newUserId: string;
  newDisplayName: string;
  newPassword: string;
  newRole: UserRole;
  issuedReset: {
    userId: string;
    resetToken: string;
    expiresAt: string;
  } | null;
  onChangeNewUserId: (val: string) => void;
  onChangeNewDisplayName: (val: string) => void;
  onChangeNewPassword: (val: string) => void;
  onChangeNewRole: (val: UserRole) => void;
  onCreateUser: (event: React.FormEvent) => void;
  onChangeUserRole: (u: ManagedUserDto, role: UserRole) => void;
  onToggleActive: (u: ManagedUserDto) => void;
  onIssueReset: (u: ManagedUserDto) => void;
}

export function AdminUsersSection({
  phase,
  reducedMotion,
  currentUser,
  stationTimezone,
  users,
  loadingUsers,
  newUserId,
  newDisplayName,
  newPassword,
  newRole,
  issuedReset,
  onChangeNewUserId,
  onChangeNewDisplayName,
  onChangeNewPassword,
  onChangeNewRole,
  onCreateUser,
  onChangeUserRole,
  onToggleActive,
  onIssueReset,
}: AdminUsersSectionProps) {
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(0);
  const [copiedToken, setCopiedToken] = useState(false);
  const pageSize = 25;

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter && u.role !== roleFilter) return false;
      if (statusFilter === "active" && !u.isActive) return false;
      if (statusFilter === "inactive" && u.isActive) return false;
      if (
        q &&
        !u.userId.toLowerCase().includes(q) &&
        !u.displayName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [users, search, roleFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const pagedUsers = filteredUsers.slice(
    safePage * pageSize,
    safePage * pageSize + pageSize,
  );

  const handleCopyToken = async (token: string) => {
    try {
      await navigator.clipboard?.writeText(token);
      setCopiedToken(true);
      window.setTimeout(() => setCopiedToken(false), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  return (
    <PlotReveal
      phase={phase}
      step={5}
      reducedMotion={reducedMotion}
      ready={!loadingUsers}
      specCode="SEC-03 · ACCOUNTS"
      blueprintTitle="User Accounts"
    >
      <div style={{ display: "grid", gap: "14px" }}>
        <section className="admin-rki-card">
          <div className="admin-rki-card-head">
            <div>
              <h3>
                <UserPlus size={16} aria-hidden="true" /> Create Account
              </h3>
              <p>
                {currentUser.role === "DEVELOPER"
                  ? "Create USER, ADMIN, or DEVELOPER accounts."
                  : "Admin can create USER and ADMIN accounts only."}
              </p>
            </div>
          </div>

          <form className="admin-rki-filters" onSubmit={onCreateUser}>
            <div className="admin-rki-field">
              <label htmlFor="new-user-id">User ID</label>
              <input
                id="new-user-id"
                className="admin-rki-input"
                value={newUserId}
                onChange={(e) => onChangeNewUserId(e.target.value)}
                placeholder="e.g. OP102"
              />
            </div>

            <div className="admin-rki-field">
              <label htmlFor="new-display-name">Display Name</label>
              <input
                id="new-display-name"
                className="admin-rki-input"
                value={newDisplayName}
                onChange={(e) => onChangeNewDisplayName(e.target.value)}
                placeholder="Operator name"
              />
            </div>

            <div className="admin-rki-field">
              <label htmlFor="new-user-pw">Initial Password</label>
              <input
                id="new-user-pw"
                className="admin-rki-input"
                type="password"
                value={newPassword}
                onChange={(e) => onChangeNewPassword(e.target.value)}
                placeholder="Min 8 chars, letters+numbers"
              />
            </div>

            <div className="admin-rki-field">
              <label htmlFor="new-user-role">Role</label>
              <select
                id="new-user-role"
                className="admin-rki-select"
                value={newRole}
                onChange={(e) => onChangeNewRole(e.target.value as UserRole)}
              >
                <option value="USER">USER</option>
                <option value="ADMIN">ADMIN</option>
                {currentUser.role === "DEVELOPER" && (
                  <option value="DEVELOPER">DEVELOPER</option>
                )}
              </select>
            </div>

            <div>
              <button
                type="submit"
                className="admin-rki-btn admin-rki-btn-primary"
                style={{ width: "100%" }}
              >
                Create User
              </button>
            </div>
          </form>

          {issuedReset && (
            <div
              className="admin-rki-banner warning"
              role="status"
              style={{ marginTop: "12px", alignItems: "center" }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                <KeyRound size={16} aria-hidden="true" />
                <span>
                  Single-use reset token for <b>{issuedReset.userId}</b> (expires{" "}
                  {formatAlertTimestamp(issuedReset.expiresAt, stationTimezone)}):{" "}
                  <code className="admin-rki-mono">{issuedReset.resetToken}</code>
                </span>
              </div>
              <button
                type="button"
                className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                onClick={() => void handleCopyToken(issuedReset.resetToken)}
              >
                {copiedToken ? (
                  <>
                    <Check size={14} aria-hidden="true" /> Copied
                  </>
                ) : (
                  <>
                    <Copy size={14} aria-hidden="true" /> Copy
                  </>
                )}
              </button>
            </div>
          )}
        </section>

        <section className="admin-rki-card">
          <div className="admin-rki-card-head">
            <div>
              <h3>
                <Users size={16} aria-hidden="true" /> Accounts ({filteredUsers.length}
                {filteredUsers.length !== users.length ? ` of ${users.length}` : ""})
              </h3>
            </div>
          </div>

          <div className="admin-rki-filters" style={{ marginBottom: "12px" }}>
            <div className="admin-rki-field">
              <label htmlFor="admin-user-search">Search User ID / Name</label>
              <div style={{ position: "relative" }}>
                <input
                  id="admin-user-search"
                  className="admin-rki-input"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                  placeholder="Filter accounts..."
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
              <label htmlFor="admin-user-role-filter">Filter Role</label>
              <select
                id="admin-user-role-filter"
                className="admin-rki-select"
                value={roleFilter}
                onChange={(e) => {
                  setRoleFilter(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">All permitted roles</option>
                <option value="USER">USER</option>
                <option value="ADMIN">ADMIN</option>
                {currentUser.role === "DEVELOPER" && (
                  <option value="DEVELOPER">DEVELOPER</option>
                )}
              </select>
            </div>

            <div className="admin-rki-field">
              <label htmlFor="admin-user-status-filter">Account Status</label>
              <select
                id="admin-user-status-filter"
                className="admin-rki-select"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">All statuses</option>
                <option value="active">Active</option>
                <option value="inactive">Deactivated</option>
              </select>
            </div>
          </div>

          {loadingUsers ? (
            <div style={{ display: "grid", gap: "8px" }}>
              <div className="admin-rki-skeleton-bar" style={{ width: "90%" }} />
              <div className="admin-rki-skeleton-bar" style={{ width: "70%" }} />
            </div>
          ) : pagedUsers.length === 0 ? (
            <div className="admin-rki-empty">
              <Users size={24} aria-hidden="true" />
              <strong>No matching accounts</strong>
              <span>Adjust your filters or create a new station operator above.</span>
            </div>
          ) : (
            <>
              <section
                className="admin-rki-table-wrap is-card-mobile"
                aria-label="Permitted user accounts table"
              >
                <table className="admin-rki-table admin-rki-table-responsive">
                  <thead>
                    <tr>
                      <th>User ID</th>
                      <th>Display Name</th>
                      <th>Role</th>
                      <th>Status</th>
                      <th>Creator</th>
                      <th>Created</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedUsers.map((u) => (
                      <tr key={u.id}>
                        <td data-label="User ID" className="admin-rki-mono">
                          {u.userId}
                        </td>
                        <td data-label="Display Name">{u.displayName}</td>
                        <td data-label="Assigned Role">
                          {u.id === currentUser.id ? (
                            <span className="admin-rki-pill active">{u.role}</span>
                          ) : (
                            <select
                              aria-label={`Role for ${u.userId}`}
                              className="admin-rki-select"
                              style={{ minHeight: "34px", width: "auto" }}
                              value={u.role}
                              onChange={(e) =>
                                onChangeUserRole(u, e.target.value as UserRole)
                              }
                            >
                              <option value="USER">USER</option>
                              <option value="ADMIN">ADMIN</option>
                              {currentUser.role === "DEVELOPER" && (
                                <option value="DEVELOPER">DEVELOPER</option>
                              )}
                            </select>
                          )}
                        </td>
                        <td data-label="Status">
                          <span
                            className={`admin-rki-pill ${
                              u.isActive ? "accepted" : "muted"
                            }`}
                          >
                            {u.isActive ? "Active" : "Deactivated"}
                          </span>
                        </td>
                        <td data-label="Creator">
                          {u.createdByUserId ?? "CLI"}
                        </td>
                        <td data-label="Created" className="admin-rki-mono">
                          {formatAlertTimestamp(u.createdAt, stationTimezone)}
                        </td>
                        <td data-label="Actions">
                          <div className="admin-rki-row-actions">
                            {u.id !== currentUser.id && (
                              <button
                                type="button"
                                className={`admin-rki-btn admin-rki-btn-sm ${
                                  u.isActive
                                    ? "admin-rki-btn-danger"
                                    : "admin-rki-btn-outline"
                                }`}
                                onClick={() => onToggleActive(u)}
                              >
                                {u.isActive ? "Deactivate" : "Activate"}
                              </button>
                            )}
                            <button
                              type="button"
                              className="admin-rki-btn admin-rki-btn-outline admin-rki-btn-sm"
                              onClick={() => onIssueReset(u)}
                            >
                              Reset Token
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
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
