"use client";

import type {
  ChromeDto,
  EngineDto,
  EngineMode,
  ModelDto,
  ProfileDto,
  VerificationMode,
} from "@ai-browser/contracts";
import { type FormEvent, useState } from "react";
import { TaskIcon } from "@/components/Icons";
import { PromptTemplateBar } from "@/components/PromptTemplateBar";
import { ApiClientError, apiClient } from "@/lib/api-client";
import {
  DEFAULT_ACTIONS_JSON,
  buildCreateTaskPayload,
  formatModelOptionLabel,
  resolveAutoModelSummary,
} from "@/lib/ui-helpers";

export { buildCreateTaskPayload };

export interface TaskAdvancedState {
  modelName: string;
  timeoutMs: number;
  maxSteps: number;
  verificationMode: VerificationMode | "";
  strictVerification: boolean;
  closeTabOnComplete?: boolean;
  sensitiveActionsText: string;
  webhookUrl: string;
}

export const DEFAULT_TASK_ADVANCED: TaskAdvancedState = {
  modelName: "",
  timeoutMs: 120_000,
  maxSteps: 40,
  verificationMode: "",
  strictVerification: false,
  closeTabOnComplete: undefined,
  sensitiveActionsText: "",
  webhookUrl: "",
};

export function TaskAdvancedFields({
  value,
  onChange,
}: {
  value: TaskAdvancedState;
  onChange: (next: TaskAdvancedState) => void;
}) {
  return (
    <details style={{ marginTop: 12 }}>
      <summary className="disclosure-summary">
        Advanced Execution &amp; Verification Options
      </summary>
      <div className="subpanel" style={{ marginTop: 10, marginBottom: 0 }}>
        <div className="grid">
          <div>
            <label className="field-label">Model ID Override (optional)</label>
            <input
              className="input"
              placeholder="e.g. nvidia/nemotron-3.5-lightning-30b-a3b"
              value={value.modelName}
              onChange={(e) => onChange({ ...value, modelName: e.target.value })}
            />
          </div>
          <div>
            <label className="field-label">Timeout (ms)</label>
            <input
              type="number"
              min={1000}
              max={1800000}
              className="input"
              value={value.timeoutMs}
              onChange={(e) => onChange({ ...value, timeoutMs: Number(e.target.value) })}
            />
          </div>
          <div>
            <label className="field-label">Max Steps</label>
            <input
              type="number"
              min={1}
              max={200}
              className="input"
              value={value.maxSteps}
              onChange={(e) => onChange({ ...value, maxSteps: Number(e.target.value) })}
            />
          </div>
          <div>
            <label className="field-label">Verification Mode</label>
            <select
              className="select"
              value={value.verificationMode}
              onChange={(e) =>
                onChange({ ...value, verificationMode: e.target.value as VerificationMode | "" })
              }
            >
              <option value="">Auto (rule / hybrid)</option>
              <option value="rule">rule</option>
              <option value="llm">llm</option>
              <option value="hybrid">hybrid</option>
            </select>
          </div>
          <div>
            <label className="field-label">Sensitive Keywords (comma-separated)</label>
            <input
              className="input"
              placeholder="pay, submit, delete"
              value={value.sensitiveActionsText}
              onChange={(e) => onChange({ ...value, sensitiveActionsText: e.target.value })}
            />
          </div>
          <div>
            <label className="field-label">Webhook Callback URL (optional)</label>
            <input
              className="input"
              placeholder="https://hooks.example.com/ai-browser"
              value={value.webhookUrl}
              onChange={(e) => onChange({ ...value, webhookUrl: e.target.value })}
            />
          </div>
          <div>
            <label className="field-label">Tab Cleanup on Complete</label>
            <select
              className="select"
              value={
                value.closeTabOnComplete === undefined
                  ? ""
                  : value.closeTabOnComplete
                    ? "true"
                    : "false"
              }
              onChange={(e) => {
                const raw = e.target.value;
                onChange({
                  ...value,
                  closeTabOnComplete: raw === "" ? undefined : raw === "true",
                });
              }}
            >
              <option value="">Auto (close task-opened tabs)</option>
              <option value="true">Always close used tab</option>
              <option value="false">Keep all tabs open</option>
            </select>
          </div>
        </div>
        <div style={{ marginTop: 12 }}>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={value.strictVerification}
              onChange={(e) => onChange({ ...value, strictVerification: e.target.checked })}
            />
            Strict Verification (fail on LLM error)
          </label>
        </div>
      </div>
    </details>
  );
}

export interface TaskSubmitFormProps {
  chromes: ChromeDto[];
  profiles?: ProfileDto[];
  models: ModelDto[];
  engines: EngineDto[];
  defaultChromeId?: string;
  onSubmitted: (taskId: string) => Promise<void> | void;
}

