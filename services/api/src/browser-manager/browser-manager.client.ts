import { Inject, Injectable, Optional } from "@nestjs/common";
import type {
  ChromeDownloadFile,
  ChromeWindowAction,
  ChromeWindowResponse,
  ProxyTestResult,
  TabDto,
} from "@ai-browser/contracts";
import type { ApiConfig } from "../app.module";
import { AppHttpException } from "../common/http-exception.filter";

export interface BrowserManagerChromeState {
  chromeId: string;
  profileId: string;
  browserType?: string;
  containerId: string;
  containerName: string;
  status: "created" | "running" | "stopped" | "error";
  cdpHost: string;
  cdpPort: number;
  vncPort: number;
  webSocketDebuggerUrl?: string;
}

export const BROWSER_MANAGER_CLIENT_OPTIONS = Symbol.for("BROWSER_MANAGER_CLIENT_OPTIONS");

export interface BrowserManagerClientOptions {
  baseUrl?: string;
  internalToken?: string;
  fetchImpl?: typeof fetch;
}

@Injectable()
export class BrowserManagerClient {
  private readonly baseUrl: string;
  private readonly internalToken: string;
  private readonly fetchImpl: typeof fetch;

  constructor(
    @Optional() @Inject(Symbol.for("API_CONFIG")) apiConfig?: ApiConfig,
    @Optional() @Inject(BROWSER_MANAGER_CLIENT_OPTIONS) options?: BrowserManagerClientOptions,
  ) {
    this.baseUrl = (
      options?.baseUrl ??
      apiConfig?.BROWSER_MANAGER_URL ??
      process.env.BROWSER_MANAGER_URL ??
      "http://browser-manager:3002"
    ).replace(/\/+$/, "");
    this.internalToken =
      options?.internalToken ??
      apiConfig?.INTERNAL_SERVICE_TOKEN ??
      process.env.INTERNAL_SERVICE_TOKEN ??
      "";
    this.fetchImpl = options?.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private async request<T>(path: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("X-Internal-Token", this.internalToken);
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new AppHttpException(
        503,
        "CHROME_UNAVAILABLE",
        `Browser manager unreachable: ${err instanceof Error ? err.message : String(err)}`,
        undefined,
        true,
      );
    }

    const text = await response.text();
    let parsed: Record<string, unknown> | null = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const errObj = parsed?.error as { code?: string; message?: string } | undefined;
      const msg = errObj?.message ?? `Browser manager returned HTTP ${response.status}`;
      if (response.status === 400) {
        throw new AppHttpException(400, "VALIDATION_ERROR", msg);
      }
      if (response.status === 404) {
        throw new AppHttpException(404, "CHROME_UNAVAILABLE", msg);
      }
      if (response.status === 409) {
        throw new AppHttpException(409, "VALIDATION_ERROR", msg);
      }
      throw new AppHttpException(502, "CHROME_UNAVAILABLE", msg, undefined, true);
    }

