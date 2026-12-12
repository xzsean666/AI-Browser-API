"use client";

import {
  extractTemplateVariables,
  type EngineMode,
  type PromptTemplateDto,
  type VerificationMode,
} from "@ai-browser/contracts";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { ApiClientError, apiClient } from "@/lib/api-client";

const DEFAULT_ACTIONS = JSON.stringify(
  [
    { type: "goto", url: "{{url}}", waitUntil: "load" },
    { type: "snapshot", includeText: true },
    { type: "screenshot", fullPage: false },
  ],
  null,
  2,
);

export default function TemplatesPage() {
  const [templates, setTemplates] = useState<PromptTemplateDto[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("general");
  const [description, setDescription] = useState("");
  const [mode, setMode] = useState<EngineMode>("natural");
  const [instruction, setInstruction] = useState("");
  const [actionsJson, setActionsJson] = useState(DEFAULT_ACTIONS);
  const [defaultVarsJson, setDefaultVarsJson] = useState("{}");
  const [sensitiveText, setSensitiveText] = useState("");
  const [verificationMode, setVerificationMode] = useState<string>("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setTemplates(await apiClient.listTemplates());
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load prompt templates");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function resetForm() {
    setEditingId(null);
    setName("");
    setCategory("general");
    setDescription("");
    setMode("natural");
    setInstruction("");
    setActionsJson(DEFAULT_ACTIONS);
    setDefaultVarsJson("{}");
    setSensitiveText("");
    setVerificationMode("");
  }

  function startEdit(tpl: PromptTemplateDto) {
    setEditingId(tpl.id);
    setName(tpl.name);
    setCategory(tpl.category);
    setDescription(tpl.description ?? "");
    setMode(tpl.mode);
    setInstruction(tpl.instruction ?? "");
    setActionsJson(tpl.actionsJson ?? DEFAULT_ACTIONS);
    setDefaultVarsJson(JSON.stringify(tpl.defaultVariables ?? {}, null, 2));
    setSensitiveText((tpl.sensitiveActions ?? []).join(", "));
    setVerificationMode(tpl.verificationMode ?? "");
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const parsedDefaults = defaultVarsJson.trim()
        ? (JSON.parse(defaultVarsJson) as Record<string, string>)
        : {};
      const sensitiveActions = sensitiveText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const parsedVerification = verificationMode
        ? (verificationMode as VerificationMode)
        : null;

      if (editingId) {
        await apiClient.updateTemplate(editingId, {
          name: name.trim(),
          category: category.trim() || "general",
          description: description.trim() || null,
          mode,
          instruction: mode === "natural" ? instruction.trim() : null,
          actionsJson: mode === "actions" ? actionsJson : null,
          defaultVariables: parsedDefaults,
          sensitiveActions,
          verificationMode: parsedVerification,
        });
        setMessage("Template updated.");
      } else {
        await apiClient.createTemplate({
          name: name.trim(),
          category: category.trim() || "general",
          ...(description.trim() ? { description: description.trim() } : {}),
          mode,
          ...(mode === "natural" ? { instruction: instruction.trim() } : { actionsJson }),
          defaultVariables: parsedDefaults,
          sensitiveActions,
          ...(parsedVerification ? { verificationMode: parsedVerification } : {}),
        });
        setMessage("Template created.");
      }
      resetForm();
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to save template",
      );
    }
  }

  const detectedVars = extractTemplateVariables([
    mode === "natural" ? instruction : actionsJson,
  ]);

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Prompt Quick Templates</h1>
      <p className="muted">
        Reusable prompt and Action DSL templates with <code>{"{{variable}}"}</code> placeholders for one-click execution.
      </p>

      <form className="card" onSubmit={handleSubmit}>
        <h3 style={{ marginTop: 0 }}>{editingId ? `Edit Template (${editingId})` : "Create Quick Template"}</h3>

        <div className="grid">
          <div>
            <label className="muted">Template Name</label>
            <input
              className="input"
              placeholder="e.g. Daily Order Export"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="muted">Category</label>
            <input
              className="input"
              placeholder="extraction / auth / workflow / custom"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            />
          </div>
          <div>
            <label className="muted">Mode</label>
            <select
              className="select"
              value={mode}
              onChange={(e) => setMode(e.target.value as EngineMode)}
            >
              <option value="natural">Natural Language</option>
              <option value="actions">Structured Actions JSON</option>
            </select>
          </div>
          <div>
            <label className="muted">Verification Mode (optional)</label>
            <select
              className="select"
              value={verificationMode}
              onChange={(e) => setVerificationMode(e.target.value)}
            >
              <option value="">Default</option>
              <option value="rule">rule</option>
              <option value="llm">llm</option>
              <option value="hybrid">hybrid</option>
            </select>
          </div>
        </div>

        <div className="grid" style={{ marginTop: 12 }}>
          <div>
            <label className="muted">Description (optional)</label>
            <input
              className="input"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div>
            <label className="muted">Sensitive Action Keywords (comma-separated)</label>
            <input
              className="input"
              placeholder="pay, submit, delete"
              value={sensitiveText}
              onChange={(e) => setSensitiveText(e.target.value)}
            />
          </div>
        </div>

        <div style={{ marginTop: 12 }}>
          {mode === "natural" ? (
            <div>
              <label className="muted">Instruction Template</label>
              <textarea
                className="textarea"
                rows={3}
                placeholder="Open {{url}} and extract {{goal}}..."
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                required
              />
            </div>
          ) : (
            <div>
              <label className="muted">Action DSL JSON Template</label>
              <textarea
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

        <div style={{ marginTop: 12 }}>
          <label className="muted">
            Default Variables JSON{" "}
            {detectedVars.length > 0 && (
              <span>(Detected: {detectedVars.map((v) => `{{${v}}}`).join(", ")})</span>
            )}
          </label>
          <textarea
            className="textarea"
            rows={2}
            style={{ fontFamily: "monospace" }}
            value={defaultVarsJson}
            onChange={(e) => setDefaultVarsJson(e.target.value)}
          />
        </div>

        {message && <p style={{ color: "var(--ok)", fontSize: 13 }}>{message}</p>}
        {error && <p style={{ color: "var(--err)", fontSize: 13 }}>{error}</p>}

        <div className="row" style={{ marginTop: 12 }}>
          <button type="submit" className="btn">
            {editingId ? "Update Template" : "Create Template"}
          </button>
          {editingId && (
            <button type="button" className="btn secondary" onClick={resetForm}>
              Cancel
            </button>
          )}
        </div>
      </form>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Saved &amp; Built-in Templates ({templates.length})</h3>
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Mode / Category</th>
              <th>Variables</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {templates.map((t) => (
              <tr key={t.id}>
                <td>
                  <strong>{t.name}</strong>{" "}
                  {t.builtin && <span className="badge">builtin</span>}
                  {t.description && <div className="muted">{t.description}</div>}
                </td>
                <td>
                  <span className="badge">{t.mode}</span>{" "}
                  <span className="muted">{t.category}</span>
                </td>
                <td>
                  {t.variables.length > 0 ? (
                    t.variables.map((v) => (
                      <code key={v} style={{ marginRight: 6 }}>{`{{${v}}}`}</code>
                    ))
                  ) : (
                    <span className="muted">-</span>
                  )}
                </td>
                <td className="row">
                  <button type="button" className="btn secondary" onClick={() => startEdit(t)}>
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn danger"
                    onClick={() =>
                      void apiClient
                        .deleteTemplate(t.id)
                        .then(() => load())
                        .catch((err) =>
                          setError(err instanceof ApiClientError ? err.message : "Delete failed"),
                        )
                    }
                  >
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
