"use client";

import type { UnifiedTaskResult } from "@ai-browser/contracts";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { RefreshIcon, TaskIcon } from "@/components/Icons";
import { ApiClientError, apiClient } from "@/lib/api-client";
import { describeTaskStatus, getHumanInterventionActions, toBffArtifactUrl } from "@/lib/ui-helpers";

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
  const statusInfo = result ? describeTaskStatus(result.status) : null;

  return (
    <div>
      <header className="page-header animate-enter">
        <div>
          <div className="page-eyebrow">
            <TaskIcon width={14} height={14} />
            Task Telemetry
          </div>
          <h1 className="page-title">
            Task Detail: <code>{taskId}</code>
          </h1>
        </div>
        <div className="row">
          <Link href="/tasks" className="btn secondary sm">
            &larr; Task Center
          </Link>
          <button type="button" className="btn secondary sm" onClick={() => void load()}>
            <RefreshIcon width={14} height={14} />
            Refresh
          </button>
        </div>
      </header>

      {error && <div className="card card-alert-err">{error}</div>}

      {result && (
        <>
          <div className="card animate-enter delay-1">
            <div className="row-between">
              <div>
                <div className="row" style={{ gap: 10 }}>
                  <span className={`badge ${statusInfo?.badgeClass ?? "warn"}`}>
                    {statusInfo?.pulse && <span className="status-dot pulse" />}
                    {result.status}
                  </span>
                  <span className="muted mono" style={{ fontSize: 12 }}>
                    ready={String(result.ready)} · engine={result.engine} · mode={result.mode}
                  </span>
                </div>
                <div className="muted" style={{ marginTop: 10 }}>
                  Chrome:{" "}
                  <Link href={`/chromes/${result.chromeId}`} className="link-accent">
                    <code>{result.chromeId}</code>
                  </Link>
                  {result.tabId ? <> · Tab: <code>{result.tabId}</code></> : null}
                  {result.model ? <> · Model: <code>{result.model}</code></> : null}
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
              </div>
            </div>
          </div>

          {humanUi?.showResume && (
            <div className="card card-alert-warn animate-enter">
              <h3 className="card-title" style={{ marginBottom: 8 }}>
                Manual Login / Verification Required
              </h3>
              <p className="muted" style={{ marginTop: 0 }}>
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
            <div className="card card-alert-warn animate-enter">
              <h3 className="card-title" style={{ marginBottom: 8 }}>
                Sensitive Action Awaiting Approval
              </h3>
              <p className="muted" style={{ marginTop: 0 }}>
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
            <div className="card card-alert-err animate-enter">
              <h3 className="card-title" style={{ marginBottom: 6 }}>
                Error: <code>{result.error.code}</code>
              </h3>
              <p style={{ marginBottom: 0 }}>{result.error.message}</p>
            </div>
          )}

          <div className="grid-2 animate-enter delay-2">
            <div className="card" style={{ marginBottom: 0 }}>
              <div className="card-header">
                <h3 className="card-title">Summary &amp; Verification</h3>
                {result.verification && (
                  <span className={`badge ${result.verification.passed ? "ok" : "err"}`}>
                    {result.verification.passed ? "Verified" : "Failed"} ({result.verification.confidence})
                  </span>
                )}
              </div>
              <p style={{ marginTop: 0 }}>
                {result.summary ?? <span className="muted">Pending...</span>}
              </p>
              {result.verification && (
                <div className="subpanel" style={{ marginBottom: 0 }}>
                  <div className="muted" style={{ fontSize: 12 }}>
                    <strong>Mode:</strong> <code>{result.verification.mode}</code> ·{" "}
                    <strong>Passed:</strong> <code>{String(result.verification.passed)}</code>
                  </div>
                  <p className="muted" style={{ margin: "6px 0 0" }}>{result.verification.reason}</p>
                </div>
              )}
            </div>

            <div className="card" style={{ marginBottom: 0 }}>
              <div className="card-header">
                <h3 className="card-title">Latest Screenshot</h3>
              </div>
              {screenshotUrl ? (
                <img
                  src={screenshotUrl}
                  alt="Task screenshot"
                  className="screenshot-frame"
                />
              ) : (
                <p className="muted" style={{ margin: 0 }}>No screenshot artifact yet.</p>
              )}
            </div>
          </div>

          <div className="card animate-enter delay-3" style={{ marginTop: 18 }}>
            <div className="card-header">
              <h3 className="card-title">Structured Data</h3>
            </div>
            <pre>{JSON.stringify(result.data, null, 2)}</pre>
          </div>

          <div className="card animate-enter delay-4">
            <div className="card-header">
              <h3 className="card-title">Execution Log ({result.executionLog.length})</h3>
            </div>
            <div className="table-wrap">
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
                      <td><code>#{entry.step}</code></td>
                      <td><code>{entry.action}</code></td>
                      <td><span className="badge">{entry.status}</span></td>
                      <td className="mono">{entry.durationMs !== undefined ? `${entry.durationMs}ms` : "-"}</td>
                      <td className="muted">{entry.detail ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
