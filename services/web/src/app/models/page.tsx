"use client";

import type { ModelDto, ModelProvider, ProfileDto } from "@ai-browser/contracts";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { KeyModelIcon, RefreshIcon } from "@/components/Icons";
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
    const trimmed = baseUrl.trim();
    setProvider(nextProvider);
    if (!trimmed || trimmed === prevPreset.defaultBaseUrl) {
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
    setApiKey("");
    setNotes(m.notes ?? "");
    setIsDefault(m.isDefault);
    setError(null);
    setMessage(null);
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
      if (res.ok) {
        setMessage(`Connectivity Test PASSED (${res.latencyMs}ms): ${res.message}`);
      } else {
        setError(`Connectivity Test FAILED (${res.latencyMs}ms): ${res.message}`);
      }
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Connectivity test failed");
    } finally {
      setTestingId(null);
    }
  }

  const activePreset = getProviderPreset(provider);
  const uniqueKeyGroups = Array.from(
    models.reduce((acc, m) => {
      const fp = m.keyFingerprint ?? `id:${m.id}`;
      const existing = acc.get(fp);
      if (existing) {
        existing.aliases.push(m.name);
      } else {
        acc.set(fp, { representative: m, aliases: [m.name] });
      }
      return acc;
    }, new Map<string, { representative: ModelDto; aliases: string[] }>()),
  ).map(([, v]) => v);

  return (
    <div>
      <header className="page-header animate-enter">
        <div>
          <div className="page-eyebrow">
            <KeyModelIcon width={14} height={14} />
            AI List &amp; Encrypted Key Vault
          </div>
          <h1 className="page-title">AI List &amp; API Keys</h1>
          <p className="page-subtitle">
            Each AI entry binds a stored API Key + Model ID (e.g. <code>AI1 = Key1 + Model1</code>, <code>AI2 = Key1 + Model2</code>, <code>AI3 = Key2 + Model1</code>). Reuse stored keys across entries, bind to Profiles, or select per task &amp; schedule.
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
            {editingId
              ? `Edit AI Key / Model Group (${editingId})`
              : sourceModelId
                ? "Add Model Group (Reusing Stored API Key)"
                : "Add AI API Key & Model Group"}
          </h3>
          <span className="badge ok">AES-256-GCM Encrypted</span>
        </div>

        <div className="grid">
          {!editingId && uniqueKeyGroups.length > 0 && (
            <div>
              <label htmlFor="m-source" className="field-label">Reuse Stored API Key (optional)</label>
              <select
                id="m-source"
                className="select"
                value={sourceModelId}
                onChange={(e) => handleSourceModelChange(e.target.value)}
              >
                <option value="">Enter a new API Key</option>
                {uniqueKeyGroups.map(({ representative: m, aliases }) => (
                  <option key={m.id} value={m.id}>
                    {m.keyFingerprint ? `Key #${m.keyFingerprint.slice(0, 8)}` : m.name} ({m.apiKeyMasked} · {m.provider}) — {aliases.join(", ")}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label htmlFor="m-name" className="field-label">Key / Model Alias</label>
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
            <label htmlFor="m-provider" className="field-label">Provider (Official / Custom)</label>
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
            <label htmlFor="m-model" className="field-label">Model ID</label>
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
            <label htmlFor="m-url" className="field-label">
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
            <label htmlFor="m-key" className="field-label">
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
            <label htmlFor="m-notes" className="field-label">Notes (optional)</label>
            <input
              id="m-notes"
              className="input"
              placeholder="Team / quota / purpose..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>

        <div className="row-between" style={{ marginTop: 16 }}>
          <div>
            {!editingId && (
              <label className="checkbox-row">
                <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
                Set as global default key
              </label>
            )}
          </div>
          <div className="row">
            {editingId && (
              <button type="button" className="btn secondary" onClick={resetForm}>Cancel</button>
            )}
            <button type="submit" className="btn">{editingId ? "Save Changes" : "Add AI Key"}</button>
          </div>
        </div>
      </form>

      {message && <div className="card card-alert-ok">{message}</div>}
      {error && <div className="card card-alert-err">{error}</div>}

      <div className="card animate-enter delay-2">
        <div className="card-header">
          <h3 className="card-title">Configured AI List ({models.length})</h3>
          <span className="muted mono" style={{ fontSize: 12 }}>
            {uniqueKeyGroups.length} unique API key(s)
          </span>
        </div>
        <div className="table-wrap">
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
                        <div className="muted" style={{ marginTop: 2 }}><code>{m.id}</code></div>
                        {m.notes && <div className="muted" style={{ marginTop: 2 }}>{m.notes}</div>}
                      </td>
                      <td>
                        <span className={`badge ${endpointType === "official" ? "ok" : "warn"}`}>
                          {endpointType === "official" ? "Official" : "Custom"}
                        </span>
                      </td>
                      <td>
                        <div>{m.provider} / <code>{m.modelName}</code></div>
                        <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                          {m.baseUrl ?? getProviderPreset(m.provider).defaultBaseUrl}
                        </div>
                      </td>
                      <td>
                        <div><code>{m.apiKeyMasked}</code></div>
                        {m.keyFingerprint && (
                          <div className="muted mono" style={{ fontSize: 11, marginTop: 3 }}>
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
                          <div>
                            <span className={`badge ${m.lastTestStatus === "ok" ? "ok" : "err"}`}>
                              {m.lastTestStatus}
                            </span>
                            {m.lastTestStatus === "error" && m.lastTestError && (
                              <div className="muted" style={{ fontSize: 11.5, color: "var(--err-text)", marginTop: 4, maxWidth: 220 }}>
                                {m.lastTestError.slice(0, 100)}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="muted">Untested</span>
                        )}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <button
                            type="button"
                            className="btn secondary sm"
                            disabled={testingId === m.id}
                            onClick={() => void handleTest(m.id)}
                          >
                            {testingId === m.id ? "Testing..." : "Test"}
                          </button>
                          {!m.isDefault && (
                            <button
                              type="button"
                              className="btn secondary sm"
                              onClick={() =>
                                void apiClient
                                  .setDefaultModel(m.id)
                                  .then(() => {
                                    setMessage(`Set "${m.name}" as global default AI key.`);
                                    return load();
                                  })
                                  .catch((err) =>
                                    setError(
                                      err instanceof ApiClientError
                                        ? err.message
                                        : "Failed to set default AI key",
                                    ),
                                  )
                              }
                            >
                              Set Default
                            </button>
                          )}
                          <button type="button" className="btn secondary sm" onClick={() => startEdit(m)}>
                            Edit
                          </button>
                          <button type="button" className="btn secondary sm" onClick={() => startCloneWithSameKey(m)}>
                            Add Model (Same Key)
                          </button>
                          <button
                            type="button"
                            className="btn danger sm"
                            onClick={() => {
                              if (window.confirm(`Delete AI Key / Model group "${m.name}" (${m.id})?`)) {
                                void apiClient
                                  .deleteModel(m.id)
                                  .then(() => {
                                    setMessage(`Deleted "${m.name}".`);
                                    return load();
                                  })
                                  .catch((err) =>
                                    setError(
                                      err instanceof ApiClientError
                                        ? err.message
                                        : "Failed to delete AI key",
                                    ),
                                  );
                              }
                            }}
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
