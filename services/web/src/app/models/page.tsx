"use client";

import type { ModelDto, ModelProvider, ProfileDto } from "@ai-browser/contracts";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { ApiClientError, apiClient } from "@/lib/api-client";
import {
  PROVIDER_PRESETS,
  buildUpdateModelPayload,
  classifyModelEndpoint,
  getProviderPreset,
} from "@/lib/ui-helpers";

export default function ModelsPage() {
  const [models, setModels] = useState<ModelDto[]>([]);
  const [profiles, setProfiles] = useState<ProfileDto[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [sourceModelId, setSourceModelId] = useState("");
  const [name, setName] = useState("");
  const [provider, setProvider] = useState<ModelProvider>("openai");
  const [modelName, setModelName] = useState("");
  const [baseUrl, setBaseUrl] = useState(getProviderPreset("openai").defaultBaseUrl);
  const [apiKey, setApiKey] = useState("");
  const [notes, setNotes] = useState("");
  const [isDefault, setIsDefault] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [modelList, profileList] = await Promise.all([
        apiClient.listModels(),
        apiClient.listProfiles(),
      ]);
      setModels(modelList);
      setProfiles(profileList);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load AI API Keys");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function handleProviderChange(nextProvider: ModelProvider) {
    const prevPreset = getProviderPreset(provider);
    const nextPreset = getProviderPreset(nextProvider);
    setProvider(nextProvider);
    // Auto-fill official Base URL when switching presets unless user entered a custom URL
    if (!baseUrl.trim() || baseUrl.trim() === prevPreset.defaultBaseUrl) {
      setBaseUrl(nextPreset.defaultBaseUrl);
    }
  }

  function resetForm() {
    setEditingId(null);
    setSourceModelId("");
    setName("");
    setProvider("openai");
    setModelName("");
    setBaseUrl(getProviderPreset("openai").defaultBaseUrl);
    setApiKey("");
    setNotes("");
    setIsDefault(false);
  }

  function handleSourceModelChange(nextSourceId: string) {
    setSourceModelId(nextSourceId);
    if (!nextSourceId) return;
    const src = models.find((m) => m.id === nextSourceId);
    if (!src) return;
    setProvider(src.provider);
    setBaseUrl(src.baseUrl ?? getProviderPreset(src.provider).defaultBaseUrl);
  }

  function startCloneWithSameKey(m: ModelDto) {
    setEditingId(null);
    setSourceModelId(m.id);
    setName("");
    setProvider(m.provider);
    setModelName("");
    setBaseUrl(m.baseUrl ?? getProviderPreset(m.provider).defaultBaseUrl);
    setApiKey("");
    setNotes(m.notes ?? "");
    setIsDefault(false);
    setError(null);
    setMessage(`Reusing encrypted API key from "${m.name}" (${m.apiKeyMasked}). Enter a new Group Alias and Model ID.`);
  }

  function startEdit(m: ModelDto) {
    setEditingId(m.id);
    setSourceModelId("");
    setName(m.name);
    setProvider(m.provider);
    setModelName(m.modelName);
    setBaseUrl(m.baseUrl ?? getProviderPreset(m.provider).defaultBaseUrl);
    // Never prefill plaintext key
    setApiKey("");
    setNotes(m.notes ?? "");
    setIsDefault(m.isDefault);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      if (editingId) {
        await apiClient.updateModel(
          editingId,
          buildUpdateModelPayload({ name, provider, modelName, baseUrl, apiKey, notes }),
        );
        setMessage("AI API Key updated.");
      } else {
        await apiClient.createModel({
          name: name.trim(),
          provider,
          modelName: modelName.trim(),
          ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          ...(!apiKey.trim() && sourceModelId ? { sourceModelId } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          isDefault,
          timeoutMs: 60_000,
        });
        setMessage("AI Key & Model group saved & encrypted.");
      }
      resetForm();
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to save AI API Key");
    }
  }

  async function handleTest(id: string) {
    setError(null);
    setMessage(null);
    setTestingId(id);
    try {
      const res = await apiClient.testModel(id);
      setMessage(`Connectivity Test ${res.ok ? "PASSED" : "FAILED"} (${res.latencyMs}ms): ${res.message}`);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Connectivity test failed");
    } finally {
      setTestingId(null);
    }
  }

  const activePreset = getProviderPreset(provider);

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Unified AI API Keys &amp; Models</h1>
      <p className="muted">
        Manage official provider keys (OpenAI, DeepSeek, Gemini, Qwen, NVIDIA NIM) and custom OpenAI-compatible endpoints in one place.
        You can create multiple model groups sharing the same encrypted API key, bind any group to a Profile, or override per task.
      </p>

      <form className="card" onSubmit={handleSubmit}>
        <h3 style={{ marginTop: 0 }}>
          {editingId
            ? `Edit AI Key / Model Group (${editingId})`
            : sourceModelId
              ? "Add Model Group (Reusing Stored API Key)"
              : "Add AI API Key & Model Group"}
        </h3>
        <div className="grid">
          {!editingId && models.length > 0 && (
            <div>
              <label htmlFor="m-source" className="muted">Reuse Stored API Key (optional)</label>
              <select
                id="m-source"
                className="select"
                value={sourceModelId}
                onChange={(e) => handleSourceModelChange(e.target.value)}
              >
                <option value="">Enter a new API Key</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.provider} / {m.apiKeyMasked})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label htmlFor="m-name" className="muted">Key / Model Alias</label>
            <input
              id="m-name"
              className="input"
              placeholder="e.g. NVIDIA Llama 3.3 / Work OpenAI"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="m-provider" className="muted">Provider (Official / Custom)</label>
            <select
              id="m-provider"
              className="select"
              value={provider}
              onChange={(e) => handleProviderChange(e.target.value as ModelProvider)}
            >
              <optgroup label="Official Providers">
                {PROVIDER_PRESETS.filter((p) => p.category === "official").map((p) => (
                  <option key={p.provider} value={p.provider}>
                    {p.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Custom / Relay / Self-Hosted">
                {PROVIDER_PRESETS.filter((p) => p.category === "custom").map((p) => (
                  <option key={p.provider} value={p.provider}>
                    {p.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
          <div>
            <label htmlFor="m-model" className="muted">Model ID</label>
            <input
              id="m-model"
              className="input"
              placeholder={`e.g. ${activePreset.exampleModel}`}
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="m-url" className="muted">
              Base URL {provider === "openai_compatible" ? "(required for custom)" : "(official default or custom proxy)"}
            </label>
            <input
              id="m-url"
              className="input"
              placeholder={activePreset.defaultBaseUrl || "https://your-gateway.example.com/v1"}
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              required={provider === "openai_compatible"}
            />
          </div>
          <div>
            <label htmlFor="m-key" className="muted">
              API Key{" "}
              {editingId
                ? "(leave blank to keep existing)"
                : sourceModelId
                  ? "(optional — reusing selected encrypted key)"
                  : "(required)"}
            </label>
            <input
              id="m-key"
              type="password"
              className="input"
              placeholder={
                editingId
                  ? "Leave empty to keep stored key"
                  : sourceModelId
                    ? "Leave empty to reuse selected key"
                    : activePreset.keyPlaceholder
              }
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              required={!editingId && !sourceModelId}
            />
          </div>
          <div>
            <label htmlFor="m-notes" className="muted">Notes (optional)</label>
            <input
              id="m-notes"
              className="input"
              placeholder="Team / quota / purpose..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          {!editingId && (
            <label className="row" style={{ fontSize: 13 }}>
              <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
              Set as global default key
            </label>
          )}
          <button type="submit" className="btn">{editingId ? "Save Changes" : "Add AI Key"}</button>
          {editingId && (
            <button type="button" className="btn secondary" onClick={resetForm}>Cancel</button>
          )}
        </div>
      </form>

      {message && <div className="card" style={{ borderColor: "var(--ok)" }}>{message}</div>}
      {error && <div className="card" style={{ borderColor: "var(--err)" }}>{error}</div>}

      <div className="card">
        <table className="table">
          <thead>
            <tr>
              <th>Alias &amp; ID</th>
              <th>Type</th>
              <th>Provider / Model / Endpoint</th>
              <th>Masked Key</th>
              <th>Bound Profiles</th>
              <th>Default</th>
              <th>Last Test</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {models.length === 0 ? (
              <tr>
                <td colSpan={8} className="muted">No AI API Keys configured yet. Add an official or custom key above.</td>
              </tr>
            ) : (
              models.map((m) => {
                const endpointType = classifyModelEndpoint(m);
                const boundProfiles = profiles.filter((p) => p.defaultModelId === m.id);
                return (
                  <tr key={m.id}>
                    <td>
                      <div><strong>{m.name}</strong></div>
                      <div className="muted"><code>{m.id}</code></div>
                      {m.notes && <div className="muted">{m.notes}</div>}
                    </td>
                    <td>
                      <span className={`badge ${endpointType === "official" ? "ok" : "warn"}`}>
                        {endpointType === "official" ? "Official" : "Custom"}
                      </span>
                    </td>
                    <td>
                      <div>{m.provider} / <code>{m.modelName}</code></div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {m.baseUrl ?? getProviderPreset(m.provider).defaultBaseUrl}
                      </div>
                    </td>
                    <td>
                      <div><code>{m.apiKeyMasked}</code></div>
                      {m.keyFingerprint && (
                        <div className="muted" style={{ fontSize: 11 }}>
                          Key #{m.keyFingerprint.slice(0, 8)}
                        </div>
                      )}
                    </td>
                    <td>
                      {boundProfiles.length === 0 ? (
                        <span className="muted">None</span>
                      ) : (
                        boundProfiles.map((p) => (
                          <div key={p.id}>
                            <code>{p.name}</code>
                          </div>
                        ))
                      )}
                    </td>
                    <td>{m.isDefault ? <span className="badge ok">Global Default</span> : "-"}</td>
                    <td>
                      {m.lastTestStatus ? (
                        <span className={`badge ${m.lastTestStatus === "ok" ? "ok" : "err"}`}>
                          {m.lastTestStatus}
                        </span>
                      ) : (
                        <span className="muted">Untested</span>
                      )}
                    </td>
                    <td>
                      <div className="row">
                        <button
                          type="button"
                          className="btn secondary"
                          disabled={testingId === m.id}
                          onClick={() => void handleTest(m.id)}
                        >
                          {testingId === m.id ? "Testing..." : "Test"}
                        </button>
                        {!m.isDefault && (
                          <button
                            type="button"
                            className="btn secondary"
                            onClick={() => void apiClient.setDefaultModel(m.id).then(load)}
                          >
                            Set Default
                          </button>
                        )}
                        <button type="button" className="btn secondary" onClick={() => startEdit(m)}>
                          Edit
                        </button>
                        <button type="button" className="btn secondary" onClick={() => startCloneWithSameKey(m)}>
                          Add Model (Same Key)
                        </button>
                        <button
                          type="button"
                          className="btn danger"
                          onClick={() => void apiClient.deleteModel(m.id).then(load)}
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
  );
}
