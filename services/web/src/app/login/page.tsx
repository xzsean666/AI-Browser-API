"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { ApiClientError, apiClient } from "@/lib/api-client";

export default function LoginPage() {
  const router = useRouter();
  const [token, setToken] = useState("");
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
    <div style={{ maxWidth: 460 }}>
      <h1 style={{ marginTop: 0 }}>Admin Console Login</h1>
      <p className="muted">
        Enter an API Bearer token configured in <code>API_TOKENS</code>. The token is verified by the API and stored only inside an encrypted <code>httpOnly</code> session cookie.
      </p>

      <div className="card">
        {authenticated ? (
          <div>
            <p>
              Session status: <span className="badge ok">Authenticated</span>
            </p>
            <button type="button" className="btn secondary" onClick={handleLogout}>
              Sign Out
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <label htmlFor="api-token" style={{ display: "block", marginBottom: 8, fontSize: 13 }}>
              API Token
            </label>
            <input
              id="api-token"
              type="password"
              className="input"
              placeholder="Paste API Bearer token..."
              value={token}
              onChange={(e) => setToken(e.target.value)}
              required
              autoComplete="current-password"
            />
            {error && (
              <p style={{ color: "var(--err)", fontSize: 13, marginTop: 8 }}>{error}</p>
            )}
            <div style={{ marginTop: 14 }}>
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