    return parsed as T;
  }

  async checkHealth(): Promise<{ status: string; dockerOk: boolean }> {
    return this.request<{ status: string; dockerOk: boolean }>("/health", { method: "GET" }, 5_000);
  }

  async ensureProfileVolume(
    profileId: string,
    browserType = "chrome",
  ): Promise<{ profileId: string; browserType?: string; volumeName: string; storagePath?: string }> {
    return this.request<{
      profileId: string;
      browserType?: string;
      volumeName: string;
      storagePath?: string;
    }>(`/internal/profiles/${encodeURIComponent(profileId)}/ensure`, {
      method: "POST",
      body: JSON.stringify({ browserType }),
    });
  }

  async deleteProfileVolume(
    profileId: string,
    browserType = "chrome",
  ): Promise<{ deleted: true; volumeName: string; storagePath?: string }> {
    return this.request<{ deleted: true; volumeName: string; storagePath?: string }>(
      `/internal/profiles/${encodeURIComponent(profileId)}?browserType=${encodeURIComponent(browserType)}`,
      { method: "DELETE" },
    );
  }

  async createChrome(input: {
    chromeId: string;
    profileId: string;
    browserType?: string;
    autoStart?: boolean;
    proxyUrl?: string | null;
    proxyBypass?: string | null;
  }): Promise<BrowserManagerChromeState> {
    return this.request<BrowserManagerChromeState>(
      "/internal/chromes",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
      45_000,
    );
  }

  async recreateChrome(input: {
    chromeId: string;
    profileId?: string;
    browserType?: string;
    autoStart?: boolean;
    proxyUrl?: string | null;
    proxyBypass?: string | null;
  }): Promise<BrowserManagerChromeState> {
    return this.request<BrowserManagerChromeState>(
      `/internal/chromes/${encodeURIComponent(input.chromeId)}/recreate`,
      {
        method: "POST",
        body: JSON.stringify({
          ...(input.profileId ? { profileId: input.profileId } : {}),
          ...(input.browserType ? { browserType: input.browserType } : {}),
          ...(input.autoStart !== undefined ? { autoStart: input.autoStart } : {}),
          ...(input.proxyUrl !== undefined ? { proxyUrl: input.proxyUrl } : {}),
          ...(input.proxyBypass !== undefined ? { proxyBypass: input.proxyBypass } : {}),
        }),
      },
      45_000,
    );
  }

  async testProxyConnectivity(
    host: string,
    port: number,
    timeoutMs = 3_000,
  ): Promise<ProxyTestResult> {
    return this.request<ProxyTestResult>(
      "/internal/proxies/test",
      {
        method: "POST",
        body: JSON.stringify({ host, port, timeoutMs }),
      },
      10_000,
    );
  }

  async getChromeStatus(chromeId: string): Promise<BrowserManagerChromeState> {
    return this.request<BrowserManagerChromeState>(
      `/internal/chromes/${encodeURIComponent(chromeId)}/status`,
      { method: "GET" },
      10_000,
    );
  }

  async startChrome(chromeId: string): Promise<BrowserManagerChromeState> {
    return this.request<BrowserManagerChromeState>(
      `/internal/chromes/${encodeURIComponent(chromeId)}/start`,
      { method: "POST" },
      45_000,
    );
  }

  async stopChrome(chromeId: string): Promise<BrowserManagerChromeState> {
    return this.request<BrowserManagerChromeState>(
      `/internal/chromes/${encodeURIComponent(chromeId)}/stop`,
      { method: "POST" },
      25_000,
    );
  }

  async restartChrome(chromeId: string): Promise<BrowserManagerChromeState> {
    return this.request<BrowserManagerChromeState>(
      `/internal/chromes/${encodeURIComponent(chromeId)}/restart`,
      { method: "POST" },
      45_000,
    );
  }

  async deleteChrome(chromeId: string): Promise<{ deleted: true; chromeId: string; preservedProfileId: string }> {
    return this.request<{ deleted: true; chromeId: string; preservedProfileId: string }>(
      `/internal/chromes/${encodeURIComponent(chromeId)}`,
      { method: "DELETE" },
      25_000,
    );
  }

  async listTabs(chromeId: string): Promise<TabDto[]> {
    return this.request<TabDto[]>(
      `/internal/chromes/${encodeURIComponent(chromeId)}/tabs`,
      { method: "GET" },
      10_000,
    );
  }

  async openTab(chromeId: string, url?: string): Promise<TabDto> {
    return this.request<TabDto>(
      `/internal/chromes/${encodeURIComponent(chromeId)}/tabs`,
      {
        method: "POST",
        body: JSON.stringify(url ? { url } : {}),
      },
      10_000,
    );
  }

  async closeTab(chromeId: string, tabId: string): Promise<{ closed: true; tabId: string }> {
    return this.request<{ closed: true; tabId: string }>(
      `/internal/chromes/${encodeURIComponent(chromeId)}/tabs/${encodeURIComponent(tabId)}`,
      { method: "DELETE" },
      10_000,
    );
  }

  async setChromeWindowState(
    chromeId: string,
    action: ChromeWindowAction = "maximize",
  ): Promise<ChromeWindowResponse> {
    return this.request<ChromeWindowResponse>(
      `/internal/chromes/${encodeURIComponent(chromeId)}/window`,
      {
        method: "POST",
        body: JSON.stringify({ action }),
      },
      10_000,
    );
  }

  async listDownloads(chromeId: string, browserType = "chrome"): Promise<ChromeDownloadFile[]> {
    const items = await this.request<Array<{ filename: string; sizeBytes: number; modifiedAt: string }>>(
      `/internal/chromes/${encodeURIComponent(chromeId)}/downloads?browserType=${encodeURIComponent(browserType)}`,
      { method: "GET" },
      10_000,
    );
    return items.map((item) => ({
      ...item,
      downloadUrl: `/api/v1/chromes/${encodeURIComponent(chromeId)}/downloads/${encodeURIComponent(item.filename)}`,
    }));
  }

  async fetchDownloadFile(
    chromeId: string,
    filename: string,
    browserType = "chrome",
  ): Promise<{ filename: string; buffer: Buffer }> {
    const url = `${this.baseUrl}/internal/chromes/${encodeURIComponent(chromeId)}/downloads/${encodeURIComponent(filename)}?browserType=${encodeURIComponent(browserType)}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: { "X-Internal-Token": this.internalToken },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      throw new AppHttpException(
        503,
        "CHROME_UNAVAILABLE",
        `Browser manager unreachable: ${err instanceof Error ? err.message : String(err)}`,
        undefined,
        true,
      );
    }

    if (!response.ok) {
      if (response.status === 404) {
        throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Download file '${filename}' not found`);
      }
      if (response.status === 400) {
        throw new AppHttpException(400, "VALIDATION_ERROR", `Invalid download filename '${filename}'`);
      }
      throw new AppHttpException(502, "CHROME_UNAVAILABLE", `Failed to fetch download file: HTTP ${response.status}`);
    }

    const arrayBuf = await response.arrayBuffer();
    return {
      filename: response.headers.get("x-download-filename") ?? filename,
      buffer: Buffer.from(arrayBuf),
    };
  }

  async deleteDownloadFile(
    chromeId: string,
    filename: string,
    browserType = "chrome",
  ): Promise<{ deleted: true; filename: string }> {
    return this.request<{ deleted: true; filename: string }>(
      `/internal/chromes/${encodeURIComponent(chromeId)}/downloads/${encodeURIComponent(filename)}?browserType=${encodeURIComponent(browserType)}`,
      { method: "DELETE" },
      10_000,
    );
  }
}
