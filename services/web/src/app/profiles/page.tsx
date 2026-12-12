"use client";

import type { ModelDto, ProfileDto } from "@ai-browser/contracts";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { ProfileIcon, RefreshIcon } from "@/components/Icons";
import { ApiClientError, apiClient } from "@/lib/api-client";
import { formatModelOptionLabel } from "@/lib/ui-helpers";

export default function ProfilesPage() {
  const [profiles, setProfiles] = useState<ProfileDto[]>([]);
  const [models, setModels] = useState<ModelDto[]>([]);
  const [name, setName] = useState("");
  const [defaultModelId, setDefaultModelId] = useState("");
  const [notes, setNotes] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [profList, modelList] = await Promise.all([
        apiClient.listProfiles(),
        apiClient.listModels(),
      ]);
      setProfiles(profList);
      setModels(modelList);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load profiles");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.createProfile({
        name: name.trim(),
        ...(defaultModelId ? { defaultModelId } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      setName("");
      setDefaultModelId("");
      setNotes("");
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to create profile");
    }
  }

  async function handleChangeModelBinding(profileId: string, nextModelId: string) {
    setError(null);
    setSavingId(profileId);
    try {
      await apiClient.updateProfile(profileId, {
        defaultModelId: nextModelId || null,
      });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to update profile AI key binding");
    } finally {
      setSavingId(null);
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm(`Delete persistent Profile "${id}" and all its stored cookies/data?`)) {
      return;
    }
    setError(null);
    try {
      await apiClient.deleteProfile(id);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to delete profile");
    }
  }

  return (
    <div>
      <header className="page-header animate-enter">
        <div>
          <div className="page-eyebrow">
            <ProfileIcon width={14} height={14} />
            Identity &amp; Storage
          </div>
          <h1 className="page-title">Persistent Profiles &amp; AI Key Binding</h1>
          <p className="page-subtitle">
            Each Profile owns an isolated persistent directory under{" "}
            <code>./data/browsers/&lt;browserType&gt;/profiles/&lt;id&gt;</code> retaining cookies, LocalStorage, and site logins across browser rebuilds. Assign a dedicated AI Key per Profile (managed in{" "}
            <Link href="/models" className="link-accent">AI Keys / Models</Link>).
          </p>
        </div>
        <button type="button" className="btn secondary" onClick={() => void load()}>
          <RefreshIcon width={14} height={14} />
          Refresh
        </button>
      </header>

      <form className="card animate-enter delay-1" onSubmit={handleCreate}>
        <div className="card-header">
          <h3 className="card-title">Create Blank Profile</h3>
          <span className="badge">Survives Container Rebuild</span>
        </div>
        <div className="grid">
          <div>
            <label htmlFor="profile-name" className="field-label">
              Profile Name
            </label>
            <input
              id="profile-name"
              className="input"
              placeholder="e.g. Finance Admin Account"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="profile-model" className="field-label">
              Dedicated AI API Key (optional)
            </label>
            <select
              id="profile-model"
              className="select"
              value={defaultModelId}
              onChange={(e) => setDefaultModelId(e.target.value)}
            >
              <option value="">Use Global Default AI Key</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {formatModelOptionLabel(m)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="profile-notes" className="field-label">
              Notes (optional)
            </label>
            <input
              id="profile-notes"
              className="input"
              placeholder="Usage notes..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>
        <div style={{ marginTop: 14 }}>
          <button type="submit" className="btn">
            Create Profile
          </button>
        </div>
      </form>

      {error && <div className="card card-alert-err">{error}</div>}

      <div className="card animate-enter delay-2">
        <div className="card-header">
          <h3 className="card-title">Stored Profiles ({profiles.length})</h3>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Name</th>
                <th>Browser</th>
                <th>Storage Path</th>
                <th>Assigned AI API Key</th>
                <th>Status</th>
                <th>Bound Chrome</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="muted">Loading...</td>
                </tr>
              ) : profiles.length === 0 ? (
                <tr>
                  <td colSpan={8} className="muted">No profiles created yet.</td>
                </tr>
              ) : (
                profiles.map((p) => (
                  <tr key={p.id}>
                    <td><code>{p.id}</code></td>
                    <td><strong>{p.name}</strong></td>
                    <td><code>{p.browserType ?? "chrome"}</code></td>
                    <td><code>{p.storagePath ?? p.volumeName}</code></td>
                    <td>
                      <select
                        aria-label={`AI API Key for ${p.name}`}
                        className="select"
                        style={{ minWidth: 210 }}
                        disabled={savingId === p.id}
                        value={p.defaultModelId ?? ""}
                        onChange={(e) => void handleChangeModelBinding(p.id, e.target.value)}
                      >
                        <option value="">Global Default</option>
                        {models.map((m) => (
                          <option key={m.id} value={m.id}>
                            {formatModelOptionLabel(m)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <span className={`badge ${p.boundChromeId ? "warn" : "ok"}`}>{p.status}</span>
                    </td>
                    <td>
                      {p.boundChromeId ? (
                        <Link href={`/chromes/${p.boundChromeId}`} className="link-accent">
                          <code>{p.boundChromeId}</code>
                        </Link>
                      ) : (
                        <span className="muted">Unbound</span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn danger sm"
                        disabled={Boolean(p.boundChromeId)}
                        onClick={() => handleDelete(p.id)}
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
      </div>
    </div>
  );
}
