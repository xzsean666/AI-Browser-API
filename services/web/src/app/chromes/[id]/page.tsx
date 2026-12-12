"use client";

import type {
  ChromeDownloadFile,
  ChromeDto,
  EngineDto,
  EngineMode,
  ModelDto,
  ProfileDto,
  TabDto,
  TaskStatusDto,
  UnifiedTaskResult,
} from "@ai-browser/contracts";
import Link from "next/link";
import { useParams } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { PromptTemplateBar } from "@/components/PromptTemplateBar";
import {
  DEFAULT_TASK_ADVANCED,
  TaskAdvancedFields,
  type TaskAdvancedState,
} from "@/components/TaskSubmitForm";
import { VncViewer } from "@/components/VncViewer";
import { ApiClientError, apiClient } from "@/lib/api-client";
import {
  buildCreateTaskPayload,
  describeControlMode,
  getHumanInterventionActions,
  resolveAutoModelSummary,
  toBffArtifactUrl,
} from "@/lib/ui-helpers";

const DEFAULT_ACTIONS_JSON = JSON.stringify(
  [
    { type: "goto", url: "https://example.com", waitUntil: "load" },
    { type: "snapshot", includeText: true },
    { type: "screenshot", fullPage: false },
  ],
  null,
  2,
);

export default function ChromeDetailPage() {
  const params = useParams<{ id: string }>();
  const chromeId = params.id;

  const [chrome, setChrome] = useState<ChromeDto | null>(null);
  const [profiles, setProfiles] = useState<ProfileDto[]>([]);
  const [models, setModels] = useState<ModelDto[]>([]);
  const [engines, setEngines] = useState<EngineDto[]>([]);
  const [tabs, setTabs] = useState<TabDto[]>([]);
  const [downloads, setDownloads] = useState<ChromeDownloadFile[]>([]);
  const [recentTasks, setRecentTasks] = useState<TaskStatusDto[]>([]);
  const [newTabUrl, setNewTabUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busyLifecycle, setBusyLifecycle] = useState(false);

  // Interactive GUI AI Browser Operator state
  const [mode, setMode] = useState<EngineMode>("natural");
  const [selectedModelId, setSelectedModelId] = useState("");
  const [selectedEngineId, setSelectedEngineId] = useState("");
  const [selectedTabTarget, setSelectedTabTarget] = useState("active");
  const [instruction, setInstruction] = useState("");
  const [actionsJson, setActionsJson] = useState(DEFAULT_ACTIONS_JSON);
  const [advanced, setAdvanced] = useState<TaskAdvancedState>(DEFAULT_TASK_ADVANCED);
  const [submittingTask, setSubmittingTask] = useState(false);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [activeResult, setActiveResult] = useState<UnifiedTaskResult | null>(null);
  const [taskActionBusy, setTaskActionBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [c, profList, modelList, engineList, taskList, dlList] = await Promise.all([
        apiClient.getChrome(chromeId),
        apiClient.listProfiles(),
        apiClient.listModels(),
        apiClient.listEngines(),
        apiClient.listTasks({ chromeId }),
        apiClient.listChromeDownloads(chromeId).catch(() => []),
      ]);
      setChrome(c);
      setProfiles(profList);
      setModels(modelList);
      setEngines(engineList);
      setRecentTasks(taskList.slice(0, 10));
      setDownloads(dlList);
      if (!activeTaskId && taskList.length > 0) {
        setActiveTaskId(taskList[0]!.taskId);
      }
      if (c.status === "running") {
        setTabs(await apiClient.listTabs(chromeId));
      } else {
        setTabs([]);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load Chrome workspace");
    }
  }, [chromeId, activeTaskId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll active AI task result for live GUI feedback
  useEffect(() => {
    if (!activeTaskId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function pollTask() {
      if (!activeTaskId) return;
      try {
        const res = await apiClient.getTaskResult(activeTaskId);
        if (cancelled) return;
        setActiveResult(res);
        const isWaitingHuman =
          res.status === "waiting_login" ||
          res.status === "waiting_verification" ||
          res.status === "waiting_human";
        if (!res.ready && !isWaitingHuman) {
          timer = setTimeout(() => void pollTask(), 1200);
        } else {
          // Refresh Chrome controlMode & tabs & recent tasks once paused/finished
          const [c, taskList] = await Promise.all([
            apiClient.getChrome(chromeId),
            apiClient.listTasks({ chromeId }),
          ]);
          if (!cancelled) {
            setChrome(c);
            setRecentTasks(taskList.slice(0, 10));
            setDownloads(await apiClient.listChromeDownloads(chromeId).catch(() => []));
            if (c.status === "running") {
              setTabs(await apiClient.listTabs(chromeId).catch(() => []));
            }
          }
        }
      } catch {
        if (!cancelled) {
          timer = setTimeout(() => void pollTask(), 2500);
        }
      }
    }

    void pollTask();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeTaskId, chromeId]);

  async function runLifecycle(fn: () => Promise<unknown>) {
    setBusyLifecycle(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Operation failed");
    } finally {
      setBusyLifecycle(false);
    }
  }

  async function handleOpenTab(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.openTab(chromeId, newTabUrl.trim() ? { url: newTabUrl.trim() } : {});
      setNewTabUrl("");
      setTabs(await apiClient.listTabs(chromeId));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to open tab");
    }
  }

  async function handleCloseTab(tabId: string) {
    setError(null);
    try {
      await apiClient.closeTab(chromeId, tabId);
      setTabs(await apiClient.listTabs(chromeId));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to close tab");
    }
  }

  async function handleRunAiTask(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmittingTask(true);
    try {
      const tabStrategy =
        selectedTabTarget === "new"
          ? ("new" as const)
          : selectedTabTarget === "active"
            ? ("active" as const)
            : ("target" as const);

      const payload = buildCreateTaskPayload({
        chromeId,
        tabStrategy,
        ...(tabStrategy === "target" ? { tabId: selectedTabTarget } : {}),
        mode,
        instruction,
        actionsJson,
        modelId: selectedModelId,
        engineId: selectedEngineId,
        priority: 8,
        ...advanced,
      });

      const accepted = await apiClient.createTask(payload);

      setActiveTaskId(accepted.taskId);
      setActiveResult(null);
      if (mode === "natural") {
        setInstruction("");
      }
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to run AI task",
      );
    } finally {
      setSubmittingTask(false);
    }
  }

  async function handleTaskIntervention(fn: () => Promise<unknown>) {
    if (!activeTaskId) return;
    setTaskActionBusy(true);
    setError(null);
    try {
      await fn();
      const updated = await apiClient.getTaskResult(activeTaskId);
      setActiveResult(updated);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Task intervention failed");
    } finally {
      setTaskActionBusy(false);
    }
  }

  const modeInfo = chrome ? describeControlMode(chrome.controlMode) : null;
  const boundProfile = chrome ? profiles.find((p) => p.id === chrome.profileId) : undefined;
  const autoModelSummary = resolveAutoModelSummary(chromeId, chrome ? [chrome] : [], profiles, models);
  const matchingEngines = engines.filter((eng) => eng.modes.includes(mode));
  const humanUi = activeResult ? getHumanInterventionActions(activeResult.status) : null;
  const screenshotUrl = toBffArtifactUrl(activeResult?.screenshot ?? null);

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Browser GUI &amp; AI Control: {chrome?.name ?? chromeId}</h1>
      {error && <div className="card" style={{ borderColor: "var(--err)" }}>{error}</div>}

      {chrome && (
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div>
              <div>
                <strong>Status:</strong>{" "}
                <span className={`badge ${chrome.status === "running" ? "ok" : "warn"}`}>
                  {chrome.status}
                </span>{" "}
                <strong style={{ marginLeft: 12 }}>Control Mode:</strong>{" "}
                <span className={`badge ${modeInfo?.badgeClass}`}>{modeInfo?.label}</span>
              </div>
              <div className="muted" style={{ marginTop: 6 }}>
                ID: <code>{chrome.id}</code> | Profile:{" "}
                <Link href="/profiles" style={{ color: "var(--accent)" }}>
                  <code>{boundProfile ? `${boundProfile.name} (${chrome.profileId})` : chrome.profileId}</code>
                </Link>{" "}
                | Container: <code>{chrome.containerName}</code>
              </div>
              <div className="muted" style={{ marginTop: 4 }}>
                Default AI Key: <code>{autoModelSummary}</code>{" "}
                (<Link href="/models" style={{ color: "var(--accent)" }}>Manage AI Keys</Link>)
              </div>
            </div>

            <div className="row">
              {chrome.status !== "running" ? (
                <button
                  type="button"
                  className="btn"
                  disabled={busyLifecycle}
                  onClick={() => void runLifecycle(() => apiClient.startChrome(chromeId))}
                >
                  Start Chrome
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={busyLifecycle}
                    onClick={() => void runLifecycle(() => apiClient.stopChrome(chromeId))}
                  >
                    Stop
                  </button>
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={busyLifecycle}
                    onClick={() => void runLifecycle(() => apiClient.restartChrome(chromeId))}
                  >
                    Restart
                  </button>
                </>
              )}
              {chrome.controlMode === "human_takeover" ? (
                <button
                  type="button"
                  className="btn"
                  disabled={busyLifecycle}
                  onClick={() => void runLifecycle(() => apiClient.releaseChrome(chromeId))}
                >
                  Release Takeover
                </button>
              ) : (
                <button
                  type="button"
                  className="btn warn"
                  disabled={busyLifecycle}
                  onClick={() => void runLifecycle(() => apiClient.takeoverChrome(chromeId))}
                >
                  Human Takeover
                </button>
              )}
              <button type="button" className="btn secondary" onClick={() => void load()}>
                Refresh
              </button>
            </div>
          </div>
        </div>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(440px, 1fr))",
          gap: 16,
          alignItems: "start",
        }}
      >
        <VncViewer
          chromeId={chromeId}
          isRunning={chrome?.status === "running"}
          controlMode={chrome?.controlMode}
        />

        <div className="card">
          <h3 style={{ marginTop: 0 }}>AI Browser Operator (GUI Control)</h3>
          <p className="muted" style={{ marginTop: 0 }}>
            Send natural-language AI commands or structured actions directly to this browser while watching the live desktop.
          </p>

          <form onSubmit={handleRunAiTask}>
            <PromptTemplateBar
              mode={mode}
              currentInstruction={instruction}
              currentActionsJson={actionsJson}
              onApply={(tpl) => {
                setMode(tpl.mode);
                setSelectedEngineId("");
                if (tpl.instruction !== undefined) setInstruction(tpl.instruction);
                if (tpl.actionsJson !== undefined) setActionsJson(tpl.actionsJson);
                setAdvanced((prev) => ({
                  ...prev,
                  ...(tpl.sensitiveActions?.length
                    ? { sensitiveActionsText: tpl.sensitiveActions.join(", ") }
                    : {}),
                  ...(tpl.verificationMode !== undefined
                    ? { verificationMode: tpl.verificationMode ?? "" }
                    : {}),
                }));
              }}
            />
            <div className="grid">
              <div>
                <label htmlFor="gui-mode" className="muted">Execution Mode</label>
                <select
                  id="gui-mode"
                  className="select"
                  value={mode}
                  onChange={(e) => {
                    setMode(e.target.value as EngineMode);
                    setSelectedEngineId("");
                  }}
                >
                  <option value="natural">AI Natural Language</option>
                  <option value="actions">Structured JSON Actions</option>
                </select>
              </div>

              <div>
                <label htmlFor="gui-model" className="muted">AI API Key / Model</label>
                <select
                  id="gui-model"
                  className="select"
                  value={selectedModelId}
                  onChange={(e) => setSelectedModelId(e.target.value)}
                >
                  <option value="">{autoModelSummary}</option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.provider}/{m.modelName})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="gui-tab" className="muted">Target Tab</label>
                <select
                  id="gui-tab"
                  className="select"
                  value={selectedTabTarget}
                  onChange={(e) => setSelectedTabTarget(e.target.value)}
                >
                  <option value="active">Active Tab</option>
                  <option value="new">Open New Tab</option>
                  {tabs.map((t) => (
                    <option key={t.targetId} value={t.targetId}>
                      Tab: {t.title || t.url} ({t.targetId.slice(0, 8)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="gui-engine" className="muted">Engine (optional)</label>
                <select
                  id="gui-engine"
                  className="select"
                  value={selectedEngineId}
                  onChange={(e) => setSelectedEngineId(e.target.value)}
                >
                  <option value="">Default Engine for Mode</option>
                  {matchingEngines.map((eng) => (
                    <option key={eng.id} value={eng.id}>
                      {eng.name} ({eng.status})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div style={{ marginTop: 12 }}>
              {mode === "natural" ? (
                <div>
                  <label htmlFor="gui-instruction" className="muted">AI Instruction</label>
                  <textarea
                    id="gui-instruction"
                    className="textarea"
                    rows={3}
                    placeholder="e.g. Open https://news.ycombinator.com and summarize the top 5 stories..."
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                    required
                  />
                </div>
              ) : (
                <div>
                  <label htmlFor="gui-actions" className="muted">Action DSL JSON</label>
                  <textarea
                    id="gui-actions"
                    className="textarea"
                    rows={6}
                    style={{ fontFamily: "monospace" }}
                    value={actionsJson}
                    onChange={(e) => setActionsJson(e.target.value)}
                    required
                  />
                </div>
              )}
            </div>

            <TaskAdvancedFields value={advanced} onChange={setAdvanced} />

            <div className="row" style={{ marginTop: 12, justifyContent: "space-between" }}>
              <button
                type="submit"
                className="btn"
                disabled={submittingTask || chrome?.status !== "running"}
              >
                {submittingTask ? "Dispatching..." : "Run AI on Browser"}
              </button>
              {chrome?.status !== "running" && (
                <span className="muted">Start Chrome first to run AI tasks.</span>
              )}
            </div>
          </form>

          {activeResult && (
            <div
              style={{
                marginTop: 16,
                paddingTop: 14,
                borderTop: "1px solid var(--border)",
              }}
            >
              <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
                <div>
                  <strong>Live Task:</strong>{" "}
                  <Link href={`/tasks/${activeResult.taskId}`} style={{ color: "var(--accent)" }}>
                    <code>{activeResult.taskId}</code>
                  </Link>{" "}
                  <span
                    className={`badge ${
                      activeResult.success ? "ok" : activeResult.error ? "err" : "warn"
                    }`}
                  >
                    {activeResult.status}
                  </span>
                </div>
                <div className="row">
                  {!activeResult.ready && (
                    <button
                      type="button"
                      className="btn danger"
                      disabled={taskActionBusy}
                      onClick={() => void handleTaskIntervention(() => apiClient.cancelTask(activeResult.taskId))}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>

              <div className="muted" style={{ marginBottom: 8 }}>
                Engine: <code>{activeResult.engine}</code> | Model:{" "}
                <code>{activeResult.model ?? "none"}</code>
              </div>

              {humanUi?.showResume && (
                <div className="card" style={{ borderColor: "var(--warn)", marginBottom: 10 }}>
                  <div style={{ marginBottom: 8 }}>
                    <strong>Waiting for Manual Action</strong> — complete login/CAPTCHA in the remote desktop on the left, then click Resume.
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="btn"
                      disabled={taskActionBusy}
                      onClick={() => void handleTaskIntervention(() => apiClient.resumeTask(activeResult.taskId))}
                    >
                      Resume AI
                    </button>
                    <button
                      type="button"
                      className="btn danger"
                      disabled={taskActionBusy}
                      onClick={() => void handleTaskIntervention(() => apiClient.rejectTask(activeResult.taskId))}
                    >
                      Abort
                    </button>
                  </div>
                </div>
              )}

              {humanUi?.showApproveReject && (
                <div className="card" style={{ borderColor: "var(--warn)", marginBottom: 10 }}>
                  <div style={{ marginBottom: 8 }}>
                    <strong>Sensitive Action Approval Required</strong>
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="btn"
                      disabled={taskActionBusy}
                      onClick={() => void handleTaskIntervention(() => apiClient.approveTask(activeResult.taskId))}
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      className="btn danger"
                      disabled={taskActionBusy}
                      onClick={() => void handleTaskIntervention(() => apiClient.rejectTask(activeResult.taskId))}
                    >
                      Reject
                    </button>
                  </div>
                </div>
              )}

              {activeResult.error && (
                <p style={{ color: "var(--err)", fontSize: 13 }}>
                  <strong>{activeResult.error.code}:</strong> {activeResult.error.message}
                </p>
              )}

              {activeResult.summary && <p style={{ fontSize: 13 }}>{activeResult.summary}</p>}

              {activeResult.data !== null && (
                <pre style={{ overflowX: "auto", fontSize: 12, background: "#0b0f17", padding: 10, borderRadius: 6 }}>
                  {JSON.stringify(activeResult.data, null, 2)}
                </pre>
              )}

              {screenshotUrl && (
                <div style={{ marginTop: 8 }}>
                  <img
                    src={screenshotUrl}
                    alt="Latest task screenshot"
                    style={{ maxWidth: "100%", borderRadius: 6, border: "1px solid var(--border)" }}
                  />
                </div>
              )}

              {activeResult.executionLog.length > 0 && (
                <div style={{ marginTop: 8 }}>
                  <strong style={{ fontSize: 12 }}>Steps ({activeResult.executionLog.length})</strong>
                  <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 12 }} className="muted">
                    {activeResult.executionLog.slice(-6).map((entry) => (
                      <li key={`${entry.step}-${entry.timestamp}`}>
                        #{entry.step} <code>{entry.action}</code> ({entry.status})
                        {entry.detail ? ` — ${entry.detail}` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Open Tabs ({tabs.length})</h3>
          <form className="row" onSubmit={handleOpenTab}>
            <input
              className="input"
              style={{ width: 280 }}
              placeholder="https://example.com (optional)"
              value={newTabUrl}
              onChange={(e) => setNewTabUrl(e.target.value)}
            />
            <button type="submit" className="btn" disabled={chrome?.status !== "running"}>
              New Tab
            </button>
          </form>
        </div>

        <table className="table">
          <thead>
            <tr>
              <th>Tab ID</th>
              <th>Title</th>
              <th>URL</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {tabs.length === 0 ? (
              <tr>
                <td colSpan={4} className="muted">No open tabs (or Chrome is stopped).</td>
              </tr>
            ) : (
              tabs.map((t) => (
                <tr key={t.targetId}>
                  <td><code>{t.targetId}</code></td>
                  <td>{t.title || "(Untitled)"}</td>
                  <td><code>{t.url}</code></td>
                  <td>
                    <button
                      type="button"
                      className="btn danger"
                      onClick={() => void handleCloseTab(t.targetId)}
                    >
                      Close
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Downloads ({downloads.length})</h3>
          <button
            type="button"
            className="btn secondary"
            onClick={() => void apiClient.listChromeDownloads(chromeId).then(setDownloads).catch(() => {})}
          >
            Refresh Downloads
          </button>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Filename</th>
              <th>Size</th>
              <th>Modified</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {downloads.length === 0 ? (
              <tr>
                <td colSpan={4} className="muted">No downloaded files in this browser yet.</td>
              </tr>
            ) : (
              downloads.map((f) => (
                <tr key={f.filename}>
                  <td><code>{f.filename}</code></td>
                  <td>{Math.max(1, Math.round(f.sizeBytes / 1024))} KB</td>
                  <td className="muted">{f.modifiedAt}</td>
                  <td className="row">
                    <a
                      href={toBffArtifactUrl(f.downloadUrl) ?? "#"}
                      download={f.filename}
                      className="btn secondary"
                    >
                      Download
                    </a>
                    <button
                      type="button"
                      className="btn danger"
                      onClick={() =>
                        void apiClient
                          .deleteChromeDownload(chromeId, f.filename)
                          .then(() => apiClient.listChromeDownloads(chromeId))
                          .then(setDownloads)
                          .catch((err) =>
                            setError(err instanceof ApiClientError ? err.message : "Failed to delete file"),
                          )
                      }
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Recent AI Tasks on This Browser</h3>
        <table className="table">
          <thead>
            <tr>
              <th>Task ID</th>
              <th>Status</th>
              <th>Mode / Engine</th>
              <th>Model</th>
              <th>Step</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {recentTasks.length === 0 ? (
              <tr>
                <td colSpan={6} className="muted">No tasks run on this browser yet.</td>
              </tr>
            ) : (
              recentTasks.map((t) => (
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
                  <td>{t.mode} / {t.engine}</td>
                  <td><code>{t.model ?? "-"}</code></td>
                  <td className="muted">{t.currentStep ?? "-"}</td>
                  <td>
                    <button
                      type="button"
                      className="btn secondary"
                      onClick={() => setActiveTaskId(t.taskId)}
                    >
                      Inspect Here
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
