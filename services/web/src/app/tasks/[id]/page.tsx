"use client";

import type { UnifiedTaskResult } from "@ai-browser/contracts";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ApiClientError, apiClient } from "@/lib/api-client";
import { getHumanInterventionActions, toBffArtifactUrl } from "@/lib/ui-helpers";

export default function TaskDetailPage() {
  const params = useParams<{ id: string }>();
  const taskId = params.id;
  const [result, setResult] = useState<UnifiedTaskResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiClient.getTaskResult(taskId);
      setResult(res);
      setError(null);
      return res;
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load task");
      return null;
    }
  }, [taskId]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function poll() {
      const res = await load();
      if (!active) return;
      if (!res || (!res.ready && res.status !== "waiting_login" && res.status !== "waiting_verification" && res.status !== "waiting_human")) {
        timer = setTimeout(() => void poll(), 1500);
      }
    }

    void poll();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [load]);

  async function handleAction(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  const humanUi = result ? getHumanInterventionActions(result.status) : null;
  const screenshotUrl = toBffArtifactUrl(result?.screenshot ?? null);

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Task Detail: <code>{taskId}</code></h1>
      {error && <div className="card" style={{ borderColor: "var(--err)" }}>{error}</div>}

      {result && (
        <>
          <div className="card">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div>
                <div>
                  <strong>Status:</strong>{" "}
                  <span className={`badge ${result.success ? "ok" : result.error ? "err" : "warn"}`}>
                    {result.status}
                  </span>{" "}
                  <span className="muted" style={{ marginLeft: 8 }}>
                    ready={String(result.ready)} | engine={result.engine} | mode={result.mode}
                  </span>
                </div>
                <div className="muted" style={{ marginTop: 6 }}>
                  Chrome: <Link href={`/chromes/${result.chromeId}`} style={{ color: "var(--accent)" }}><code>{result.chromeId}</code></Link>
                  {result.tabId ? <> | Tab: <code>{result.tabId}</code></> : null}
                  {result.model ? <> | Model: <code>{result.model}</code></> : null}
                </div>
              </div>

              <div className="row">
                {!result.ready && (
                  <button
                    type="button"
                    className="btn danger"
                    disabled={busy}
                    onClick={() => void handleAction(() => apiClient.cancelTask(taskId))}
                  >
                    Cancel Task
                  </button>
                )}
                <button type="button" className="btn secondary" onClick={() => void load()}>
                  Refresh
                </button>
              </div>
            </div>
          </div>

          {humanUi?.showResume && (
            <div className="card" style={{ borderColor: "var(--warn)" }}>
              <h3 style={{ marginTop: 0 }}>Manual Login / Verification Required</h3>
              <p className="muted">
                Open the Chrome remote desktop to finish login, CAPTCHA, or MFA manually, then click Resume.
              </p>
              <div className="row">
                <Link href={`/chromes/${result.chromeId}`} className="btn secondary">
                  Open Remote Desktop
                </Link>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void handleAction(() => apiClient.resumeTask(taskId))}
                >
                  Resume Task
                </button>
                <button
                  type="button"
                  className="btn danger"
                  disabled={busy}
                  onClick={() => void handleAction(() => apiClient.rejectTask(taskId))}
                >
                  Abort
                </button>
              </div>
            </div>
          )}

          {humanUi?.showApproveReject && (
            <div className="card" style={{ borderColor: "var(--warn)" }}>
              <h3 style={{ marginTop: 0 }}>Sensitive Action Awaiting Approval</h3>
              <p className="muted">
                Inspect the pre-action screenshot or open the remote desktop before approving execution.
              </p>
              <div className="row">
                <Link href={`/chromes/${result.chromeId}`} className="btn secondary">
                  Inspect Browser (noVNC)
                </Link>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void handleAction(() => apiClient.approveTask(taskId))}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className="btn danger"
                  disabled={busy}
                  onClick={() => void handleAction(() => apiClient.rejectTask(taskId))}
                >
                  Reject
                </button>
              </div>
            </div>
          )}

          {result.error && (
            <div className="card" style={{ borderColor: "var(--err)" }}>
              <h3 style={{ marginTop: 0 }}>Error: <code>{result.error.code}</code></h3>
              <p style={{ marginBottom: 0 }}>{result.error.message}</p>
            </div>
          )}

          <div className="grid">
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Summary &amp; Verification</h3>
              <p>{result.summary ?? <span className="muted">Pending...</span>}</p>
              {result.verification && (
                <div>
                  <div>
                    <strong>Mode:</strong> {result.verification.mode} |{" "}
                    <strong>Passed:</strong> {String(result.verification.passed)} |{" "}
                    <strong>Confidence:</strong> {result.verification.confidence}
                  </div>
                  <p className="muted">{result.verification.reason}</p>
                </div>
              )}
            </div>

            <div className="card">
              <h3 style={{ marginTop: 0 }}>Latest Screenshot</h3>
              {screenshotUrl ? (
                <img
                  src={screenshotUrl}
                  alt="Task screenshot"
                  style={{ maxWidth: "100%", borderRadius: 6, border: "1px solid var(--border)" }}
                />
              ) : (
                <p className="muted">No screenshot artifact yet.</p>
              )}
            </div>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Structured Data</h3>
            <pre style={{ overflowX: "auto", fontSize: 12 }}>
              {JSON.stringify(result.data, null, 2)}
            </pre>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Execution Log ({result.executionLog.length})</h3>
            <table className="table">
              <thead>
                <tr>
                  <th>Step</th>
                  <th>Action</th>
                  <th>Status</th>
                  <th>Duration</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {result.executionLog.map((entry) => (
                  <tr key={`${entry.step}-${entry.timestamp}`}>
                    <td>{entry.step}</td>
                    <td><code>{entry.action}</code></td>
                    <td><span className="badge">{entry.status}</span></td>
                    <td>{entry.durationMs !== undefined ? `${entry.durationMs}ms` : "-"}</td>
                    <td className="muted">{entry.detail ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
