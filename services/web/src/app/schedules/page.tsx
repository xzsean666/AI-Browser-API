"use client";

import type {
  ActionDSL,
  ChromeDto,
  EngineDto,
  EngineMode,
  ModelDto,
  ProfileDto,
  ScheduledTaskDto,
  ScheduleType,
} from "@ai-browser/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { RefreshIcon, ScheduleIcon } from "@/components/Icons";
import { PromptTemplateBar } from "@/components/PromptTemplateBar";
import { ApiClientError, apiClient } from "@/lib/api-client";
import {
  DEFAULT_ACTIONS_JSON,
  formatModelOptionLabel,
  formatShortTimestamp,
} from "@/lib/ui-helpers";

export default function SchedulesPage() {
  const router = useRouter();
  const [schedules, setSchedules] = useState<ScheduledTaskDto[]>([]);
  const [profiles, setProfiles] = useState<ProfileDto[]>([]);
  const [chromes, setChromes] = useState<ChromeDto[]>([]);
  const [models, setModels] = useState<ModelDto[]>([]);
  const [engines, setEngines] = useState<EngineDto[]>([]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [profileId, setProfileId] = useState("");
  const [modelId, setModelId] = useState("");
  const [modelName, setModelName] = useState("");
  const [mode, setMode] = useState<EngineMode>("natural");
  const [engine, setEngine] = useState("");
  const [instruction, setInstruction] = useState("");
  const [actionsJson, setActionsJson] = useState(DEFAULT_ACTIONS_JSON);
  const [scheduleType, setScheduleType] = useState<ScheduleType>("interval");
  const [everyMinutes, setEveryMinutes] = useState(60);
  const [cron, setCron] = useState("0 9 * * *");
  const [enabled, setEnabled] = useState(true);
  const [autoStartChrome, setAutoStartChrome] = useState(true);

  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [schedList, profList, chromeList, modelList, engineList] = await Promise.all([
        apiClient.listSchedules(),
        apiClient.listProfiles(),
        apiClient.listChromes(),
        apiClient.listModels(),
        apiClient.listEngines(),
      ]);
      setSchedules(schedList);
      setProfiles(profList);
      setChromes(chromeList);
      setModels(modelList);
      setEngines(engineList);
      setProfileId((prev) => prev || profList[0]?.id || "");
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load schedules");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function resetForm() {
    setEditingId(null);
    setName("");
    setProfileId(profiles[0]?.id ?? "");
    setModelId("");
    setModelName("");
    setMode("natural");
    setEngine("");
    setInstruction("");
    setActionsJson(DEFAULT_ACTIONS_JSON);
    setScheduleType("interval");
    setEveryMinutes(60);
    setCron("0 9 * * *");
    setEnabled(true);
    setAutoStartChrome(true);
  }

  function startEdit(s: ScheduledTaskDto) {
    setEditingId(s.id);
    setName(s.name);
    setProfileId(s.profileId);
    setModelId(s.modelId ?? "");
    setModelName(s.modelName ?? "");
    setMode(s.mode);
    setEngine(s.engine ?? "");
    setInstruction(s.instruction ?? "");
    setActionsJson(s.actions ? JSON.stringify(s.actions, null, 2) : DEFAULT_ACTIONS_JSON);
    setScheduleType(s.scheduleType);
    setEveryMinutes(s.everyMinutes ?? 60);
    setCron(s.cron ?? "0 9 * * *");
    setEnabled(s.enabled);
    setAutoStartChrome(s.autoStartChrome);
    setMessage(null);
    setError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);

    try {
      let parsedActions: ActionDSL[] | undefined;
      if (mode === "actions") {
        const raw = JSON.parse(actionsJson);
        if (!Array.isArray(raw) || raw.length === 0) {
          throw new Error("Actions JSON must be a non-empty array");
        }
        parsedActions = raw as ActionDSL[];
      }

      const targetProfileId = profileId || profiles[0]?.id || "";
      if (!targetProfileId) {
        throw new Error("Please create a Profile first");
      }

      if (editingId) {
        await apiClient.updateSchedule(editingId, {
          name: name.trim(),
          profileId: targetProfileId,
          modelId: modelId || null,
          modelName: modelName.trim() || null,
          mode,
          engine: engine || null,
          instruction: mode === "natural" ? instruction.trim() : null,
          actions: mode === "actions" ? parsedActions ?? null : null,
          scheduleType,
          everyMinutes: scheduleType === "interval" ? Number(everyMinutes) : null,
          cron: scheduleType === "cron" ? cron.trim() : null,
          enabled,
          autoStartChrome,
        });
        setMessage(`Updated schedule "${name.trim()}".`);
      } else {
        await apiClient.createSchedule({
          name: name.trim(),
          profileId: targetProfileId,
          ...(modelId ? { modelId } : {}),
          ...(modelName.trim() ? { modelName: modelName.trim() } : {}),
          mode,
          ...(engine ? { engine } : {}),
          ...(mode === "natural" ? { instruction: instruction.trim() } : { actions: parsedActions }),
          scheduleType,
          ...(scheduleType === "interval"
            ? { everyMinutes: Number(everyMinutes) }
            : { cron: cron.trim() }),
          enabled,
          autoStartChrome,
        });
        setMessage(`Created schedule "${name.trim()}".`);
      }

      resetForm();
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to save schedule",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(s: ScheduledTaskDto) {
    setBusyId(s.id);
    setError(null);
    try {
      await apiClient.updateSchedule(s.id, { enabled: !s.enabled });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to toggle schedule");
    } finally {
      setBusyId(null);
    }
  }

  async function handleRunNow(s: ScheduledTaskDto) {
    setBusyId(s.id);
    setError(null);
    setMessage(null);
    try {
      const accepted = await apiClient.runScheduleNow(s.id);
      setMessage(`Triggered "${s.name}" -> Task ${accepted.taskId}`);
      await load();
      router.push(`/tasks/${accepted.taskId}`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to trigger schedule");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(s: ScheduledTaskDto) {
    if (!window.confirm(`Delete schedule "${s.name}"?`)) return;
    setBusyId(s.id);
    setError(null);
    try {
      await apiClient.deleteSchedule(s.id);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to delete schedule");
    } finally {
      setBusyId(null);
    }
  }

  const matchingEngines = engines.filter((eng) => eng.modes.includes(mode));

  return (
    <div>
      <header className="page-header animate-enter">
        <div>
          <div className="page-eyebrow">
            <ScheduleIcon width={14} height={14} />
            Recurring Profile Automation
          </div>
          <h1 className="page-title">Scheduled Tasks</h1>
          <p className="page-subtitle">
            Schedule recurring jobs targeting a specific <code>Profile</code> and chosen <code>AI</code> (from your AI List) on interval or 5-field cron rules.
          </p>
        </div>
        <button type="button" className="btn secondary" onClick={() => void load()}>
          <RefreshIcon width={14} height={14} />
          Refresh
        </button>
      </header>

      <form className="card animate-enter delay-1" onSubmit={handleSubmit}>
        <div className="card-header">
          <h3 className="card-title">
            {editingId ? `Edit Schedule (${editingId})` : "Create Scheduled Task"}
          </h3>
          <span className="badge accent">Profile + AI Routing</span>
        </div>

        <PromptTemplateBar
          mode={mode}
          currentInstruction={instruction}
          currentActionsJson={actionsJson}
          onApply={(tpl) => {
            setMode(tpl.mode);
            setEngine("");
            if (tpl.instruction !== undefined) setInstruction(tpl.instruction);
            if (tpl.actionsJson !== undefined) setActionsJson(tpl.actionsJson);
          }}
        />

        <div className="grid">
          <div>
            <label htmlFor="sch-name" className="field-label">Schedule Name</label>
            <input
              id="sch-name"
              className="input"
              placeholder="e.g. Daily Orders Sync"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div>
            <label htmlFor="sch-profile" className="field-label">Target Profile</label>
            <select
              id="sch-profile"
              className="select"
              value={profileId || profiles[0]?.id || ""}
              onChange={(e) => setProfileId(e.target.value)}
              required
            >
              {profiles.length === 0 ? (
                <option value="">No Profiles available</option>
              ) : (
                profiles.map((p) => {
                  const boundChr = p.boundChromeId
                    ? chromes.find((c) => c.id === p.boundChromeId)
                    : undefined;
                  return (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.id}) — {boundChr ? `Chrome: ${boundChr.name} [${boundChr.status}]` : "Unbound"}
                    </option>
                  );
                })
              )}
            </select>
          </div>

          <div>
            <label htmlFor="sch-model" className="field-label">AI Entry (optional)</label>
            <select
              id="sch-model"
              className="select"
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
            >
              <option value="">Use Profile Default / Global Default AI</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {formatModelOptionLabel(m)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="sch-model-override" className="field-label">Model ID Override (optional)</label>
            <input
              id="sch-model-override"
              className="input"
              placeholder="Optional model override"
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="sch-mode" className="field-label">Execution Mode</label>
            <select
              id="sch-mode"
              className="select"
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as EngineMode);
                setEngine("");
              }}
            >
              <option value="natural">Natural Language (AI Agent)</option>
              <option value="actions">Structured JSON Actions</option>
            </select>
          </div>

          <div>
            <label htmlFor="sch-engine" className="field-label">Engine (optional)</label>
            <select
              id="sch-engine"
              className="select"
              value={engine}
              onChange={(e) => setEngine(e.target.value)}
            >
              <option value="">Default Engine for Mode</option>
              {matchingEngines.map((eng) => (
                <option key={eng.id} value={eng.id}>
                  {eng.name} ({eng.status})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="sch-type" className="field-label">Trigger Type</label>
            <select
              id="sch-type"
              className="select"
              value={scheduleType}
              onChange={(e) => setScheduleType(e.target.value as ScheduleType)}
            >
              <option value="interval">Every N Minutes</option>
              <option value="cron">Cron Expression (5-field)</option>
            </select>
          </div>

          {scheduleType === "interval" ? (
            <div>
              <label htmlFor="sch-every" className="field-label">Interval (minutes)</label>
              <input
                id="sch-every"
                type="number"
                min={1}
                max={10080}
                className="input"
                value={everyMinutes}
                onChange={(e) => setEveryMinutes(Number(e.target.value))}
                required
              />
            </div>
          ) : (
            <div>
              <label htmlFor="sch-cron" className="field-label">Cron (min hour day mon dow)</label>
              <input
                id="sch-cron"
                className="input mono"
                placeholder="0 9 * * *"
                value={cron}
                onChange={(e) => setCron(e.target.value)}
                required
              />
            </div>
          )}
        </div>

        <div style={{ marginTop: 12 }}>
          {mode === "natural" ? (
            <div>
              <label htmlFor="sch-instruction" className="field-label">AI Instruction</label>
              <textarea
                id="sch-instruction"
                className="textarea"
                rows={3}
                placeholder="Open https://example.com and collect today's report..."
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                required
              />
            </div>
          ) : (
            <div>
              <label htmlFor="sch-actions" className="field-label">Action DSL JSON Array</label>
              <textarea
                id="sch-actions"
                className="textarea mono"
                rows={6}
                value={actionsJson}
                onChange={(e) => setActionsJson(e.target.value)}
                required
              />
            </div>
          )}
        </div>

        <div className="row" style={{ marginTop: 12, gap: 18 }}>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            Schedule Enabled
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={autoStartChrome}
              onChange={(e) => setAutoStartChrome(e.target.checked)}
            />
            Auto-start bound Chrome if stopped
          </label>
        </div>

        <div className="row" style={{ marginTop: 14 }}>
          <button type="submit" className="btn" disabled={saving || profiles.length === 0}>
            {saving ? "Saving..." : editingId ? "Save Schedule" : "Create Schedule"}
          </button>
          {editingId && (
            <button type="button" className="btn secondary" onClick={resetForm}>
              Cancel
            </button>
          )}
        </div>
      </form>

      {message && <div className="card card-alert-ok">{message}</div>}
      {error && <div className="card card-alert-err">{error}</div>}

      <div className="card animate-enter delay-2">
        <div className="card-header">
          <h3 className="card-title">Configured Schedules ({schedules.length})</h3>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Profile &amp; AI</th>
                <th>Rule</th>
                <th>Next / Last Run</th>
                <th>Runs</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {schedules.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted">No scheduled tasks configured yet.</td>
                </tr>
              ) : (
                schedules.map((s) => {
                  const prof = profiles.find((p) => p.id === s.profileId);
                  const ai = s.modelId ? models.find((m) => m.id === s.modelId) : undefined;
                  return (
                    <tr key={s.id}>
                      <td>
                        <div className="row" style={{ gap: 8 }}>
                          <strong>{s.name}</strong>
                          <span className={`badge ${s.enabled ? "ok" : "warn"}`}>
                            {s.enabled ? "enabled" : "paused"}
                          </span>
                        </div>
                        <div className="muted mono" style={{ fontSize: 11.5, marginTop: 3 }}>
                          {s.id} · {s.mode}
                        </div>
                        {s.lastError && (
                          <div style={{ fontSize: 12, color: "var(--err-text)", marginTop: 4 }}>
                            {s.lastError}
                          </div>
                        )}
                      </td>
                      <td>
                        <div>
                          Profile: <code>{prof ? prof.name : s.profileId}</code>
                        </div>
                        <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                          AI: <code>{ai ? ai.name : s.modelId ? s.modelId : "Profile / Global Default"}</code>
                          {s.modelName ? ` (${s.modelName})` : ""}
                        </div>
                      </td>
                      <td>
                        <code>
                          {s.scheduleType === "cron" ? s.cron : `every ${s.everyMinutes}m`}
                        </code>
                        {s.autoStartChrome && (
                          <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>
                            auto-start Chrome
                          </div>
                        )}
                      </td>
                      <td className="muted mono" style={{ fontSize: 12 }}>
                        <div>Next: {s.nextRunAt ? formatShortTimestamp(s.nextRunAt) : "-"}</div>
                        <div>Last: {s.lastRunAt ? formatShortTimestamp(s.lastRunAt) : "-"}</div>
                        {s.lastTaskId && (
                          <div>
                            Task:{" "}
                            <Link href={`/tasks/${s.lastTaskId}`} className="link-accent">
                              {s.lastTaskId}
                            </Link>
                          </div>
                        )}
                      </td>
                      <td className="mono">{s.runCount}</td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <button
                            type="button"
                            className="btn sm"
                            disabled={busyId === s.id}
                            onClick={() => void handleRunNow(s)}
                          >
                            Run Now
                          </button>
                          <button
                            type="button"
                            className="btn secondary sm"
                            disabled={busyId === s.id}
                            onClick={() => void handleToggle(s)}
                          >
                            {s.enabled ? "Pause" : "Enable"}
                          </button>
                          <button
                            type="button"
                            className="btn secondary sm"
                            onClick={() => startEdit(s)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn danger sm"
                            disabled={busyId === s.id}
                            onClick={() => void handleDelete(s)}
                          >
                            Delete
                          </button>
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
