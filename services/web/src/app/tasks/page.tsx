"use client";

import type {
  ChromeDto,
  EngineDto,
  ModelDto,
  ProfileDto,
  TaskQueueStats,
  TaskStatusDto,
} from "@ai-browser/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { TaskSubmitForm } from "@/components/TaskSubmitForm";
import { ApiClientError, apiClient } from "@/lib/api-client";

export default function TasksPage() {
  const router = useRouter();
  const [tasks, setTasks] = useState<TaskStatusDto[]>([]);
  const [stats, setStats] = useState<TaskQueueStats | null>(null);
  const [chromes, setChromes] = useState<ChromeDto[]>([]);
  const [profiles, setProfiles] = useState<ProfileDto[]>([]);
  const [models, setModels] = useState<ModelDto[]>([]);
  const [engines, setEngines] = useState<EngineDto[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [taskList, queueStats, chromeList, profileList, modelList, engineList] = await Promise.all([
        apiClient.listTasks(statusFilter ? { status: statusFilter } : undefined),
        apiClient.getTaskStats(),
        apiClient.listChromes(),
        apiClient.listProfiles(),
        apiClient.listModels(),
        apiClient.listEngines(),
      ]);
      setTasks(taskList);
      setStats(queueStats);
      setChromes(chromeList);
      setProfiles(profileList);
      setModels(modelList);
      setEngines(engineList);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load task center");
    }
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Async Task Center</h1>

      {stats && (
        <div className="grid" style={{ marginBottom: 16 }}>
          <div className="card">
            <div className="muted">Waiting / Delayed</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{stats.waiting + stats.delayed}</div>
          </div>
          <div className="card">
            <div className="muted">Active</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{stats.active}</div>
          </div>
          <div className="card">
            <div className="muted">Waiting Human</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{stats.pausedOrHuman ?? 0}</div>
          </div>
          <div className="card">
            <div className="muted">Completed / Failed</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>
              {stats.completed} / {stats.failed}
            </div>
          </div>
        </div>
      )}

      <TaskSubmitForm
        chromes={chromes}
        profiles={profiles}
        models={models}
        engines={engines}
        onSubmitted={async (taskId) => {
          await load();
          router.push(`/tasks/${taskId}`);
        }}
      />

      {error && <div className="card" style={{ borderColor: "var(--err)" }}>{error}</div>}

      <div className="card">
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Task Queue</h3>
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
              <option value="waiting_login">waiting_login</option>
              <option value="waiting_verification">waiting_verification</option>
              <option value="waiting_human">waiting_human</option>
              <option value="success">success</option>
              <option value="failed">failed</option>
              <option value="cancelled">cancelled</option>
            </select>
            <button type="button" className="btn secondary" onClick={() => void load()}>
              Refresh
            </button>
          </div>
        </div>

        <table className="table">
          <thead>
            <tr>
              <th>Task ID</th>
              <th>Status</th>
              <th>Chrome</th>
              <th>Mode / Engine</th>
              <th>Step</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {tasks.length === 0 ? (
              <tr>
                <td colSpan={6} className="muted">No tasks found.</td>
              </tr>
            ) : (
              tasks.map((t) => (
                <tr key={t.taskId}>
                  <td>
                    <Link href={`/tasks/${t.taskId}`} style={{ color: "var(--accent)" }}>
                      <code>{t.taskId}</code>
                    </Link>
                  </td>
                  <td>
                    <span
                      className={`badge ${
                        t.status === "success"
                          ? "ok"
                          : t.status === "failed" || t.status === "timeout"
                            ? "err"
                            : "warn"
                      }`}
                    >
                      {t.status}
                    </span>
                  </td>
                  <td><code>{t.chromeId}</code></td>
                  <td>{t.mode} / {t.engine}</td>
                  <td className="muted">{t.currentStep ?? "-"}</td>
                  <td className="muted">{t.createdAt}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
