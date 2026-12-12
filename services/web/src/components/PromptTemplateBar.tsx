"use client";

import {
  extractTemplateVariables,
  renderActionTemplates,
  renderPromptTemplate,
  type ActionDSL,
  type EngineMode,
  type PromptTemplateDto,
  type VerificationMode,
} from "@ai-browser/contracts";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { SparkIcon } from "@/components/Icons";
import { ApiClientError, apiClient } from "@/lib/api-client";

export interface PromptTemplateBarProps {
  mode: EngineMode;
  currentInstruction: string;
  currentActionsJson: string;
  onApply: (result: {
    mode: EngineMode;
    instruction?: string;
    actionsJson?: string;
    sensitiveActions?: string[];
    verificationMode?: VerificationMode | null;
  }) => void;
}

export function PromptTemplateBar({
  mode,
  currentInstruction,
  currentActionsJson,
  onApply,
}: PromptTemplateBarProps) {
  const [templates, setTemplates] = useState<PromptTemplateDto[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [varValues, setVarValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [newName, setNewName] = useState("");
  const [showSave, setShowSave] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadTemplates = useCallback(async () => {
    try {
      const list = await apiClient.listTemplates();
      setTemplates(list);
    } catch {
      // Non-fatal if templates fail to load
    }
  }, []);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  const selected = templates.find((t) => t.id === selectedId);
  const activeVars = selected
    ? extractTemplateVariables([selected.instruction, selected.actionsJson])
    : [];

  function handleSelect(id: string) {
    setSelectedId(id);
    setFeedback(null);
    const tpl = templates.find((t) => t.id === id);
    if (tpl) {
      setVarValues({ ...tpl.defaultVariables });
    } else {
      setVarValues({});
    }
  }

  async function handleApply() {
    if (!selected) return;
    setFeedback(null);
    try {
      const rendered = await apiClient.renderTemplate(selected.id, { variables: varValues });
      onApply({
        mode: rendered.mode,
        instruction: rendered.instruction ?? undefined,
        actionsJson: rendered.actions ? JSON.stringify(rendered.actions, null, 2) : undefined,
        sensitiveActions: rendered.sensitiveActions,
        verificationMode: rendered.verificationMode,
      });
      setFeedback(`Applied "${selected.name}"`);
    } catch {
      // Fallback to structured local substitution if actions template has unresolved placeholders
      let fallbackActionsJson: string | undefined;
      if (selected.actionsJson) {
        try {
          const parsed = JSON.parse(selected.actionsJson) as ActionDSL[];
          if (Array.isArray(parsed)) {
            fallbackActionsJson = JSON.stringify(
              renderActionTemplates(parsed, varValues, selected.defaultVariables),
              null,
              2,
            );
          }
        } catch {
          fallbackActionsJson = renderPromptTemplate(
            selected.actionsJson,
            varValues,
            selected.defaultVariables,
          );
        }
      }
      onApply({
        mode: selected.mode,
        instruction: selected.instruction
          ? renderPromptTemplate(selected.instruction, varValues, selected.defaultVariables)
          : undefined,
        actionsJson: fallbackActionsJson,
        sensitiveActions: selected.sensitiveActions,
        verificationMode: selected.verificationMode,
      });
      setFeedback(`Applied "${selected.name}"`);
    }
  }

  async function handleSaveCurrent() {
    if (!newName.trim()) return;
    setSaving(true);
    setFeedback(null);
    try {
      const created = await apiClient.createTemplate({
        name: newName.trim(),
        category: "custom",
        mode,
        ...(mode === "natural"
          ? { instruction: currentInstruction.trim() }
          : { actionsJson: currentActionsJson }),
      });
      setNewName("");
      setShowSave(false);
      await loadTemplates();
      setSelectedId(created.id);
      setVarValues({ ...created.defaultVariables });
      setFeedback(`Saved template "${created.name}"`);
    } catch (err) {
      setFeedback(err instanceof ApiClientError ? err.message : "Failed to save template");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="subpanel">
      <div className="row-between" style={{ marginBottom: 8 }}>
        <span className="row" style={{ gap: 6, fontSize: 12, fontWeight: 600, color: "var(--text-secondary)" }}>
          <SparkIcon width={14} height={14} style={{ color: "var(--accent-bright)" }} />
          Prompt Quick Templates
        </span>
        <div className="row" style={{ gap: 8 }}>
          <button
            type="button"
            className="btn secondary sm"
            onClick={() => setShowSave((v) => !v)}
          >
            {showSave ? "Close Save" : "+ Save Current"}
          </button>
          <Link href="/templates" className="link-accent" style={{ fontSize: 12, fontWeight: 500 }}>
            Manage All
          </Link>
        </div>
      </div>

      <div className="row">
        <select
          aria-label="Prompt quick template"
          className="select"
          style={{ flex: 1, minWidth: 200 }}
          value={selectedId}
          onChange={(e) => handleSelect(e.target.value)}
        >
          <option value="">Select a quick template...</option>
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              [{t.mode}] {t.name} ({t.category})
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn secondary"
          disabled={!selected}
          onClick={() => void handleApply()}
        >
          Apply
        </button>
      </div>

      {selected && activeVars.length > 0 && (
        <div className="grid" style={{ marginTop: 10, gap: 10 }}>
          {activeVars.map((varName) => (
            <div key={varName}>
              <label className="field-label" style={{ fontFamily: "var(--font-mono)", fontSize: 11 }}>
                {`{{${varName}}}`}
              </label>
              <input
                className="input"
                value={varValues[varName] ?? ""}
                placeholder={selected.defaultVariables[varName] ?? varName}
                onChange={(e) =>
                  setVarValues((prev) => ({ ...prev, [varName]: e.target.value }))
                }
              />
            </div>
          ))}
        </div>
      )}

      {showSave && (
        <div className="row" style={{ marginTop: 10 }}>
          <input
            className="input"
            style={{ flex: 1 }}
            placeholder="New template name (supports {{var}} placeholders)"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <button
            type="button"
            className="btn"
            disabled={
              saving ||
              !newName.trim() ||
              (mode === "natural" ? !currentInstruction.trim() : !currentActionsJson.trim())
            }
            onClick={() => void handleSaveCurrent()}
          >
            {saving ? "Saving..." : "Save Template"}
          </button>
        </div>
      )}

      {feedback && (
        <div style={{ marginTop: 8, fontSize: 12, color: "var(--ok-text)" }}>
          {feedback}
        </div>
      )}
    </div>
  );
}
