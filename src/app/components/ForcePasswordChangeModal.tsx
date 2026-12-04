import { KeyRound } from "lucide-react";
import { useState } from "react";
import { api } from "../auth/api";
import type { AuthUser } from "../auth/types";

interface ForcePasswordChangeModalProps {
  user: AuthUser;
  onChanged: (updatedUser: AuthUser) => void;
  onLogout: () => void;
}

export function ForcePasswordChangeModal({
  user,
  onChanged,
  onLogout,
}: ForcePasswordChangeModalProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (newPassword !== confirmPassword) {
      setError("New password and confirmation must match.");
      return;
    }

    setBusy(true);
    try {
      const res = await api.changePassword(currentPassword, newPassword);
      onChanged(res.user);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update password.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="login-brand">
          <div className="login-brand-mark">
            <KeyRound size={20} />
          </div>
          <div>
            <h1>Password Update Required</h1>
            <span>SIGNED IN AS {user.userId}</span>
          </div>
        </div>

        {error && (
          <div className="notice notice-error" role="alert">
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="field-group">
            <label htmlFor="chg-curr-pw">Current password</label>
            <input
              id="chg-curr-pw"
              className="field-input"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              disabled={busy}
            />
          </div>

          <div className="field-group">
            <label htmlFor="chg-new-pw">New password</label>
            <input
              id="chg-new-pw"
              className="field-input"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Minimum 8 chars (letters + numbers)"
              disabled={busy}
            />
          </div>

          <div className="field-group">
            <label htmlFor="chg-confirm-pw">Confirm new password</label>
            <input
              id="chg-confirm-pw"
              className="field-input"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              disabled={busy}
            />
          </div>

          <div style={{ display: "flex", gap: "8px", marginTop: "8px" }}>
            <button
              type="button"
              className="button button-outline"
              onClick={onLogout}
              disabled={busy}
            >
              Sign out
            </button>
            <button
              type="submit"
              className="button button-primary"
              style={{ flex: 1 }}
              disabled={busy}
            >
              {busy ? "Saving..." : "Update password"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
