"use client";

import type { ChromeControlMode } from "@ai-browser/contracts";
import { useEffect, useRef, useState } from "react";
import { ChromeIcon } from "@/components/Icons";
import { ApiClientError, apiClient } from "@/lib/api-client";

export function buildVncWebSocketUrl(
  wsPath: string,
  browserLocation?: { protocol: string; hostname: string; port?: string; host?: string },
  configuredWsBase = process.env.NEXT_PUBLIC_API_WS_URL,
  apiPort = "3001",
): string {
  const cleanPath = wsPath.startsWith("/") ? wsPath : `/${wsPath}`;
  const trimmedBase = configuredWsBase?.trim() ?? "";
  const proto = browserLocation?.protocol === "https:" ? "wss:" : "ws:";
  const host = browserLocation?.hostname || "localhost";
  const hostWithPort =
    browserLocation?.host ||
    (browserLocation?.port ? `${host}:${browserLocation.port}` : host);

  if (trimmedBase === "same-origin") {
    return `${proto}//${hostWithPort}${cleanPath}`;
  }
  if (trimmedBase.length > 0) {
    return `${trimmedBase.replace(/\/+$/, "")}${cleanPath}`;
  }
  if (browserLocation?.protocol === "https:" && browserLocation.port !== "3000") {
    return `wss://${hostWithPort}${cleanPath}`;
  }
  return `${proto}//${host}:${apiPort || "3001"}${cleanPath}`;
}

export type VncStreamPresetId = "smooth" | "balanced" | "hq";

export interface VncStreamPreset {
  id: VncStreamPresetId;
  label: string;
  qualityLevel: number;
  compressionLevel: number;
}

export const VNC_STREAM_PRESETS: readonly VncStreamPreset[] = [
  {
    id: "smooth",
    label: "Smooth (Max FPS)",
    qualityLevel: 1,
    compressionLevel: 0,
  },
  {
    id: "balanced",
    label: "Balanced",
    qualityLevel: 4,
    compressionLevel: 1,
  },
  {
    id: "hq",
    label: "Crisp (HQ)",
    qualityLevel: 8,
    compressionLevel: 2,
  },
];

export function getVncStreamPreset(id: VncStreamPresetId): VncStreamPreset {
  return VNC_STREAM_PRESETS.find((p) => p.id === id) ?? VNC_STREAM_PRESETS[0]!;
}

interface RfbHandle {
  scaleViewport?: boolean;
  resizeSession?: boolean;
  qualityLevel?: number;
  compressionLevel?: number;
  clipboardPasteFrom?(text: string): void;
  disconnect(): void;
  addEventListener(type: string, listener: (evt?: unknown) => void): void;
}

