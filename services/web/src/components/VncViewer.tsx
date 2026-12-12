"use client";

import type { ChromeControlMode } from "@ai-browser/contracts";
import { useEffect, useRef, useState } from "react";
import { ApiClientError, apiClient } from "@/lib/api-client";

export function buildVncWebSocketUrl(
  wsPath: string,
  browserLocation?: { protocol: string; hostname: string; port?: string; host?: string },
  configuredWsBase = process.env.NEXT_PUBLIC_API_WS_URL,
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
  return `${proto}//${host}:3001${cleanPath}`;
}

interface RfbHandle {
  scaleViewport?: boolean;
  resizeSession?: boolean;
  clipboardPasteFrom?(text: string): void;
  disconnect(): void;
  addEventListener(type: string, listener: (evt?: unknown) => void): void;
}

export function VncViewer({
  chromeId,
  isRunning,
  controlMode,
}: {
  chromeId: string;
  isRunning: boolean;
  controlMode?: ChromeControlMode;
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
      const session = await apiClient.createVncSession(chromeId);
      const wsUrl = buildVncWebSocketUrl(session.wsPath, {
        protocol: window.location.protocol,
        hostname: window.location.hostname,
        port: window.location.port,
        host: window.location.host,
      });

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
      const rfb = new RFB(screenRef.current, wsUrl, { shared: true });
      rfb.scaleViewport = true;
      rfbRef.current = rfb;

      rfb.addEventListener("connect", () => setStatus("connected"));
      rfb.addEventListener("disconnect", () => {
        setStatus((prev) => (prev === "error" ? "error" : "disconnected"));
      });
    } catch (err) {
      setStatus("error");
      setError(err instanceof ApiClientError ? err.message : (err instanceof Error ? err.message : "Failed to connect VNC"));
    }
  }

  function handleDisconnect() {
    rfbRef.current?.disconnect();
    rfbRef.current = null;
    setStatus("disconnected");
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

  return (
    <div ref={cardRef} className="card">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
        <div>
          <h3 style={{ margin: 0 }}>Remote Desktop (noVNC)</h3>
          <span className="muted">
            Authenticated via 60s single-use ticket. Status: <strong>{status}</strong>
          </span>
        </div>
        <div className="row">
          {status === "connected" && (
            <button type="button" className="btn secondary" onClick={handleToggleFullscreen}>
              Fullscreen
            </button>
          )}
          {status === "connected" || status === "connecting" ? (
            <button type="button" className="btn secondary" onClick={handleDisconnect}>
              Disconnect
            </button>
          ) : (
            <button
              type="button"
              className="btn"
              disabled={!isRunning}
              onClick={handleConnect}
            >
              {status === "error" ? "Reconnect Desktop" : "Open Remote Desktop"}
            </button>
          )}
        </div>
      </div>

      {controlMode && controlMode === "idle" && status === "connected" && (
        <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
          Tip: Click <strong>Human Takeover</strong> above before typing sensitive passwords or OTPs so queued AI tasks wait until you release control.
        </p>
      )}

      {error && <p style={{ color: "var(--err)", fontSize: 13 }}>{error}</p>}

      {status === "connected" && (
        <div className="row" style={{ marginBottom: 8 }}>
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
      {clipHint && <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>{clipHint}</p>}

      <div
        ref={screenRef}
        style={{
          minHeight: 460,
          background: "#05070c",
          border: "1px solid var(--border)",
          borderRadius: 8,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
        }}
      >
        {status === "disconnected" && (
          <span className="muted">
            {isRunning
              ? "Click 'Open Remote Desktop' to connect and manually log in or take over."
              : "Start this Chrome container to enable remote desktop."}
          </span>
        )}
      </div>
    </div>
  );
}
