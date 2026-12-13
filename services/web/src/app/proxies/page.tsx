"use client";

import type {
  ChromeDto,
  ProxyDto,
  ProxyMode,
  ProxyProtocol,
  ProxyTestResult,
} from "@ai-browser/contracts";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { ProxyIcon, RefreshIcon } from "@/components/Icons";
import { ApiClientError, apiClient } from "@/lib/api-client";
import { formatShortTimestamp } from "@/lib/ui-helpers";

export default function ProxiesPage() {
  const [proxies, setProxies] = useState<ProxyDto[]>([]);
  const [chromes, setChromes] = useState<ChromeDto[]>([]);
  const [mode, setMode] = useState<ProxyMode>("local_port");
  const [protocol, setProtocol] = useState<ProxyProtocol>("http");
  const [port, setPort] = useState<string>("1080");
  const [host, setHost] = useState<string>("host.docker.internal");
  const [url, setUrl] = useState<string>("");
  const [name, setName] = useState<string>("");
  const [bypass, setBypass] = useState<string>("localhost,127.0.0.1,::1");
  const [notes, setNotes] = useState<string>("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [testResult, setTestResult] = useState<ProxyTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, c] = await Promise.all([apiClient.listProxies(), apiClient.listChromes()]);
      setProxies(p);
      setChromes(c);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load proxies");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function resetForm() {
    setEditingId(null);
    setMode("local_port");
    setProtocol("http");
    setPort("1080");
    setHost("host.docker.internal");
    setUrl("");
    setName("");
    setBypass("localhost,127.0.0.1,::1");
    setNotes("");
  }

  function startEdit(p: ProxyDto) {
    setEditingId(p.id);
    setMode(p.mode);
    setProtocol(p.protocol);
    setPort(String(p.port));
    setHost(p.host);
    setUrl("");
    setName(p.name);
    setBypass(p.bypass);
    setNotes(p.notes ?? "");
    setError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (editingId) {
        await apiClient.updateProxy(editingId, {
          name: name.trim() || undefined,
          protocol,
          host: host.trim() || undefined,
          port: mode === "local_port" ? Number(port) : undefined,
          ...(mode === "custom_url" && url.trim() ? { url: url.trim() } : {}),
          bypass: bypass.trim() || undefined,
          notes: notes.trim() ? notes.trim() : null,
        });
      } else if (mode === "local_port") {
        await apiClient.createProxy({
          mode: "local_port",
          protocol,
          host: host.trim() || "host.docker.internal",
          port: Number(port),
          ...(name.trim() ? { name: name.trim() } : {}),
          bypass: bypass.trim() || "localhost,127.0.0.1,::1",
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        });
      } else {
        await apiClient.createProxy({
          mode: "custom_url",
          url: url.trim(),
          ...(name.trim() ? { name: name.trim() } : {}),
          bypass: bypass.trim() || "localhost,127.0.0.1,::1",
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        });
      }
      resetForm();
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to save proxy");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTest(id: string) {
    setBusyId(id);
    setError(null);
    try {
      const res = await apiClient.testProxy(id);
      setTestResult(res);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Proxy test failed");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(p: ProxyDto) {
    if (!window.confirm(`Delete proxy "${p.name}" (${p.urlMasked})?`)) return;
    setBusyId(p.id);
    setError(null);
    try {
      await apiClient.deleteProxy(p.id);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to delete proxy");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <header className="page-header animate-enter">
        <div>
          <div className="page-eyebrow">
            <ProxyIcon width={14} height={14} />
            Outbound Network Routing
          </div>
          <h1 className="page-title">Proxies</h1>
          <p className="page-subtitle">
            Register host-local proxy ports (e.g. <code>1080</code>, <code>1081</code>) or custom upstream proxy URLs, then bind or switch them per Chrome instance without editing <code>.env</code>.
          </p>
        </div>
        <button type="button" className="btn secondary" onClick={() => void load()}>
          <RefreshIcon width={14} height={14} />
          Refresh
        </button>
      </header>

      <div className="card card-alert-info animate-enter" style={{ marginBottom: 18 }}>
        <strong>Tip for Local Ports (1080 / 1081):</strong> Containers reach host proxy ports via{" "}
        <code>host.docker.internal:&lt;port&gt;</code>. Make sure your host proxy (e.g. pnode / Clash / v2ray) has{" "}
        <strong>Allow LAN</strong> enabled and firewall allows Docker bridge traffic to that port.
      </div>

      <form className="card animate-enter" onSubmit={handleSubmit}>
        <div className="card-header">
          <h3 className="card-title">
            <ProxyIcon width={18} height={18} style={{ color: "var(--accent-bright)" }} />
            {editingId ? `Edit Proxy (${editingId})` : "Add Outbound Proxy"}
          </h3>
          {editingId && (
            <button type="button" className="btn secondary sm" onClick={resetForm}>
              Cancel Edit
            </button>
          )}
        </div>

        <div className="grid">
          {!editingId && (
            <div>
              <label htmlFor="proxy-mode" className="field-label">
                Proxy Input Mode
              </label>
              <select
                id="proxy-mode"
                className="select"
                value={mode}
                onChange={(e) => setMode(e.target.value as ProxyMode)}
              >
                <option value="local_port">Host Local Port (1080 / 1081...)</option>
                <option value="custom_url">Custom Proxy URL (Remote / Auth)</option>
              </select>
            </div>
          )}

          {mode === "local_port" ? (
            <>
              <div>
                <label htmlFor="proxy-port" className="field-label">
                  Host Port
                </label>
                <input
                  id="proxy-port"
                  type="number"
                  min={1}
                  max={65535}
                  className="input"
                  placeholder="1080"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  required
                />
              </div>
              <div>
                <label htmlFor="proxy-proto" className="field-label">
                  Protocol
                </label>
                <select
                  id="proxy-proto"
                  className="select"
                  value={protocol}
                  onChange={(e) => setProtocol(e.target.value as ProxyProtocol)}
                >
                  <option value="http">HTTP</option>
                  <option value="socks5">SOCKS5</option>
                  <option value="https">HTTPS</option>
                </select>
              </div>
              <div>
                <label htmlFor="proxy-host" className="field-label">
                  Container Target Host
                </label>
                <input
                  id="proxy-host"
                  className="input"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  required
                />
              </div>
            </>
          ) : (
            <div>
              <label htmlFor="proxy-url" className="field-label">
                {editingId ? "New Proxy URL (leave empty to keep existing)" : "Proxy URL"}
              </label>
              <input
                id="proxy-url"
                className="input"
                placeholder="http://user:pass@1.2.3.4:8080 or socks5://..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                required={!editingId}
              />
            </div>
          )}

          <div>
            <label htmlFor="proxy-name" className="field-label">
              Alias Name (optional)
            </label>
            <input
              id="proxy-name"
              className="input"
              placeholder={mode === "local_port" ? `Auto: Local ${protocol.toUpperCase()} :${port || "1080"}` : "e.g. HK Node"}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="proxy-bypass" className="field-label">
              Bypass List
            </label>
            <input
              id="proxy-bypass"
              className="input"
              value={bypass}
              onChange={(e) => setBypass(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="proxy-notes" className="field-label">
              Notes (optional)
            </label>
            <input
              id="proxy-notes"
              className="input"
              placeholder="e.g. pnode US exit"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>

        <div className="row" style={{ marginTop: 14 }}>
          <button type="submit" className="btn" disabled={submitting}>
            {submitting ? "Saving..." : editingId ? "Save Changes" : "Add Proxy"}
          </button>
        </div>
      </form>

      {error && <div className="card card-alert-err">{error}</div>}
      {testResult && (
        <div className={`card ${testResult.ok ? "card-alert-ok" : "card-alert-err"}`}>
          <strong>{testResult.ok ? "Proxy Reachable" : "Proxy Unreachable"}:</strong>{" "}
          {testResult.message} ({testResult.latencyMs} ms)
        </div>
      )}

      <div className="card animate-enter delay-1">
        <div className="card-header">
          <h3 className="card-title">Configured Outbound Proxies ({proxies.length})</h3>
          <span className="muted mono" style={{ fontSize: 12 }}>
            New Chromes default to Direct (No Proxy)
          </span>
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Target (Masked)</th>
                <th>Used By Chromes</th>
                <th>Connectivity</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {proxies.length === 0 ? (
                <tr>
                  <td colSpan={5} className="muted">
                    No proxies configured yet. Add a local port above (e.g. 1080 or 1081).
                  </td>
                </tr>
              ) : (
                proxies.map((p) => {
                  const boundChromes = chromes.filter((c) => c.proxyId === p.id);
                  return (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.name}</strong>
                        <div className="muted" style={{ fontSize: 11.5 }}>
                          <code>{p.id}</code> · {p.protocol.toUpperCase()}
                        </div>
                      </td>
                      <td>
                        <code>{p.urlMasked}</code>
                        {p.notes && (
                          <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                            {p.notes}
                          </div>
                        )}
                      </td>
                      <td>
                        {boundChromes.length === 0 ? (
                          <span className="muted">0 Chromes</span>
                        ) : (
                          <span>
                            <strong>{boundChromes.length}</strong>:{" "}
                            {boundChromes.map((c) => c.name).join(", ")}
                          </span>
                        )}
                      </td>
                      <td>
                        {p.lastTestStatus ? (
                          <div>
                            <span className={`badge ${p.lastTestStatus === "ok" ? "ok" : "err"}`}>
                              {p.lastTestStatus === "ok" ? "reachable" : "unreachable"}
                            </span>
                            {p.lastTestedAt && (
                              <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                                {formatShortTimestamp(p.lastTestedAt)}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="muted">untested</span>
                        )}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <button
                            type="button"
                            className="btn secondary sm"
                            disabled={busyId === p.id}
                            onClick={() => void handleTest(p.id)}
                          >
                            Test
                          </button>
                          <button
                            type="button"
                            className="btn secondary sm"
                            disabled={busyId === p.id}
                            onClick={() => startEdit(p)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn danger sm"
                            disabled={busyId === p.id}
                            onClick={() => void handleDelete(p)}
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
