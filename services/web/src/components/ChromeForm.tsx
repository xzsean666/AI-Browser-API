"use client";

import type { ProfileDto, ProxyDto } from "@ai-browser/contracts";
import { type FormEvent, useState } from "react";
import { ChromeIcon } from "@/components/Icons";
import { ApiClientError, apiClient } from "@/lib/api-client";

export interface ChromeFormProps {
  profiles: ProfileDto[];
  proxies?: ProxyDto[];
  onCreated: () => Promise<void> | void;
}

export function buildCreateChromePayload(state: {
  name: string;
  profileMode: "new" | "existing";
  profileId: string;
  profileName: string;
  autoStart: boolean;
  autoRestartOnIdle?: boolean;
  proxyId?: string | null;
}) {
  const autoRestartPatch = state.autoRestartOnIdle ? { autoRestartOnIdle: true } : {};
  const cleanProxyId = state.proxyId?.trim();
  const proxyPatch = cleanProxyId ? { proxyId: cleanProxyId } : {};
  if (state.profileMode === "existing") {
    return {
      name: state.name.trim(),
      profileMode: "existing" as const,
      profileId: state.profileId,
      autoStart: state.autoStart,
      ...autoRestartPatch,
      ...proxyPatch,
    };
  }
  return {
    name: state.name.trim(),
    profileMode: "new" as const,
    ...(state.profileName.trim() ? { profileName: state.profileName.trim() } : {}),
    autoStart: state.autoStart,
    ...autoRestartPatch,
    ...proxyPatch,
  };
}

export function ChromeForm({ profiles, proxies = [], onCreated }: ChromeFormProps) {
  const availableProfiles = profiles.filter((p) => !p.boundChromeId);
  const [name, setName] = useState("");
  const [profileMode, setProfileMode] = useState<"new" | "existing">("new");
  const [profileId, setProfileId] = useState(availableProfiles[0]?.id ?? "");
  const [profileName, setProfileName] = useState("");
  const [proxyId, setProxyId] = useState("");
  const [autoStart, setAutoStart] = useState(true);
  const [autoRestartOnIdle, setAutoRestartOnIdle] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const payload = buildCreateChromePayload({
        name,
        profileMode,
        profileId: profileId || availableProfiles[0]?.id || "",
        profileName,
        autoStart,
        autoRestartOnIdle,
        proxyId: proxyId || null,
      });
      await apiClient.createChrome(payload);
      setName("");
      setProfileName("");
      await onCreated();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to create Chrome");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="card animate-enter" onSubmit={handleSubmit}>
      <div className="card-header">
        <h3 className="card-title">
          <ChromeIcon width={18} height={18} style={{ color: "var(--accent-bright)" }} />
          Provision Chrome Instance
        </h3>
        <span className="badge accent">Isolated Container + Persistent Profile</span>
      </div>

      <div className="grid">
        <div>
          <label htmlFor="chrome-name" className="field-label">
            Chrome Name
          </label>
          <input
            id="chrome-name"
            className="input"
            placeholder="e.g. Ops Browser 01"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>

        <div>
          <label htmlFor="profile-mode" className="field-label">
            Profile Binding Mode
          </label>
          <select
            id="profile-mode"
            className="select"
            value={profileMode}
            onChange={(e) => setProfileMode(e.target.value as "new" | "existing")}
          >
            <option value="new">Create New Blank Profile</option>
            <option value="existing">Bind Existing Unbound Profile</option>
          </select>
        </div>

        {profileMode === "new" ? (
          <div>
            <label htmlFor="new-profile-name" className="field-label">
              New Profile Name (optional)
            </label>
            <input
              id="new-profile-name"
              className="input"
              placeholder="Defaults to '<Chrome Name> Profile'"
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
            />
          </div>
        ) : (
          <div>
            <label htmlFor="existing-profile" className="field-label">
              Select Existing Profile
            </label>
            <select
              id="existing-profile"
              className="select"
              value={profileId || availableProfiles[0]?.id || ""}
              onChange={(e) => setProfileId(e.target.value)}
              required
            >
              {availableProfiles.length === 0 ? (
                <option value="">No unbound profiles available</option>
              ) : (
                availableProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.id})
                  </option>
                ))
              )}
            </select>
          </div>
        )}

        <div>
          <label htmlFor="chrome-proxy" className="field-label">
            Outbound Proxy (default Direct)
          </label>
          <select
            id="chrome-proxy"
            className="select"
            value={proxyId}
            onChange={(e) => setProxyId(e.target.value)}
          >
            <option value="">Direct (No Proxy)</option>
            {proxies.map((px) => (
              <option key={px.id} value={px.id}>
                {px.name} ({px.urlMasked})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="row-between" style={{ marginTop: 16 }}>
        <div className="row" style={{ gap: 16, flexWrap: "wrap" }}>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={autoStart}
              onChange={(e) => setAutoStart(e.target.checked)}
            />
            Start Chrome container immediately
          </label>

          <label className="checkbox-row" title="Restarts only this Chrome after a task finishes and no other tasks remain in its queue (frees memory)">
            <input
              type="checkbox"
              checked={autoRestartOnIdle}
              onChange={(e) => setAutoRestartOnIdle(e.target.checked)}
            />
            Auto-restart when idle (free memory)
          </label>
        </div>

        <button
          type="submit"
          className="btn"
          disabled={submitting || (profileMode === "existing" && availableProfiles.length === 0)}
        >
          {submitting ? "Provisioning..." : "Create Chrome"}
        </button>
      </div>

      {error && (
        <p style={{ color: "var(--err-text)", fontSize: 13, marginBottom: 0, marginTop: 12 }}>
          {error}
        </p>
      )}
    </form>
  );
}
