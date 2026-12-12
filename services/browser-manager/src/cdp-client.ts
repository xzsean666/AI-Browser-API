import type { TabDto } from "@ai-browser/contracts";
import { ManagerError } from "./docker-client";

interface CdpVersionResponse {
  Browser?: string;
  "Protocol-Version"?: string;
  webSocketDebuggerUrl?: string;
}

interface CdpTarget {
  id: string;
  type: string;
  title?: string;
  url?: string;
  webSocketDebuggerUrl?: string;
}

export class CdpClient {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async getVersion(host: string, port = 9222): Promise<CdpVersionResponse> {
    const url = `http://${host}:${port}/json/version`;
    const response = await this.fetchImpl(url, {
      method: "GET",
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) {
      throw new ManagerError(
        502,
        "CHROME_UNAVAILABLE",
        `CDP /json/version returned HTTP ${response.status}`,
      );
    }
    const data = (await response.json()) as CdpVersionResponse;
    if (!data.webSocketDebuggerUrl) {
      throw new ManagerError(502, "CHROME_UNAVAILABLE", "CDP webSocketDebuggerUrl missing");
    }
    return data;
  }

  async waitForReady(host: string, port = 9222, timeoutMs = 20_000): Promise<CdpVersionResponse> {
    const deadline = Date.now() + timeoutMs;
    let lastError: unknown = null;

    while (Date.now() < deadline) {
      try {
        return await this.getVersion(host, port);
      } catch (err) {
        lastError = err;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }

    throw new ManagerError(
      504,
      "CHROME_UNAVAILABLE",
      `Timed out waiting for Chrome CDP at ${host}:${port}: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`,
    );
  }

  async listTabs(host: string, port = 9222): Promise<TabDto[]> {
    const response = await this.fetchImpl(`http://${host}:${port}/json/list`, {
      method: "GET",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) {
      throw new ManagerError(
        502,
        "CHROME_UNAVAILABLE",
        `CDP /json/list returned HTTP ${response.status}`,
      );
    }
    const targets = (await response.json()) as CdpTarget[];
    return targets
      .filter((t) => t.type === "page")
      .map((t, index) => ({
        id: t.id,
        targetId: t.id,
        title: t.title ?? "",
        url: t.url ?? "about:blank",
        type: t.type,
        active: index === 0,
      }));
  }

  async openTab(host: string, port = 9222, url = "about:blank"): Promise<TabDto> {
    const endpoint = `http://${host}:${port}/json/new?${encodeURIComponent(url)}`;
    let response = await this.fetchImpl(endpoint, {
      method: "PUT",
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status === 405) {
      response = await this.fetchImpl(endpoint, {
        method: "GET",
        signal: AbortSignal.timeout(5_000),
      });
    }
    if (!response.ok) {
      throw new ManagerError(
        502,
        "CHROME_UNAVAILABLE",
        `CDP /json/new returned HTTP ${response.status}`,
      );
    }
    const target = (await response.json()) as CdpTarget;
    return {
      id: target.id,
      targetId: target.id,
      title: target.title ?? "",
      url: target.url ?? url,
      type: target.type ?? "page",
      active: true,
    };
  }

  async closeTab(host: string, port = 9222, targetId: string): Promise<{ closed: true; tabId: string }> {
    const response = await this.fetchImpl(
      `http://${host}:${port}/json/close/${encodeURIComponent(targetId)}`,
      {
        method: "GET",
        signal: AbortSignal.timeout(5_000),
      },
    );
    if (!response.ok) {
      throw new ManagerError(
        response.status === 404 ? 404 : 502,
        response.status === 404 ? "ELEMENT_NOT_FOUND" : "CHROME_UNAVAILABLE",
        `CDP /json/close/${targetId} returned HTTP ${response.status}`,
      );
    }
    return { closed: true, tabId: targetId };
  }

  /**
   * Sends CDP Browser.close so Chromium flushes cookies and profile state to disk
   * synchronously before container stop/restart/delete. Best-effort; ignores unreachable CDP.
   */
  async gracefulCloseBrowser(host: string, port = 9222, timeoutMs = 2_000): Promise<void> {
    if (typeof WebSocket === "undefined") return;
    try {
      const version = await this.getVersion(host, port);
      const wsUrl = version.webSocketDebuggerUrl;
      if (!wsUrl) return;
      await new Promise<void>((resolve) => {
        let settled = false;
        const ws = new WebSocket(wsUrl);
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          try {
            ws.close();
          } catch {
            // ignore
          }
          done();
        }, timeoutMs);
        ws.addEventListener("open", () => {
          ws.send(JSON.stringify({ id: 1, method: "Browser.close" }));
        });
        ws.addEventListener("close", done);
        ws.addEventListener("error", done);
      });
    } catch {
      // Ignore if CDP is already unreachable
    }
  }
}
