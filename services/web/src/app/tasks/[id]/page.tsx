"use client";

import type { ChromeDto, TaskEventDto, UnifiedTaskResult } from "@ai-browser/contracts";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { HumanInterventionCard } from "@/components/HumanInterventionCard";
import { RefreshIcon, TaskIcon } from "@/components/Icons";
import { VncViewer } from "@/components/VncViewer";
import { ApiClientError, apiClient } from "@/lib/api-client";
import {
  buildTaskCurlCommand,
  describeTaskStatus,
  formatShortTimestamp,
  isTaskLiveStatus,
  toBffArtifactUrl,
} from "@/lib/ui-helpers";

export default function TaskDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const taskId = params.id;
  const [result, setResult] = useState<UnifiedTaskResult | null>(null);
  const [chrome, setChrome] = useState<ChromeDto | null>(null);
  const [history, setHistory] = useState<TaskEventDto[]>([]);
  const [showLiveDesktop, setShowLiveDesktop] = useState(false);
  const [copyHint, setCopyHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadMetadata = useCallback(
    async (chromeId: string) => {
      const [events, chr] = await Promise.all([
        apiClient.getTaskHistory(taskId).catch(() => []),
        apiClient.getChrome(chromeId).catch(() => null),
      ]);
      setHistory(events);
      setChrome(chr);
    },
    [taskId],
  );

  const load = useCallback(
    async (includeMetadata = true) => {
      try {
        const res = await apiClient.getTaskResult(taskId);
        setResult(res);
        setError(null);
        if (includeMetadata) {
          await loadMetadata(res.chromeId);
        }
        return res;
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : "Failed to load task");
        return null;
      }
    },
    [loadMetadata, taskId],
  );

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastStatus: string | null = null;

    async function poll(isInitial = false) {
      const res = await load(isInitial);
      if (!active) return;
      const statusChanged = res !== null && lastStatus !== null && res.status !== lastStatus;
      if (res) {
        lastStatus = res.status;
      }
      if (statusChanged && !isInitial && res) {
        void loadMetadata(res.chromeId);
      }
      const isWaitingHuman =
        res?.status === "waiting_login" ||
        res?.status === "waiting_verification" ||
        res?.status === "waiting_human";
      if (!res || (!res.ready && !isWaitingHuman)) {
        timer = setTimeout(() => void poll(false), 1500);
      }
    }

    void poll(true);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [load, loadMetadata]);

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

  async function handleRetry() {
    setBusy(true);
    setError(null);
    try {
      const accepted = await apiClient.retryTask(taskId);
      router.push(`/tasks/${accepted.taskId}`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Retry failed");
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!window.confirm(`Delete task "${taskId}" and its artifacts?`)) return;
    setBusy(true);
    setError(null);
    try {
      await apiClient.deleteTask(taskId);
      router.push("/tasks");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Delete failed");
      setBusy(false);
    }
  }

  async function handleCopyCurl() {
    if (!result) return;
    try {
      const origin = typeof window !== "undefined" ? `${window.location.protocol}//${window.location.hostname}:3001` : "http://localhost:3001";
      await navigator.clipboard.writeText(buildTaskCurlCommand(result, origin));
      setCopyHint("Copied POST /api/v1/tasks cURL snippet (set $API_TOKEN before running).");
      setTimeout(() => setCopyHint(null), 4000);
    } catch {
      setError("Clipboard access unavailable in this browser context");
    }
  }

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
      {copyHint && <div className="card card-alert-ok">{copyHint}</div>}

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
                {(isTaskLiveStatus(result.status) || result.currentStep) && (
                  <div style={{ marginTop: 10 }}>
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      <strong>Live Step:</strong> {result.currentStep ?? result.status}
                      {result.progress !== undefined ? ` (${result.progress}%)` : ""}
                    </div>
                    {result.progress !== undefined && (
                      <div
                        style={{
                          marginTop: 6,
                          height: 6,
                          background: "var(--surface-2)",
                          borderRadius: 3,
                          overflow: "hidden",
                          maxWidth: 420,
                        }}
                      >
                        <div
                          style={{
                            width: `${result.progress}%`,
                            height: "100%",
                            background: result.status === "failed" ? "var(--err-text)" : "var(--accent-bright)",
                            transition: "width 0.3s ease",
                          }}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="row">
                <button
                  type="button"
                  className={`btn ${showLiveDesktop ? "" : "secondary"} sm`}
                  onClick={() => setShowLiveDesktop((v) => !v)}
                >
                  {showLiveDesktop ? "Hide Live Browser" : "Watch Browser Live"}
                </button>
                <button
                  type="button"
                  className="btn secondary sm"
                  onClick={() => void handleCopyCurl()}
                >
                  Copy API cURL
                </button>
                {result.ready ? (
                  <>
                    <button
                      type="button"
                      className="btn secondary"
                      disabled={busy}
                      onClick={() => void handleRetry()}
                    >
                      Retry Task
                    </button>
                    <button
                      type="button"
                      className="btn danger sm"
                      disabled={busy}
                      onClick={() => void handleDelete()}
                    >
                      Delete
                    </button>
                  </>
                ) : (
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

          <HumanInterventionCard
            status={result.status}
            chromeId={result.chromeId}
            busy={busy}
            showChromeLink
            onResume={(note) => handleAction(() => apiClient.resumeTask(taskId, note ? { note } : {}))}
            onApprove={(note) => handleAction(() => apiClient.approveTask(taskId, note ? { note } : {}))}
            onReject={(note) => handleAction(() => apiClient.rejectTask(taskId, note ? { note } : {}))}
          />

          {showLiveDesktop && (
            <div style={{ marginBottom: 18 }}>
              <VncViewer
                chromeId={result.chromeId}
                isRunning={chrome?.status === "running"}
                controlMode={chrome?.controlMode}
              />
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

          <div className="card animate-enter delay-4">
            <div className="card-header">
              <h3 className="card-title">Lifecycle Timeline ({history.length})</h3>
            </div>
            {history.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>No lifecycle events recorded yet.</p>
            ) : (
              <ul className="step-timeline">
                {history.map((evt) => (
                  <li key={evt.id}>
                    <span className="muted mono" style={{ fontSize: 11.5 }}>
                      {formatShortTimestamp(evt.createdAt)}
                    </span>{" "}
                    <code>{evt.eventType}</code>{" "}
                    <span className={`badge ${describeTaskStatus(evt.status).badgeClass}`}>
                      {evt.status}
                    </span>{" "}
                    — {evt.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
