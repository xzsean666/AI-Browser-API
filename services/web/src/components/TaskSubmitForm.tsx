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
import { PromptTemplateBar } from "@/components/PromptTemplateBar";
import { ApiClientError, apiClient } from "@/lib/api-client";
import { buildCreateTaskPayload, resolveAutoModelSummary } from "@/lib/ui-helpers";

export { buildCreateTaskPayload };

export interface TaskAdvancedState {
  modelName: string;
  timeoutMs: number;
  maxSteps: number;
  verificationMode: VerificationMode | "";
  strictVerification: boolean;
  sensitiveActionsText: string;
  webhookUrl: string;
}

export const DEFAULT_TASK_ADVANCED: TaskAdvancedState = {
  modelName: "",
  timeoutMs: 120_000,
  maxSteps: 40,
  verificationMode: "",
  strictVerification: false,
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
    <details style={{ marginTop: 10 }}>
      <summary className="muted" style={{ cursor: "pointer", userSelect: "none" }}>
        Advanced Execution &amp; Verification Options
      </summary>
      <div className="grid" style={{ marginTop: 10 }}>
        <div>
          <label className="muted">Model ID Override (optional)</label>
          <input
            className="input"
            placeholder="e.g. nvidia/nemotron-3.5-lightning-30b-a3b"
            value={value.modelName}
            onChange={(e) => onChange({ ...value, modelName: e.target.value })}
          />
        </div>
        <div>
          <label className="muted">Timeout (ms)</label>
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
          <label className="muted">Max Steps</label>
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
          <label className="muted">Verification Mode</label>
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
          <label className="muted">Sensitive Keywords (comma-separated)</label>
          <input
            className="input"
            placeholder="pay, submit, delete"
            value={value.sensitiveActionsText}
            onChange={(e) => onChange({ ...value, sensitiveActionsText: e.target.value })}
          />
        </div>
        <div>
          <label className="muted">Webhook Callback URL (optional)</label>
          <input
            className="input"
            placeholder="https://hooks.example.com/ai-browser"
            value={value.webhookUrl}
            onChange={(e) => onChange({ ...value, webhookUrl: e.target.value })}
          />
        </div>
        <div className="row" style={{ paddingTop: 18 }}>
          <label className="row" style={{ fontSize: 13 }}>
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

const DEFAULT_ACTIONS_TEMPLATE = JSON.stringify(
  [
    { type: "goto", url: "https://example.com", waitUntil: "load" },
    { type: "snapshot", includeText: true },
    { type: "screenshot", fullPage: false },
  ],
  null,
  2,
);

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
  const [actionsJson, setActionsJson] = useState(DEFAULT_ACTIONS_TEMPLATE);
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
    <form className="card" onSubmit={handleSubmit}>
      <h3 style={{ marginTop: 0 }}>Submit Async Task (202 Accepted)</h3>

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
          <label htmlFor="task-chrome" className="muted">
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
          <label htmlFor="task-mode" className="muted">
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
          <label htmlFor="task-engine" className="muted">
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
          <label htmlFor="task-model" className="muted">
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
                {m.name} ({m.provider}/{m.modelName})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="task-tab" className="muted">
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
          <label htmlFor="task-priority" className="muted">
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
          <label htmlFor="task-idempotency" className="muted">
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

      <div style={{ marginTop: 12 }}>
        {mode === "natural" ? (
          <div>
            <label htmlFor="task-instruction" className="muted">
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
            <label htmlFor="task-actions" className="muted">
              Action DSL v1 JSON Array
            </label>
            <textarea
              id="task-actions"
              className="textarea"
              rows={7}
              style={{ fontFamily: "monospace" }}
              value={actionsJson}
              onChange={(e) => setActionsJson(e.target.value)}
              required
            />
          </div>
        )}
      </div>

      {error && <p style={{ color: "var(--err)", fontSize: 13 }}>{error}</p>}

      <TaskAdvancedFields value={advanced} onChange={setAdvanced} />

      <div style={{ marginTop: 12 }}>
        <button type="submit" className="btn" disabled={submitting || chromes.length === 0}>
          {submitting ? "Submitting..." : "Enqueue Task"}
        </button>
      </div>
    </form>
  );
}
