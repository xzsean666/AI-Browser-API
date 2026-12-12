"use client";

import type { EngineDto, EngineMode } from "@ai-browser/contracts";
import { useCallback, useEffect, useState } from "react";
import { EngineIcon, RefreshIcon } from "@/components/Icons";
import { ApiClientError, apiClient } from "@/lib/api-client";

export default function EnginesPage() {
  const [engines, setEngines] = useState<EngineDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setEngines(await apiClient.listEngines());
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load engines");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSetDefault(engineId: string, mode: EngineMode) {
    setError(null);
    try {
      await apiClient.setDefaultEngine(engineId, mode);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to switch default engine");
    }
  }

  return (
    <div>
      <header className="page-header animate-enter">
        <div>
          <div className="page-eyebrow">
            <EngineIcon width={14} height={14} />
            CDP Execution Workers
          </div>
          <h1 className="page-title">Automation Engines</h1>
          <p className="page-subtitle">
            Stateless HTTP engine workers attached to Chrome via CDP. Switch default engines per mode without restarting API.
          </p>
        </div>
        <button type="button" className="btn secondary" onClick={() => void load()}>
          <RefreshIcon width={14} height={14} />
          Refresh
        </button>
      </header>

      {error && <div className="card card-alert-err">{error}</div>}

      <div className="card animate-enter delay-1">
        <div className="card-header">
          <h3 className="card-title">Registered Workers ({engines.length})</h3>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Name</th>
                <th>Endpoint</th>
                <th>Modes</th>
                <th>Health</th>
                <th>Default For</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {engines.map((eng) => (
                <tr key={eng.id}>
                  <td><code>{eng.id}</code></td>
                  <td><strong>{eng.name}</strong></td>
                  <td><code>{eng.url}</code></td>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      {eng.modes.map((m) => (
                        <span key={m} className="badge">{m}</span>
                      ))}
                    </div>
                  </td>
                  <td>
                    <span
                      className={`badge ${
                        eng.status === "healthy" ? "ok" : eng.status === "unhealthy" ? "err" : "warn"
                      }`}
                    >
                      <span className={`status-dot ${eng.status === "healthy" ? "pulse" : ""}`} />
                      {eng.status}
                    </span>
                  </td>
                  <td>
                    {eng.isDefaultForModes.length > 0 ? (
                      <div className="row" style={{ gap: 6 }}>
                        {eng.isDefaultForModes.map((m) => (
                          <span key={m} className="badge accent">{m}</span>
                        ))}
                      </div>
                    ) : (
                      <span className="muted">-</span>
                    )}
                  </td>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      {eng.modes.map((mode) =>
                        eng.isDefaultForModes.includes(mode) ? null : (
                          <button
                            key={mode}
                            type="button"
                            className="btn secondary sm"
                            onClick={() => void handleSetDefault(eng.id, mode)}
                          >
                            Default for {mode}
                          </button>
                        ),
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