export function TaskSubmitForm({
  chromes,
  profiles = [],
  models,
  engines,
  defaultChromeId,
  onSubmitted,
}: TaskSubmitFormProps) {
  const [chromeId, setChromeId] = useState(defaultChromeId ?? chromes[0]?.id ?? "");
  const [tabId, setTabId] = useState("");
  const [mode, setMode] = useState<EngineMode>("natural");
  const [instruction, setInstruction] = useState("");
  const [actionsJson, setActionsJson] = useState(DEFAULT_ACTIONS_JSON);
  const [modelId, setModelId] = useState("");
  const [engineId, setEngineId] = useState("");
  const [priority, setPriority] = useState(5);
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [advanced, setAdvanced] = useState<TaskAdvancedState>(DEFAULT_TASK_ADVANCED);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const selectedChromeId = chromeId || defaultChromeId || chromes[0]?.id || "";
  const autoModelLabel = resolveAutoModelSummary(selectedChromeId, chromes, profiles, models);
  const matchingEngines = engines.filter((e) => e.modes.includes(mode));

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const payload = buildCreateTaskPayload({
        chromeId: chromeId || chromes[0]?.id || "",
        tabId,
        mode,
        instruction,
        actionsJson,
        modelId,
        engineId,
        priority,
        idempotencyKey,
        ...advanced,
      });
      const accepted = await apiClient.createTask(payload);
      setInstruction("");
      setIdempotencyKey("");
      await onSubmitted(accepted.taskId);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to submit task",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="card animate-enter" onSubmit={handleSubmit}>
      <div className="card-header">
        <h3 className="card-title">
          <TaskIcon width={18} height={18} style={{ color: "var(--accent-bright)" }} />
          Dispatch Async Task
        </h3>
        <span className="badge accent">202 Accepted · Non-blocking Queue</span>
      </div>

      <PromptTemplateBar
        mode={mode}
        currentInstruction={instruction}
        currentActionsJson={actionsJson}
        onApply={(tpl) => {
          setMode(tpl.mode);
          setEngineId("");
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
          <label htmlFor="task-chrome" className="field-label">
            Target Chrome
          </label>
          <select
            id="task-chrome"
            className="select"
            value={chromeId || chromes[0]?.id || ""}
            onChange={(e) => setChromeId(e.target.value)}
            required
          >
            {chromes.length === 0 ? (
              <option value="">No Chromes available</option>
            ) : (
              chromes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.status} / {c.controlMode})
                </option>
              ))
            )}
          </select>
        </div>

        <div>
          <label htmlFor="task-mode" className="field-label">
            Execution Mode
          </label>
          <select
            id="task-mode"
            className="select"
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as EngineMode);
              setEngineId("");
            }}
          >
            <option value="natural">Natural Language (AI Agent)</option>
            <option value="actions">Structured JSON Actions</option>
          </select>
        </div>

        <div>
          <label htmlFor="task-engine" className="field-label">
            Engine (optional)
          </label>
          <select
            id="task-engine"
            className="select"
            value={engineId}
            onChange={(e) => setEngineId(e.target.value)}
          >
            <option value="">Use Default Engine for Mode</option>
            {matchingEngines.map((eng) => (
              <option key={eng.id} value={eng.id}>
                {eng.name} ({eng.status})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="task-model" className="field-label">
            AI API Key / Model (optional)
          </label>
          <select
            id="task-model"
            className="select"
            value={modelId}
            onChange={(e) => setModelId(e.target.value)}
          >
            <option value="">{autoModelLabel}</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {formatModelOptionLabel(m)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="task-tab" className="field-label">
            Tab ID (optional)
          </label>
          <input
            id="task-tab"
            className="input"
            placeholder="Target CDP tabId"
            value={tabId}
            onChange={(e) => setTabId(e.target.value)}
          />
        </div>

        <div>
          <label htmlFor="task-priority" className="field-label">
            Priority (0-100)
          </label>
          <input
            id="task-priority"
            type="number"
            min={0}
            max={100}
            className="input"
            value={priority}
            onChange={(e) => setPriority(Number(e.target.value))}
          />
        </div>

        <div>
          <label htmlFor="task-idempotency" className="field-label">
            Idempotency Key (optional)
          </label>
          <input
            id="task-idempotency"
            className="input"
            placeholder="e.g. order-sync-20261211"
            value={idempotencyKey}
            onChange={(e) => setIdempotencyKey(e.target.value)}
          />
        </div>
      </div>

      <div style={{ marginTop: 14 }}>
        {mode === "natural" ? (
          <div>
            <label htmlFor="task-instruction" className="field-label">
              Natural Language Instruction
            </label>
            <textarea
              id="task-instruction"
              className="textarea"
              rows={3}
              placeholder="Open the orders dashboard and extract the latest 10 order IDs and totals..."
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              required
            />
          </div>
        ) : (
          <div>
            <label htmlFor="task-actions" className="field-label">
              Action DSL v1 JSON Array
            </label>
            <textarea
              id="task-actions"
              className="textarea mono"
              rows={7}
              value={actionsJson}
              onChange={(e) => setActionsJson(e.target.value)}
              required
            />
          </div>
        )}
      </div>

      {error && (
        <p style={{ color: "var(--err-text)", fontSize: 13, marginTop: 10 }}>{error}</p>
      )}

      <TaskAdvancedFields value={advanced} onChange={setAdvanced} />

      <div className="row" style={{ marginTop: 16 }}>
        <button type="submit" className="btn" disabled={submitting || chromes.length === 0}>
          {submitting ? "Dispatching..." : "Enqueue Task"}
        </button>
      </div>
    </form>
  );
}
