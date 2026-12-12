"use client";

import type { EngineDto, EngineMode } from "@ai-browser/contracts";
import { useCallback, useEffect, useState } from "react";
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
      <h1 style={{ marginTop: 0 }}>Automation Engines</h1>
      <p className="muted">
        Stateless HTTP engine workers attached to Chrome via CDP. Switch default engines per mode without restarting API.
      </p>

      {error && <div className="card" style={{ borderColor: "var(--err)" }}>{error}</div>}

      <div className="card">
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
                <td>{eng.name}</td>
                <td><code>{eng.url}</code></td>
                <td>{eng.modes.join(", ")}</td>
                <td>
                  <span
                    className={`badge ${
                      eng.status === "healthy" ? "ok" : eng.status === "unhealthy" ? "err" : "warn"
                    }`}
                  >
                    {eng.status}
                  </span>
                </td>
                <td>{eng.isDefaultForModes.join(", ") || "-"}</td>
                <td>
                  <div className="row">
                    {eng.modes.map((mode) =>
                      eng.isDefaultForModes.includes(mode) ? null : (
                        <button
                          key={mode}
                          type="button"
                          className="btn secondary"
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
  );
}
