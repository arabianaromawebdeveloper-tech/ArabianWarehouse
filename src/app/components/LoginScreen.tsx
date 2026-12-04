import { KeyRound, Lock, ScanBarcode, User } from "lucide-react";
import { useState } from "react";
import { api } from "../auth/api";
import type { AuthUser } from "../auth/types";

interface LoginScreenProps {
  onAuthenticated: (user: AuthUser, stationTimezone: string) => void;
}

export function LoginScreen({ onAuthenticated }: LoginScreenProps) {
  const [userId, setUserId] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [resetMode, setResetMode] = useState(false);
  const [resetToken, setResetToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [resetMessage, setResetMessage] = useState<string | null>(null);

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!userId.trim() || !password) {
      setError("Enter both User ID and password.");
      return;
    }

    setSubmitting(true);
    try {
      const data = await api.login(userId.trim(), password);
      setPassword("");
      onAuthenticated(data.user, data.stationTimezone);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setResetMessage(null);

    if (!resetToken.trim() || !newPassword) {
      setError("Reset token and new password are required.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New password confirmation does not match.");
      return;
    }

    setSubmitting(true);
    try {
      await api.resetPasswordWithToken(resetToken.trim(), newPassword);
      setResetToken("");
      setNewPassword("");
      setConfirmPassword("");
      setResetMode(false);
      setResetMessage("Password reset complete. Sign in with your new password.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Password reset failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="login-brand">
          <div className="login-brand-mark">
            <ScanBarcode size={22} />
          </div>
          <div>
            <h1>ArabianScanner</h1>
            <span>AWB RECONCILIATION TERMINAL</span>
          </div>
        </div>

        {error && (
          <div className="notice notice-error" role="alert">
            <span>{error}</span>
          </div>
        )}

        {resetMessage && (
          <div className="notice notice-success" role="status">
            <span>{resetMessage}</span>
          </div>
        )}

        {!resetMode ? (
          <form onSubmit={handleLogin}>
            <div className="field-group">
              <label htmlFor="login-user-id">
                <User size={12} aria-hidden="true" /> User ID
              </label>
              <input
                id="login-user-id"
                className="field-input"
                type="text"
                autoComplete="username"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                placeholder="e.g. OP101"
                disabled={submitting}
              />
            </div>

            <div className="field-group">
              <label htmlFor="login-password">
                <Lock size={12} aria-hidden="true" /> Password
              </label>
              <input
                id="login-password"
                className="field-input"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                disabled={submitting}
              />
            </div>

            <button
              type="submit"
              className="button button-primary"
              style={{ width: "100%", marginTop: "6px" }}
              disabled={submitting}
            >
              {submitting ? "Signing in..." : "Sign in"}
            </button>

            <div style={{ marginTop: "14px", textAlign: "center" }}>
              <button
                type="button"
                className="button button-outline"
                style={{ width: "100%" }}
                onClick={() => {
                  setResetMode(true);
                  setError(null);
                  setResetMessage(null);
                }}
              >
                <KeyRound size={14} aria-hidden="true" /> Use a password reset
                token
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleReset}>
            <div className="field-group">
              <label htmlFor="reset-token-input">One-time reset token</label>
              <input
                id="reset-token-input"
                className="field-input"
                type="text"
                value={resetToken}
                onChange={(e) => setResetToken(e.target.value)}
                placeholder="Paste Admin-issued reset token"
                disabled={submitting}
              />
            </div>

            <div className="field-group">
              <label htmlFor="reset-new-password">New password</label>
              <input
                id="reset-new-password"
                className="field-input"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 8 chars (letters + numbers)"
                disabled={submitting}
              />
            </div>

            <div className="field-group">
              <label htmlFor="reset-confirm-password">Confirm password</label>
              <input
                id="reset-confirm-password"
                className="field-input"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repeat new password"
                disabled={submitting}
              />
            </div>

            <div style={{ display: "flex", gap: "8px", marginTop: "8px" }}>
              <button
                type="button"
                className="button button-outline"
                style={{ flex: 1 }}
                onClick={() => {
                  setResetMode(false);
                  setError(null);
                }}
              >
                Back to sign in
              </button>
              <button
                type="submit"
                className="button button-primary"
                style={{ flex: 1 }}
                disabled={submitting}
              >
                {submitting ? "Resetting..." : "Reset password"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
