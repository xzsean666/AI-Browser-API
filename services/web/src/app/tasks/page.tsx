"use client";

import {
  TerminalTaskStatuses,
  type ChromeDto,
  type EngineDto,
  type ModelDto,
  type ProfileDto,
  type TaskQueueStats,
  type TaskStatusDto,
} from "@ai-browser/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { RefreshIcon, TaskIcon } from "@/components/Icons";
import { TaskSubmitForm } from "@/components/TaskSubmitForm";
import { ApiClientError, apiClient } from "@/lib/api-client";
import { describeTaskStatus, formatShortTimestamp, isTaskLiveStatus } from "@/lib/ui-helpers";

export default function TasksPage() {
  const router = useRouter();
  const [tasks, setTasks] = useState<TaskStatusDto[]>([]);
  const [stats, setStats] = useState<TaskQueueStats | null>(null);
  const [chromes, setChromes] = useState<ChromeDto[]>([]);
  const [profiles, setProfiles] = useState<ProfileDto[]>([]);
  const [models, setModels] = useState<ModelDto[]>([]);
  const [engines, setEngines] = useState<EngineDto[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadTasksOnly = useCallback(async () => {
    try {
      const [taskList, queueStats] = await Promise.all([
        apiClient.listTasks(statusFilter ? { status: statusFilter } : undefined),
        apiClient.getTaskStats(),
      ]);
      setTasks(taskList);
      setStats(queueStats);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load task center");
    }
  }, [statusFilter]);

  const loadMetadata = useCallback(async () => {
    try {
      const [chromeList, profileList, modelList, engineList] = await Promise.all([
        apiClient.listChromes(),
        apiClient.listProfiles(),
        apiClient.listModels(),
        apiClient.listEngines(),
      ]);
      setChromes(chromeList);
      setProfiles(profileList);
      setModels(modelList);
      setEngines(engineList);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load task metadata");
    }
  }, []);

  const load = useCallback(async () => {
    await Promise.all([loadTasksOnly(), loadMetadata()]);
  }, [loadTasksOnly, loadMetadata]);

  useEffect(() => {
    void loadMetadata();
  }, [loadMetadata]);

  useEffect(() => {
    void loadTasksOnly();
  }, [loadTasksOnly]);

  const liveTasks = tasks.filter((t) => isTaskLiveStatus(t.status));
  const hasInFlightTasks = liveTasks.some(
    (t) => t.status === "queued" || t.status === "running" || t.status === "verifying",
  );

  useEffect(() => {
    if (!autoRefresh || !hasInFlightTasks) return;
    const timer = setTimeout(() => {
      void loadTasksOnly();
    }, 3000);
    return () => clearTimeout(timer);
  }, [autoRefresh, hasInFlightTasks, loadTasksOnly]);

  async function handleCleanupOld() {
    if (!window.confirm("Clean up terminal tasks (and their artifacts) older than 7 days?")) return;
    setError(null);
    setMessage(null);
    try {
      const res = await apiClient.cleanupTasks(7);
      setMessage(`Cleaned up ${res.deletedCount} completed/failed task(s) older than ${res.olderThanDays} day(s).`);
      await loadTasksOnly();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to clean up tasks");
    }
  }

  async function handleDeleteTask(taskId: string) {
    if (!window.confirm(`Delete task "${taskId}"?`)) return;
    setError(null);
    try {
      await apiClient.deleteTask(taskId);
      await loadTasksOnly();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to delete task");
    }
  }

  return (
    <div>
      <header className="page-header animate-enter">
        <div>
          <div className="page-eyebrow">
            <TaskIcon width={14} height={14} />
            Queue &amp; Orchestration
          </div>
          <h1 className="page-title">Async Task Center</h1>
          <p className="page-subtitle">
            Submit natural-language AI jobs or deterministic Action DSL batches with per-Chrome exclusive locking, idempotency protection, and tiered verification.
          </p>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn secondary sm"
            onClick={() => setAutoRefresh((v) => !v)}
          >
            Auto-Refresh: {autoRefresh ? "ON" : "OFF"}
          </button>
          <button type="button" className="btn secondary" onClick={() => void load()}>
            <RefreshIcon width={14} height={14} />
            Refresh Queue
          </button>
        </div>
      </header>

      {stats && (
        <section className="kpi-grid">
          <div className="kpi-card animate-enter delay-1">
            <div className="kpi-label">Waiting / Delayed</div>
            <div className="kpi-value">{stats.waiting + stats.delayed}</div>
          </div>
          <div className="kpi-card animate-enter delay-2">
            <div className="kpi-label">Active</div>
            <div className="kpi-value" style={{ color: "var(--accent-bright)" }}>{stats.active}</div>
          </div>
          <div className="kpi-card animate-enter delay-3">
            <div className="kpi-label">Waiting Human</div>
            <div className="kpi-value" style={{ color: "var(--warn-text)" }}>
              {stats.pausedOrHuman ?? 0}
            </div>
          </div>
          <div className="kpi-card animate-enter delay-4">
            <div className="kpi-label">Completed / Failed</div>
            <div className="kpi-value">
              <span style={{ color: "var(--ok-text)" }}>{stats.completed}</span>
              <span style={{ color: "var(--dim)", margin: "0 6px" }}>/</span>
              <span style={{ color: "var(--err-text)" }}>{stats.failed}</span>
            </div>
          </div>
        </section>
      )}

      {liveTasks.length > 0 && (
        <div className="card animate-enter delay-1" style={{ borderColor: "rgba(99, 102, 241, 0.35)" }}>
          <div className="card-header">
            <h3 className="card-title">
              <span className="status-dot pulse" />
              Live &amp; Active Tasks ({liveTasks.length})
            </h3>
            <span className="muted" style={{ fontSize: 12 }}>
              Auto-updating every 3s · Click Observe to watch live steps &amp; remote desktop
            </span>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Task</th>
                  <th>Status</th>
                  <th>Progress / Current Step</th>
                  <th>Chrome &amp; AI</th>
                  <th>Observe</th>
                </tr>
              </thead>
              <tbody>
                {liveTasks.map((t) => {
                  const st = describeTaskStatus(t.status);
                  const pct = t.progress ?? 0;
                  return (
                    <tr key={t.taskId}>
                      <td>
                        <Link href={`/tasks/${t.taskId}`} className="link-accent">
                          <code>{t.taskId}</code>
                        </Link>
                      </td>
                      <td>
                        <span className={`badge ${st.badgeClass}`}>
                          {st.pulse && <span className="status-dot pulse" />}
                          {t.status}
                        </span>
                      </td>
                      <td>
                        <div style={{ fontSize: 12.5 }}>{t.currentStep ?? "Waiting..."}</div>
                        {t.progress !== undefined && (
                          <div style={{ marginTop: 4, height: 4, background: "var(--surface-2)", borderRadius: 2, overflow: "hidden", maxWidth: 220 }}>
                            <div style={{ width: `${pct}%`, height: "100%", background: "var(--accent-bright)" }} />
                          </div>
                        )}
                      </td>
                      <td className="muted" style={{ fontSize: 12 }}>
                        <code>{t.chromeId}</code> · <code>{t.model ?? "auto"}</code>
                      </td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <Link href={`/tasks/${t.taskId}`} className="btn sm">
                            Observe Live
                          </Link>
                          <Link href={`/chromes/${t.chromeId}`} className="btn secondary sm">
                            Desktop
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <TaskSubmitForm
        chromes={chromes}
        profiles={profiles}
        models={models}
        engines={engines}
        onSubmitted={async (taskId) => {
          await loadTasksOnly();
          router.push(`/tasks/${taskId}`);
        }}
      />

      {message && <div className="card card-alert-ok">{message}</div>}
      {error && <div className="card card-alert-err">{error}</div>}

      <div className="card animate-enter delay-2">
        <div className="card-header">
          <h3 className="card-title">Task Queue ({tasks.length})</h3>
          <div className="row">
            <select
              aria-label="Filter tasks by status"
              className="select"
              style={{ width: 200 }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All Statuses</option>
              <option value="queued">queued</option>
              <option value="running">running</option>
              <option value="verifying">verifying</option>
              <option value="waiting_login">waiting_login</option>
              <option value="waiting_verification">waiting_verification</option>
              <option value="waiting_human">waiting_human</option>
              <option value="success">success</option>
              <option value="failed">failed</option>
              <option value="timeout">timeout</option>
              <option value="cancelled">cancelled</option>
            </select>
            <button type="button" className="btn secondary sm" onClick={() => void handleCleanupOld()}>
              Cleanup (&gt;7d)
            </button>
            <button type="button" className="btn secondary sm" onClick={() => void load()}>
              Refresh
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Task ID</th>
                <th>Status</th>
                <th>Chrome</th>
                <th>Mode / Engine</th>
                <th>Step</th>
                <th>Created</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {tasks.length === 0 ? (
                <tr>
                  <td colSpan={7} className="muted">No tasks found.</td>
                </tr>
              ) : (
                tasks.map((t) => {
                  const st = describeTaskStatus(t.status);
                  return (
                    <tr key={t.taskId}>
                      <td>
                        <Link href={`/tasks/${t.taskId}`} className="link-accent">
                          <code>{t.taskId}</code>
                        </Link>
                      </td>
                      <td>
                        <span className={`badge ${st.badgeClass}`}>
                          {st.pulse && <span className="status-dot pulse" />}
                          {t.status}
                        </span>
                      </td>
                      <td>
                        <Link href={`/chromes/${t.chromeId}`} className="link-accent">
                          <code>{t.chromeId}</code>
                        </Link>
                      </td>
                      <td>{t.mode} / {t.engine}</td>
                      <td className="muted">{t.currentStep ?? "-"}</td>
                      <td className="muted mono" style={{ fontSize: 12 }}>
                        {formatShortTimestamp(t.createdAt)}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <Link href={`/tasks/${t.taskId}`} className="btn secondary sm">
                            {isTaskLiveStatus(t.status) ? "Observe" : "Detail"}
                          </Link>
                          {TerminalTaskStatuses.has(t.status) && (
                            <button
                              type="button"
                              className="btn danger sm"
                              onClick={() => void handleDeleteTask(t.taskId)}
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
