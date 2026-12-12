"use client";

import type { ChromeDto, ModelDto, ProfileDto } from "@ai-browser/contracts";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ChromeForm } from "@/components/ChromeForm";
import { ChromeIcon, RefreshIcon } from "@/components/Icons";
import { ApiClientError, apiClient } from "@/lib/api-client";
import { describeControlMode } from "@/lib/ui-helpers";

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
      <header className="page-header animate-enter">
        <div>
          <div className="page-eyebrow">
            <ChromeIcon width={14} height={14} />
            Browser Fleet
          </div>
          <h1 className="page-title">Chrome Instances</h1>
          <p className="page-subtitle">
            Deleting a Chrome instance stops and removes only its container while preserving the attached Profile directory under <code>./data/browsers/</code> by default.
          </p>
        </div>
        <button type="button" className="btn secondary" onClick={() => void load()}>
          <RefreshIcon width={14} height={14} />
          Refresh Fleet
        </button>
      </header>

      <ChromeForm profiles={profiles} onCreated={load} />

      {error && <div className="card card-alert-err">{error}</div>}

      <div className="card animate-enter delay-1">
        <div className="card-header">
          <h3 className="card-title">Active &amp; Provisioned Containers ({chromes.length})</h3>
          <span className="muted mono" style={{ fontSize: 12 }}>
            {chromes.filter((c) => c.status === "running").length} running
          </span>
        </div>

        <div className="table-wrap">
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
                  const modeDesc = describeControlMode(c.controlMode);
                  return (
                    <tr key={c.id}>
                      <td>
                        <Link href={`/chromes/${c.id}`} className="link-accent">
                          <code>{c.id}</code>
                        </Link>
                      </td>
                      <td>
                        <strong>{c.name}</strong>
                      </td>
                      <td>
                        <div><code>{c.profileId}</code></div>
                        <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                          {boundModel
                            ? `${prof?.defaultModelId ? "Profile Key" : "Default Key"}: ${boundModel.name}`
                            : "No AI Key"}
                        </div>
                      </td>
                      <td>
                        <span className={`badge ${c.status === "running" ? "ok" : "warn"}`}>
                          <span className={`status-dot ${c.status === "running" ? "pulse" : ""}`} />
                          {c.status}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${modeDesc.badgeClass}`}>
                          {c.controlMode}
                        </span>
                      </td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <Link href={`/chromes/${c.id}`} className="btn secondary sm">
                            AI Control &amp; Desktop
                          </Link>
                          {c.status !== "running" ? (
                            <button
                              type="button"
                              className="btn sm"
                              disabled={busyId === c.id}
                              onClick={() => runAction(c.id, () => apiClient.startChrome(c.id))}
                            >
                              Start
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="btn secondary sm"
                                disabled={busyId === c.id}
                                onClick={() => runAction(c.id, () => apiClient.stopChrome(c.id))}
                              >
                                Stop
                              </button>
                              <button
                                type="button"
                                className="btn secondary sm"
                                disabled={busyId === c.id}
                                onClick={() => runAction(c.id, () => apiClient.restartChrome(c.id))}
                              >
                                Restart
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            className="btn danger sm"
                            disabled={busyId === c.id}
                            title="Removes container and keeps Profile directory intact"
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Delete Chrome container "${c.name}" (${c.id})? Its Profile directory will be preserved.`,
                                )
                              ) {
                                void runAction(c.id, () => apiClient.deleteChrome(c.id, false));
                              }
                            }}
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
    </div>
  );
}
