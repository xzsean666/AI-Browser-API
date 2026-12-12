"use client";

import type { AuditLogDto, TaskStatusDto } from "@ai-browser/contracts";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowRightIcon,
  ChromeIcon,
  EngineIcon,
  KeyModelIcon,
  OverviewIcon,
  ProfileIcon,
  ScheduleIcon,
  TaskIcon,
  TemplateIcon,
} from "@/components/Icons";
import { ApiClientError, apiClient, type HealthOverview } from "@/lib/api-client";
import { describeTaskStatus, formatShortTimestamp, isTaskLiveStatus } from "@/lib/ui-helpers";

export default function OverviewPage() {
  const [health, setHealth] = useState<HealthOverview | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogDto[]>([]);
  const [liveTasks, setLiveTasks] = useState<TaskStatusDto[]>([]);
  const [stats, setStats] = useState<{
    chromes: number;
    runningChromes: number;
    profiles: number;
    waitingTasks: number;
    activeTasks: number;
    models: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const h = await apiClient.getHealth();
        if (!cancelled) setHealth(h);
        const [chromes, profiles, taskStats, models, recentAudits, recentTasks] = await Promise.all([
          apiClient.listChromes(),
          apiClient.listProfiles(),
          apiClient.getTaskStats(),
          apiClient.listModels(),
          apiClient.listAuditLogs({ limit: 8 }).catch(() => []),
          apiClient.listTasks({ limit: 20 }).catch(() => []),
        ]);
        if (!cancelled) {
          setAuditLogs(recentAudits);
          setLiveTasks(recentTasks.filter((t) => isTaskLiveStatus(t.status)));
          setStats({
            chromes: chromes.length,
            runningChromes: chromes.filter((c) => c.status === "running").length,
            profiles: profiles.length,
            waitingTasks: taskStats.waiting + taskStats.delayed,
            activeTasks: taskStats.active,
            models: models.length,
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
      <header className="page-header animate-enter">
        <div>
          <div className="page-eyebrow">
            <OverviewIcon width={14} height={14} />
            Mission Control
          </div>
          <h1 className="page-title">Control Plane Overview</h1>
          <p className="page-subtitle">
            Orchestrate isolated persistent Chrome containers, noVNC human takeover, AI Key routing, and async automation pipelines.
          </p>
        </div>
        <div className="row">
          <Link href="/chromes" className="btn">
            <ChromeIcon width={15} height={15} />
            Launch Chrome GUI
          </Link>
          <Link href="/tasks" className="btn secondary">
            <TaskIcon width={15} height={15} />
            Dispatch Task
          </Link>
        </div>
      </header>

      {error && (
        <div className="card card-alert-warn animate-enter">
          <div className="row-between">
            <span>{error}</span>
            <Link href="/login" className="btn">
              Go to Login
            </Link>
          </div>
        </div>
      )}

      <section className="hero-asymmetric animate-enter delay-1">
        <div className="hero-panel">
          <div className="row-between" style={{ marginBottom: 14 }}>
            <span className={`badge ${health?.status === "ok" ? "ok" : "warn"}`}>
              <span className={`status-dot ${health?.status === "ok" ? "pulse" : ""}`} />
              API {health ? health.status.toUpperCase() : "PROBING"}
            </span>
            {health?.version && (
              <span className="muted mono" style={{ fontSize: 11.5 }}>
                v{health.version}
              </span>
            )}
          </div>

          <h2 style={{ margin: "0 0 8px", fontSize: 22 }}>
            Containerized Browser Automation Grid
          </h2>
          <p className="muted" style={{ margin: "0 0 18px", maxWidth: "56ch" }}>
            Every browser runs on an isolated network plane with encrypted credential storage, non-blocking Chrome locks, and instant remote desktop intervention.
          </p>

          <div className="row">
            <Link href="/chromes" className="btn secondary sm">
              Manage Fleet
              <ArrowRightIcon width={14} height={14} />
            </Link>
            <Link href="/models" className="btn secondary sm">
              AI List ({stats ? stats.models : "--"})
            </Link>
            <Link href="/schedules" className="btn secondary sm">
              Schedules
            </Link>
            <Link href="/templates" className="btn secondary sm">
              Prompt Templates
            </Link>
          </div>
        </div>

        <div className="card" style={{ marginBottom: 0 }}>
          <div className="card-header">
            <h3 className="card-title">KVDB Persistence Engine</h3>
            <span className={`badge ${health?.kvdb?.ok ? "ok" : "warn"}`}>
              {health?.kvdb?.ok ? "Online" : "Checking"}
            </span>
          </div>
          {health?.kvdb ? (
            <div style={{ display: "grid", gap: 10 }}>
              <div className="row-between">
                <span className="muted">Driver Provider</span>
                <code>{health.kvdb.provider}</code>
              </div>
              <div className="row-between">
                <span className="muted">Probe Latency</span>
                <code>{health.kvdb.latencyMs} ms</code>
              </div>
              <div className="row-between">
                <span className="muted">Ops (R / W / D)</span>
                <code>
                  {health.kvdb.reads} / {health.kvdb.writes} / {health.kvdb.deletes}
                </code>
              </div>
            </div>
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              Sign in or await health probe telemetry...
            </p>
          )}
        </div>
      </section>

      <section className="kpi-grid">
        <div className="kpi-card animate-enter delay-1">
          <div className="kpi-label">
            <span>Chrome Instances</span>
            <ChromeIcon width={15} height={15} style={{ color: "var(--accent-bright)" }} />
          </div>
          <div className="kpi-value">{stats ? stats.chromes : "--"}</div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            {stats ? `${stats.runningChromes} running right now` : "Awaiting telemetry"}
          </div>
          <Link href="/chromes" className="kpi-foot">
            Manage Chromes <ArrowRightIcon width={13} height={13} />
          </Link>
        </div>

        <div className="kpi-card animate-enter delay-2">
          <div className="kpi-label">
            <span>Persistent Profiles</span>
            <ProfileIcon width={15} height={15} style={{ color: "var(--ok-text)" }} />
          </div>
          <div className="kpi-value">{stats ? stats.profiles : "--"}</div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            Isolated under ./data/browsers
          </div>
          <Link href="/profiles" className="kpi-foot">
            Manage Profiles <ArrowRightIcon width={13} height={13} />
          </Link>
        </div>

        <div className="kpi-card animate-enter delay-3">
          <div className="kpi-label">
            <span>Active / Queued Tasks</span>
            <TaskIcon width={15} height={15} style={{ color: "var(--warn-text)" }} />
          </div>
          <div className="kpi-value">
            {stats ? `${stats.activeTasks} / ${stats.waitingTasks}` : "--"}
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            Non-blocking 202 async queue
          </div>
          <Link href="/tasks" className="kpi-foot">
            Open Task Center <ArrowRightIcon width={13} height={13} />
          </Link>
        </div>

        <div className="kpi-card animate-enter delay-4">
          <div className="kpi-label">
            <span>AI Keys &amp; Models</span>
            <KeyModelIcon width={15} height={15} style={{ color: "var(--accent-bright)" }} />
          </div>
          <div className="kpi-value">{stats ? stats.models : "--"}</div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            AES-256-GCM encrypted vault
          </div>
          <Link href="/models" className="kpi-foot">
            Manage AI Keys <ArrowRightIcon width={13} height={13} />
          </Link>
        </div>
      </section>

      {liveTasks.length > 0 && (
        <section className="card animate-enter delay-3" style={{ borderColor: "rgba(99, 102, 241, 0.35)" }}>
          <div className="card-header">
            <h3 className="card-title">
              <span className="status-dot pulse" />
              Active &amp; Running Tasks ({liveTasks.length})
            </h3>
            <Link href="/tasks" className="btn secondary sm">
              Open Task Center
            </Link>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Task</th>
                  <th>Status</th>
                  <th>Chrome / AI</th>
                  <th>Current Step</th>
                  <th>Observe</th>
                </tr>
              </thead>
              <tbody>
                {liveTasks.map((t) => {
                  const st = describeTaskStatus(t.status);
                  return (
                    <tr key={t.taskId}>
                      <td>
                        <Link href={`/tasks/${t.taskId}`} className="link-accent">
                          <code>{t.taskId}</code>
                        </Link>
                      </td>
                      <td>
                        <span className={`badge ${st.badgeClass}`}>
                          {st.pulse && <span className="status-dot pulse" />}
                          {t.status}
                        </span>
                      </td>
                      <td className="muted" style={{ fontSize: 12 }}>
                        <code>{t.chromeId}</code> · <code>{t.model ?? "auto"}</code>
                      </td>
                      <td className="muted">{t.currentStep ?? "-"}</td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <Link href={`/tasks/${t.taskId}`} className="btn sm">
                            Observe
                          </Link>
                          <Link href={`/chromes/${t.chromeId}`} className="btn secondary sm">
                            Desktop
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="grid-2 animate-enter delay-4">
        <div className="card card-interactive" style={{ marginBottom: 0 }}>
          <div className="card-header">
            <h3 className="card-title">
              <ScheduleIcon width={17} height={17} style={{ color: "var(--accent-bright)" }} />
              Scheduled Profile Tasks
            </h3>
            <Link href="/schedules" className="btn secondary sm">
              Manage Schedules
            </Link>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Run recurring tasks on a specific <code>Profile</code> with a chosen <code>AI</code> on cron or interval schedules, with optional auto-start.
          </p>
        </div>

        <div className="card card-interactive" style={{ marginBottom: 0 }}>
          <div className="card-header">
            <h3 className="card-title">
              <TemplateIcon width={17} height={17} style={{ color: "var(--accent-bright)" }} />
              Prompt Quick Templates
            </h3>
            <Link href="/templates" className="btn secondary sm">
              Open Studio
            </Link>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Standardize repeatable Natural Language and Action DSL workflows with parameterized{" "}
            <code>{"{{variable}}"}</code> placeholders and sensitivity guards.
          </p>
        </div>
      </section>

      <section className="card animate-enter delay-4" style={{ marginTop: 18 }}>
        <div className="card-header">
          <h3 className="card-title">
            <EngineIcon width={17} height={17} style={{ color: "var(--ok-text)" }} />
            Stateless CDP Engines
          </h3>
          <Link href="/engines" className="btn secondary sm">
            Inspect Engines
          </Link>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          Monitor <code>browser-use-worker</code> and <code>playwright-worker</code> health probes and switch default routing per execution mode dynamically.
        </p>
      </section>

      <section className="card animate-enter delay-4" style={{ marginTop: 18 }}>
        <div className="card-header">
          <h3 className="card-title">Recent Audit Trail</h3>
          <span className="muted mono" style={{ fontSize: 12 }}>
            {auditLogs.length} recent events
          </span>
        </div>
        {auditLogs.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            No operator audit entries recorded yet (takeover, approve, reject, retry, delete).
          </p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Target</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="muted mono" style={{ fontSize: 12 }}>
                      {formatShortTimestamp(a.createdAt)}
                    </td>
                    <td><code>{a.actor}</code></td>
                    <td><span className="badge">{a.action}</span></td>
                    <td><code>{a.targetId ?? "-"}</code></td>
                    <td className="muted mono" style={{ fontSize: 12 }}>
                      {JSON.stringify(a.detail)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