export function VncViewer({
  chromeId,
  isRunning,
  controlMode,
  onActionComplete,
}: {
  chromeId: string;
  isRunning: boolean;
  controlMode?: ChromeControlMode;
  onActionComplete?: () => void | Promise<void>;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const screenRef = useRef<HTMLDivElement | null>(null);
  const rfbRef = useRef<RfbHandle | null>(null);
  const [status, setStatus] = useState<"disconnected" | "connecting" | "connected" | "error">(
    "disconnected",
  );
  const [error, setError] = useState<string | null>(null);
  const [clipText, setClipText] = useState("");
  const [clipHint, setClipHint] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [streamPreset, setStreamPreset] = useState<VncStreamPresetId>("smooth");

  useEffect(() => {
    return () => {
      try {
        rfbRef.current?.disconnect();
      } catch {
        // Ignore cleanup errors
      }
      rfbRef.current = null;
    };
  }, []);

  async function handleConnect() {
    setError(null);
    setClipHint(null);
    setStatus("connecting");
    try {
      const [session, authStatus] = await Promise.all([
        apiClient.createVncSession(chromeId),
        process.env.NEXT_PUBLIC_API_WS_URL
          ? Promise.resolve(null)
          : apiClient.getAuthStatus().catch(() => null),
      ]);
      const wsUrl = buildVncWebSocketUrl(
        session.wsPath,
        {
          protocol: window.location.protocol,
          hostname: window.location.hostname,
          port: window.location.port,
          host: window.location.host,
        },
        authStatus?.apiWsUrl ?? process.env.NEXT_PUBLIC_API_WS_URL,
        authStatus?.apiPort ?? "3001",
      );

      // @ts-expect-error -- @novnc/novnc does not bundle TypeScript declarations
      const mod = (await import("@novnc/novnc")) as unknown as {
        default?: new (
          target: HTMLElement,
          url: string,
          options?: Record<string, unknown>,
        ) => RfbHandle;
      };
      const RFB = mod.default;
      if (!RFB || !screenRef.current) {
        throw new Error("noVNC RFB client unavailable");
      }

      rfbRef.current?.disconnect();
      screenRef.current.innerHTML = "";
      const preset = getVncStreamPreset(streamPreset);
      const rfb = new RFB(screenRef.current, wsUrl, { shared: true });
      rfb.scaleViewport = true;
      rfb.qualityLevel = preset.qualityLevel;
      rfb.compressionLevel = preset.compressionLevel;
      rfbRef.current = rfb;

      rfb.addEventListener("connect", () => setStatus("connected"));
      rfb.addEventListener("disconnect", () => {
        setStatus((prev) => (prev === "error" ? "error" : "disconnected"));
      });
    } catch (err) {
      setStatus("error");
      setError(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to connect VNC",
      );
    }
  }

  function handleDisconnect() {
    rfbRef.current?.disconnect();
    rfbRef.current = null;
    setStatus("disconnected");
  }

  function handleStreamPresetChange(nextId: VncStreamPresetId) {
    setStreamPreset(nextId);
    const preset = getVncStreamPreset(nextId);
    if (rfbRef.current) {
      rfbRef.current.qualityLevel = preset.qualityLevel;
      rfbRef.current.compressionLevel = preset.compressionLevel;
    }
  }

  function handleToggleFullscreen() {
    if (!cardRef.current) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void cardRef.current.requestFullscreen?.().catch(() => {});
    }
  }

  function handleSendClipboard() {
    if (!clipText) return;
    try {
      rfbRef.current?.clipboardPasteFrom?.(clipText);
      setClipHint("Sent to remote clipboard (use Ctrl+V inside browser)");
      setClipText("");
    } catch {
      setClipHint("Clipboard send unavailable in current session");
    }
  }

  async function runRemoteAction(
    label: string,
    fn: () => Promise<unknown>,
    options: { disconnectFirst?: boolean; hint?: string } = {},
  ) {
    setError(null);
    setClipHint(null);
    setBusyAction(label);
    try {
      if (options.disconnectFirst) {
        rfbRef.current?.disconnect();
        rfbRef.current = null;
        setStatus("disconnected");
      }
      await fn();
      if (options.hint) {
        setClipHint(options.hint);
      }
      await onActionComplete?.();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : `Failed to ${label}`,
      );
    } finally {
      setBusyAction(null);
    }
  }

  const statusBadgeClass =
    status === "connected"
      ? "ok"
      : status === "error"
        ? "err"
        : status === "connecting"
          ? "accent"
          : "";

  return (
    <div ref={cardRef} className="card">
      <div className="card-header">
        <div>
          <div className="row" style={{ gap: 10 }}>
            <h3 className="card-title">
              <ChromeIcon width={18} height={18} style={{ color: "var(--accent-bright)" }} />
              Remote Desktop (noVNC)
            </h3>
            <span className={`badge ${statusBadgeClass}`}>
              <span className={`status-dot ${status === "connected" || status === "connecting" ? "pulse" : ""}`} />
              {status}
            </span>
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            Authenticated via 60s single-use WebSocket ticket
          </div>
        </div>
        <div className="row" style={{ gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
          {isRunning && (
            <>
              <button
                type="button"
                className="btn secondary sm"
                disabled={busyAction !== null}
                title="Restore minimized browser window and maximize it to fill the desktop"
                onClick={() =>
                  void runRemoteAction(
                    "maximize",
                    () => apiClient.setChromeWindowState(chromeId, "maximize"),
                    { hint: "Browser window maximized." },
                  )
                }
              >
                {busyAction === "maximize" ? "Maximizing..." : "Maximize"}
              </button>
              <button
                type="button"
                className="btn secondary sm"
                disabled={busyAction !== null}
                title="Restore browser window to normal size"
                onClick={() =>
                  void runRemoteAction(
                    "restore",
                    () => apiClient.setChromeWindowState(chromeId, "restore"),
                    { hint: "Browser window restored to normal." },
                  )
                }
              >
                {busyAction === "restore" ? "Restoring..." : "Restore"}
              </button>
              <button
                type="button"
                className="btn secondary sm"
                disabled={busyAction !== null}
                title="Open a new blank tab inside the browser"
                onClick={() =>
                  void runRemoteAction("new-tab", () => apiClient.openTab(chromeId, {}), {
                    hint: "Opened a new browser tab.",
                  })
                }
              >
                {busyAction === "new-tab" ? "Opening..." : "New Tab"}
              </button>
              <button
                type="button"
                className="btn secondary sm"
                disabled={busyAction !== null}
                title="Gracefully flush profile cookies and restart this Chrome container"
                onClick={() =>
                  void runRemoteAction("restart", () => apiClient.restartChrome(chromeId), {
                    disconnectFirst: true,
                    hint: "Browser restarted; click Open Remote Desktop to reconnect.",
                  })
                }
              >
                {busyAction === "restart" ? "Restarting..." : "Restart"}
              </button>
            </>
          )}
          {status === "connected" && (
            <button type="button" className="btn secondary sm" onClick={handleToggleFullscreen}>
              Fullscreen
            </button>
          )}
          <select
            aria-label="VNC stream quality preset"
            className="select"
            style={{ width: "auto", padding: "4px 8px", fontSize: 12 }}
            value={streamPreset}
            title="Smooth (Max FPS) minimizes latency & bandwidth; switch live anytime"
            onChange={(e) => handleStreamPresetChange(e.target.value as VncStreamPresetId)}
          >
            {VNC_STREAM_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          {status === "connected" || status === "connecting" ? (
            <button type="button" className="btn secondary sm" onClick={handleDisconnect}>
              Disconnect
            </button>
          ) : (
            <button
              type="button"
              className="btn"
              disabled={!isRunning || busyAction !== null}
              onClick={handleConnect}
            >
              {status === "error" ? "Reconnect Desktop" : "Open Remote Desktop"}
            </button>
          )}
        </div>
      </div>

      {controlMode && controlMode === "idle" && status === "connected" && (
        <div className="subpanel" style={{ borderColor: "rgba(245, 158, 11, 0.35)", marginBottom: 10 }}>
          <span className="muted" style={{ fontSize: 12 }}>
            Tip: Click <strong style={{ color: "var(--warn-text)" }}>Human Takeover</strong> above before typing sensitive passwords or OTPs so queued AI tasks wait until you release control.
          </span>
        </div>
      )}

      {error && (
        <p style={{ color: "var(--err-text)", fontSize: 13, marginTop: 0 }}>{error}</p>
      )}

      {status === "connected" && (
        <div className="row" style={{ marginBottom: 10 }}>
          <input
            className="input"
            placeholder="Paste text / password / OTP to remote clipboard..."
            value={clipText}
            onChange={(e) => setClipText(e.target.value)}
            style={{ flex: 1 }}
          />
          <button type="button" className="btn secondary" onClick={handleSendClipboard}>
            Send Clipboard
          </button>
        </div>
      )}
      {clipHint && (
        <p style={{ color: "var(--ok-text)", fontSize: 12, marginTop: 0 }}>{clipHint}</p>
      )}

      <div className="vnc-viewport">
        <div
          ref={screenRef}
          className="vnc-screen"
          style={{ display: status === "disconnected" || status === "error" ? "none" : "block" }}
        />
        {(status === "disconnected" || status === "error") && (
          <div className="vnc-placeholder">
            <div style={{ color: "var(--accent-bright)", marginBottom: 8 }}>
              <ChromeIcon width={32} height={32} />
            </div>
            <div style={{ fontWeight: 600, marginBottom: 6, color: "var(--text)" }}>
              {isRunning ? "Remote Desktop Ready" : "Container Stopped"}
            </div>
            <span className="muted">
              {isRunning
                ? "Click 'Open Remote Desktop' to connect via single-use ticket and manually log in or take over."
                : "Start this Chrome container to enable remote desktop."}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
