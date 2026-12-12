"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiClientError, apiClient, type HealthOverview } from "@/lib/api-client";

export default function OverviewPage() {
  const [health, setHealth] = useState<HealthOverview | null>(null);
  const [stats, setStats] = useState<{
    chromes: number;
    profiles: number;
    waitingTasks: number;
    activeTasks: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const h = await apiClient.getHealth();
        if (!cancelled) setHealth(h);
        const [chromes, profiles, taskStats] = await Promise.all([
          apiClient.listChromes(),
          apiClient.listProfiles(),
          apiClient.getTaskStats(),
        ]);
        if (!cancelled) {
          setStats({
            chromes: chromes.length,
            profiles: profiles.length,
            waitingTasks: taskStats.waiting + taskStats.delayed,
            activeTasks: taskStats.active,
          });
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiClientError && err.statusCode === 401) {
          setError("Authentication required. Please sign in at /login.");
        } else {
          setError(err instanceof Error ? err.message : "Failed to load system status");
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Control Plane Overview</h1>
      <p className="muted">
        Manage persistent Chrome instances, isolated Profiles, remote noVNC takeover, and async automation tasks.
      </p>

      {error && (
        <div className="card" style={{ borderColor: "var(--warn)" }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span>{error}</span>
            <Link href="/login" className="btn">
              Go to Login
            </Link>
          </div>
        </div>
      )}

      <div className="grid">
        <div className="card">
          <div className="muted">API Status</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>
            {health ? health.status.toUpperCase() : "Loading..."}
          </div>
          {health?.kvdb && (
            <div className="muted" style={{ marginTop: 4 }}>
              kvdb: {health.kvdb.provider} ({health.kvdb.latencyMs}ms)
            </div>
          )}
        </div>

        <div className="card">
          <div className="muted">Chrome Instances</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>
            {stats ? stats.chromes : "--"}
          </div>
          <Link href="/chromes" className="muted">
            Manage Chromes &rarr;
          </Link>
        </div>

        <div className="card">
          <div className="muted">Persistent Profiles</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>
            {stats ? stats.profiles : "--"}
          </div>
          <Link href="/profiles" className="muted">
            Manage Profiles &rarr;
          </Link>
        </div>

        <div className="card">
          <div className="muted">Active / Queued Tasks</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>
            {stats ? `${stats.activeTasks} / ${stats.waitingTasks}` : "--"}
          </div>
          <Link href="/tasks" className="muted">
            Open Task Center &rarr;
          </Link>
        </div>
      </div>
    </div>
  );
}
