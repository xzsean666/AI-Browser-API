"use client";

import type {
  ChromeDownloadFile,
  ChromeDto,
  EngineDto,
  EngineMode,
  ModelDto,
  ProfileDto,
  ProxyDto,
  TabDto,
  TaskStatusDto,
  UnifiedTaskResult,
} from "@ai-browser/contracts";
import Link from "next/link";
import { useParams } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { HumanInterventionCard } from "@/components/HumanInterventionCard";
import { ChromeIcon, RefreshIcon, SparkIcon } from "@/components/Icons";
import { PromptTemplateBar } from "@/components/PromptTemplateBar";
import {
  DEFAULT_TASK_ADVANCED,
  TaskAdvancedFields,
  type TaskAdvancedState,
} from "@/components/TaskSubmitForm";
import { VncViewer } from "@/components/VncViewer";
import { ApiClientError, apiClient } from "@/lib/api-client";
import {
  DEFAULT_ACTIONS_JSON,
  buildCreateTaskPayload,
  describeControlMode,
  describeTaskStatus,
  formatBytes,
  formatModelOptionLabel,
  resolveAutoModelSummary,
  toBffArtifactUrl,
} from "@/lib/ui-helpers";

export default function ChromeDetailPage() {
  const params = useParams<{ id: string }>();
  const chromeId = params.id;

  const [chrome, setChrome] = useState<ChromeDto | null>(null);
  const [profiles, setProfiles] = useState<ProfileDto[]>([]);
  const [models, setModels] = useState<ModelDto[]>([]);
  const [proxies, setProxies] = useState<ProxyDto[]>([]);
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
  const hasAutoSelectedTaskRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const [c, profList, modelList, proxyList, engineList, taskList, dlList] = await Promise.all([
        apiClient.getChrome(chromeId),
        apiClient.listProfiles(),
        apiClient.listModels(),
        apiClient.listProxies().catch(() => []),
        apiClient.listEngines(),
        apiClient.listTasks({ chromeId }),
        apiClient.listChromeDownloads(chromeId).catch(() => []),
      ]);
      setChrome(c);
      setProfiles(profList);
      setModels(modelList);
      setProxies(proxyList);
      setEngines(engineList);
      setRecentTasks(taskList.slice(0, 10));
      setDownloads(dlList);
      if (!hasAutoSelectedTaskRef.current && taskList.length > 0) {
        hasAutoSelectedTaskRef.current = true;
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
  }, [chromeId]);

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
      hasAutoSelectedTaskRef.current = true;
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

  async function handleRetryActiveTask(sourceTaskId: string) {
    setTaskActionBusy(true);
    setError(null);
    try {
      const accepted = await apiClient.retryTask(sourceTaskId);
      setActiveTaskId(accepted.taskId);
      hasAutoSelectedTaskRef.current = true;
      setActiveResult(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to retry task");
    } finally {
      setTaskActionBusy(false);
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
  const screenshotUrl = toBffArtifactUrl(activeResult?.screenshot ?? null);
  const activeTaskBadge = activeResult ? describeTaskStatus(activeResult.status) : null;

  return (
    <div>
      <header className="page-header animate-enter">
        <div>
          <div className="page-eyebrow">
            <ChromeIcon width={14} height={14} />
            GUI Operator Workbench
          </div>
          <h1 className="page-title">{chrome?.name ?? chromeId}</h1>
          <p className="page-subtitle">
            Live noVNC remote desktop paired with direct AI Browser Operator dispatch and instant human-in-the-loop takeover.
          </p>
        </div>
        <div className="row">
          <Link href="/chromes" className="btn secondary sm">
            &larr; All Chromes
          </Link>
          <button type="button" className="btn secondary sm" onClick={() => void load()}>
            <RefreshIcon width={14} height={14} />
            Refresh
          </button>
        </div>
      </header>

      {error && <div className="card card-alert-err">{error}</div>}

      {chrome && (
        <div className="card animate-enter delay-1">
          <div className="row-between">
            <div>
              <div className="row" style={{ gap: 10 }}>
                <span className={`badge ${chrome.status === "running" ? "ok" : "warn"}`}>
                  <span className={`status-dot ${chrome.status === "running" ? "pulse" : ""}`} />
                  {chrome.status}
                </span>
                <span className={`badge ${modeInfo?.badgeClass}`}>
                  {modeInfo?.label}
                </span>
                <span className={`badge ${chrome.autoRestartOnIdle ? "accent" : "neutral"}`}>
                  Idle Auto-Restart: {chrome.autoRestartOnIdle ? "ON" : "OFF"}
                </span>
                <span className={`badge ${chrome.proxyId ? "accent" : "neutral"}`}>
                  {chrome.proxyId ? `Proxy: ${chrome.proxyLabel ?? chrome.proxyId}` : "Direct (No Proxy)"}
                </span>
              </div>
              <div className="muted" style={{ marginTop: 10, lineHeight: 1.7 }}>
                ID: <code>{chrome.id}</code> · Profile:{" "}
                <Link href="/profiles" className="link-accent">
                  <code>{boundProfile ? `${boundProfile.name} (${chrome.profileId})` : chrome.profileId}</code>
                </Link>{" "}
                · Container: <code>{chrome.containerName}</code>
              </div>
              <div className="muted" style={{ marginTop: 4 }}>
                Default AI Key: <code>{autoModelSummary}</code>{" "}
                (<Link href="/models" className="link-accent">Manage AI Keys</Link>) ·{" "}
                <Link href="/proxies" className="link-accent">Manage Proxies</Link>
              </div>
              <div className="row" style={{ marginTop: 8, gap: 8 }}>
                <label htmlFor="detail-proxy-select" className="muted" style={{ fontSize: 12.5 }}>
                  Outbound Proxy:
                </label>
                <select
                  id="detail-proxy-select"
                  className="select"
                  style={{ width: "auto", minWidth: 210, padding: "5px 10px", fontSize: 12.5 }}
                  value={chrome.proxyId ?? ""}
                  disabled={busyLifecycle || chrome.controlMode === "ai_busy"}
                  title="Switching proxy gracefully flushes Profile and recreates only this Chrome container"
                  onChange={(e) => {
                    const nextProxyId = e.target.value ? e.target.value : null;
                    void runLifecycle(() =>
                      apiClient.updateChrome(chromeId, { proxyId: nextProxyId }),
                    );
                  }}
                >
                  <option value="">Direct (No Proxy)</option>
                  {proxies.map((px) => (
                    <option key={px.id} value={px.id}>
                      {px.name} ({px.urlMasked})
                    </option>
                  ))}
                </select>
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
              <button
                type="button"
                className="btn secondary"
                disabled={busyLifecycle}
                title="Restart only this Chrome after a task completes and its queue is empty"
                onClick={() =>
                  void runLifecycle(() =>
                    apiClient.updateChrome(chromeId, {
                      autoRestartOnIdle: !chrome.autoRestartOnIdle,
                    }),
                  )
                }
              >
                {chrome.autoRestartOnIdle ? "Disable Idle Restart" : "Enable Idle Restart"}
              </button>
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
            </div>
          </div>
        </div>
      )}

      <div className="workbench-split animate-enter delay-2">
        <VncViewer
          chromeId={chromeId}
          isRunning={chrome?.status === "running"}
          controlMode={chrome?.controlMode}
          onActionComplete={load}
        />

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <SparkIcon width={17} height={17} style={{ color: "var(--accent-bright)" }} />
                AI Browser Operator
              </h3>
              <p className="muted" style={{ margin: "4px 0 0", fontSize: 12.5 }}>
                Send natural-language commands or structured actions while watching the live desktop.
              </p>
            </div>
          </div>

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
                <label htmlFor="gui-mode" className="field-label">Execution Mode</label>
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
                <label htmlFor="gui-model" className="field-label">AI API Key / Model</label>
                <select
                  id="gui-model"
                  className="select"
                  value={selectedModelId}
                  onChange={(e) => setSelectedModelId(e.target.value)}
                >
                  <option value="">{autoModelSummary}</option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {formatModelOptionLabel(m)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="gui-tab" className="field-label">Target Tab</label>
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
                <label htmlFor="gui-engine" className="field-label">Engine (optional)</label>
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
                  <label htmlFor="gui-instruction" className="field-label">AI Instruction</label>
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
                  <label htmlFor="gui-actions" className="field-label">Action DSL JSON</label>
                  <textarea
                    id="gui-actions"
                    className="textarea mono"
                    rows={6}
                    value={actionsJson}
                    onChange={(e) => setActionsJson(e.target.value)}
                    required
                  />
                </div>
              )}
            </div>

            <TaskAdvancedFields value={advanced} onChange={setAdvanced} />

            <div className="row-between" style={{ marginTop: 14 }}>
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
                marginTop: 18,
                paddingTop: 16,
                borderTop: "1px solid var(--border)",
              }}
            >
              <div className="row-between" style={{ marginBottom: 8 }}>
                <div className="row" style={{ gap: 8 }}>
                  <strong>Live Task:</strong>
                  <Link href={`/tasks/${activeResult.taskId}`} className="link-accent">
                    <code>{activeResult.taskId}</code>
                  </Link>
                  <span className={`badge ${activeTaskBadge?.badgeClass ?? "warn"}`}>
                    {activeTaskBadge?.pulse && <span className="status-dot pulse" />}
                    {activeResult.status}
                  </span>
                </div>
                <div className="row">
                  {activeResult.ready ? (
                    <button
                      type="button"
                      className="btn secondary sm"
                      disabled={taskActionBusy || chrome?.status !== "running"}
                      onClick={() => void handleRetryActiveTask(activeResult.taskId)}
                    >
                      Retry
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn danger sm"
                      disabled={taskActionBusy}
                      onClick={() => void handleTaskIntervention(() => apiClient.cancelTask(activeResult.taskId))}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>

              <div className="muted" style={{ marginBottom: 10 }}>
                Engine: <code>{activeResult.engine}</code> · Model:{" "}
                <code>{activeResult.model ?? "none"}</code>
              </div>

              <HumanInterventionCard
                status={activeResult.status}
                chromeId={activeResult.chromeId}
                busy={taskActionBusy}
                onResume={(note) =>
                  handleTaskIntervention(() => apiClient.resumeTask(activeResult.taskId, note ? { note } : {}))
                }
                onApprove={(note) =>
                  handleTaskIntervention(() => apiClient.approveTask(activeResult.taskId, note ? { note } : {}))
                }
                onReject={(note) =>
                  handleTaskIntervention(() => apiClient.rejectTask(activeResult.taskId, note ? { note } : {}))
                }
              />

              {activeResult.error && (
                <p style={{ color: "var(--err-text)", fontSize: 13 }}>
                  <strong>{activeResult.error.code}:</strong> {activeResult.error.message}
                </p>
              )}

              {activeResult.summary && <p style={{ fontSize: 13.5 }}>{activeResult.summary}</p>}

              {activeResult.data !== null && (
                <pre>{JSON.stringify(activeResult.data, null, 2)}</pre>
              )}

              {screenshotUrl && (
                <div style={{ marginTop: 10 }}>
                  <img
                    src={screenshotUrl}
                    alt="Latest task screenshot"
                    className="screenshot-frame"
                  />
                </div>
              )}

              {activeResult.executionLog.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <strong style={{ fontSize: 12 }}>Steps ({activeResult.executionLog.length})</strong>
                  <ul className="step-timeline">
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

      <div className="card animate-enter delay-3" style={{ marginTop: 18 }}>
        <div className="card-header">
          <h3 className="card-title">Open Tabs ({tabs.length})</h3>
          <form className="row" onSubmit={handleOpenTab}>
            <input
              className="input"
              style={{ width: 280 }}
              placeholder="https://example.com (optional)"
              value={newTabUrl}
              onChange={(e) => setNewTabUrl(e.target.value)}
            />
            <button type="submit" className="btn sm" disabled={chrome?.status !== "running"}>
              New Tab
            </button>
          </form>
        </div>

        <div className="table-wrap">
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
                        className="btn danger sm"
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
      </div>

      <div className="card animate-enter delay-3">
        <div className="card-header">
          <h3 className="card-title">Downloads ({downloads.length})</h3>
          <button
            type="button"
            className="btn secondary sm"
            onClick={() => void apiClient.listChromeDownloads(chromeId).then(setDownloads).catch(() => {})}
          >
            Refresh Downloads
          </button>
        </div>

        <div className="table-wrap">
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
                    <td>{formatBytes(f.sizeBytes)}</td>
                    <td className="muted">{f.modifiedAt}</td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <a
                          href={toBffArtifactUrl(f.downloadUrl) ?? "#"}
                          download={f.filename}
                          className="btn secondary sm"
                        >
                          Download
                        </a>
                        <button
                          type="button"
                          className="btn danger sm"
                          onClick={() => {
                            if (!window.confirm(`Delete downloaded file "${f.filename}"?`)) return;
                            void apiClient
                              .deleteChromeDownload(chromeId, f.filename)
                              .then(() => apiClient.listChromeDownloads(chromeId))
                              .then(setDownloads)
                              .catch((err) =>
                                setError(err instanceof ApiClientError ? err.message : "Failed to delete file"),
                              );
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card animate-enter delay-4">
        <div className="card-header">
          <h3 className="card-title">Recent AI Tasks on This Browser</h3>
        </div>
        <div className="table-wrap">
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
                recentTasks.map((t) => {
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
                      <td>{t.mode} / {t.engine}</td>
                      <td><code>{t.model ?? "-"}</code></td>
                      <td className="muted">{t.currentStep ?? "-"}</td>
                      <td>
                        <button
                          type="button"
                          className="btn secondary sm"
                          onClick={() => setActiveTaskId(t.taskId)}
                        >
                          Inspect Here
                        </button>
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
