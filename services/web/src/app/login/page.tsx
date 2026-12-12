"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { BrandEmblemIcon, LockIcon } from "@/components/Icons";
import { ApiClientError, apiClient } from "@/lib/api-client";

export default function LoginPage() {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    void apiClient
      .getAuthStatus()
      .then((res) => setAuthenticated(res.authenticated))
      .catch(() => setAuthenticated(false));
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiClient.login(token);
      setAuthenticated(true);
      setToken("");
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Login failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogout() {
    await apiClient.logout();
    setAuthenticated(false);
  }

  return (
    <div className="auth-stage">
      <div className="auth-card animate-enter">
        <div className="row" style={{ gap: 12, marginBottom: 18 }}>
          <span className="brand-mark" style={{ width: 40, height: 40 }}>
            <BrandEmblemIcon width={22} height={22} />
          </span>
          <div>
            <div className="page-eyebrow" style={{ marginBottom: 2 }}>
              <LockIcon width={12} height={12} />
              BFF Perimeter Auth
            </div>
            <h1 style={{ margin: 0, fontSize: 22 }}>Admin Console Login</h1>
          </div>
        </div>

        <p className="muted" style={{ marginTop: 0, marginBottom: 20 }}>
          Enter an API Bearer token configured in <code>API_TOKENS</code>. The token is verified by the API and stored only inside an encrypted <code>httpOnly</code> session cookie.
        </p>

        {authenticated ? (
          <div className="subpanel" style={{ borderColor: "rgba(16, 185, 129, 0.35)", marginBottom: 0 }}>
            <div className="row-between">
              <div className="row">
                <span className="muted">Session status:</span>
                <span className="badge ok">
                  <span className="status-dot pulse" />
                  Authenticated
                </span>
              </div>
              <button type="button" className="btn secondary" onClick={handleLogout}>
                Sign Out
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <label htmlFor="api-token" className="field-label">
              API Token
            </label>
            <div className="row" style={{ gap: 8 }}>
              <input
                id="api-token"
                type={showToken ? "text" : "password"}
                className="input mono"
                style={{ flex: 1 }}
                placeholder="Paste API Bearer token..."
                value={token}
                onChange={(e) => setToken(e.target.value)}
                required
                autoComplete="current-password"
              />
              <button
                type="button"
                className="btn secondary"
                onClick={() => setShowToken((v) => !v)}
              >
                {showToken ? "Hide" : "Show"}
              </button>
            </div>

            {error && (
              <p style={{ color: "var(--err-text)", fontSize: 13, marginTop: 10, marginBottom: 0 }}>
                {error}
              </p>
            )}

            <div className="row-between" style={{ marginTop: 18 }}>
              <span className="muted" style={{ fontSize: 12 }}>
                Never stored in localStorage
              </span>
              <button type="submit" className="btn" disabled={submitting}>
                {submitting ? "Verifying..." : "Sign In"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
