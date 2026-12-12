"use client";

import type { ChromeDto, ModelDto, ProfileDto } from "@ai-browser/contracts";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ChromeForm } from "@/components/ChromeForm";
import { ApiClientError, apiClient } from "@/lib/api-client";

export default function ChromesPage() {
  const [chromes, setChromes] = useState<ChromeDto[]>([]);
  const [profiles, setProfiles] = useState<ProfileDto[]>([]);
  const [models, setModels] = useState<ModelDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [c, p, m] = await Promise.all([
        apiClient.listChromes(),
        apiClient.listProfiles(),
        apiClient.listModels(),
      ]);
      setChromes(c);
      setProfiles(p);
      setModels(m);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load Chromes");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function runAction(id: string, fn: () => Promise<unknown>) {
    setBusyId(id);
    setError(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Operation failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Chrome Instances</h1>
      <p className="muted">
        Deleting a Chrome instance stops and removes only its container while preserving the attached Profile directory under <code>./data/browsers/</code> by default.
      </p>

      <ChromeForm profiles={profiles} onCreated={load} />

      {error && <div className="card" style={{ borderColor: "var(--err)" }}>{error}</div>}

      <div className="card">
        <table className="table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Name</th>
              <th>Profile &amp; AI Key</th>
              <th>Container Status</th>
              <th>Control Mode</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {chromes.length === 0 ? (
              <tr>
                <td colSpan={6} className="muted">No Chrome instances created yet.</td>
              </tr>
            ) : (
              chromes.map((c) => {
                const prof = profiles.find((p) => p.id === c.profileId);
                const boundModel = prof?.defaultModelId
                  ? models.find((m) => m.id === prof.defaultModelId)
                  : models.find((m) => m.isDefault);
                return (
                <tr key={c.id}>
                  <td>
                    <Link href={`/chromes/${c.id}`} style={{ color: "var(--accent)" }}>
                      <code>{c.id}</code>
                    </Link>
                  </td>
                  <td>{c.name}</td>
                  <td>
                    <div><code>{c.profileId}</code></div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {boundModel
                        ? `${prof?.defaultModelId ? "Profile Key" : "Default Key"}: ${boundModel.name}`
                        : "No AI Key"}
                    </div>
                  </td>
                  <td>
                    <span className={`badge ${c.status === "running" ? "ok" : "warn"}`}>
                      {c.status}
                    </span>
                  </td>
                  <td>
                    <span className={`badge ${c.controlMode === "idle" ? "ok" : "warn"}`}>
                      {c.controlMode}
                    </span>
                  </td>
                  <td>
                    <div className="row">
                      <Link href={`/chromes/${c.id}`} className="btn secondary">
                        AI Control &amp; Desktop
                      </Link>
                      {c.status !== "running" ? (
                        <button
                          type="button"
                          className="btn"
                          disabled={busyId === c.id}
                          onClick={() => runAction(c.id, () => apiClient.startChrome(c.id))}
                        >
                          Start
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="btn secondary"
                            disabled={busyId === c.id}
                            onClick={() => runAction(c.id, () => apiClient.stopChrome(c.id))}
                          >
                            Stop
                          </button>
                          <button
                            type="button"
                            className="btn secondary"
                            disabled={busyId === c.id}
                            onClick={() => runAction(c.id, () => apiClient.restartChrome(c.id))}
                          >
                            Restart
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="btn danger"
                        disabled={busyId === c.id}
                        title="Removes container and keeps Profile directory intact"
                        onClick={() => runAction(c.id, () => apiClient.deleteChrome(c.id, false))}
                      >
                        Delete (Keep Profile)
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
