import net from "node:net";
import { SafeIdentifierSchema } from "@ai-browser/contracts";
import type { CdpClient } from "./cdp-client";
import { type ManagedDockerClient, ManagerError } from "./docker-client";
import {
  DEFAULT_BROWSER_TYPE,
  type ProfileVolumeManager,
  validateBrowserType,
  validateProfileId,
} from "./profile-volumes";

export const DEFAULT_CHROME_BASE_IMAGE = "ai-browser/chrome-base:dev";
export const DEFAULT_CHROME_SHM_SIZE_BYTES = 2 * 1024 * 1024 * 1024;
export const DEFAULT_CHROME_MEMORY_BYTES = 2 * 1024 * 1024 * 1024;
export const DEFAULT_CHROME_CPU_CORES = 2;
export const DEFAULT_CHROME_PIDS_LIMIT = 512;
export const DEFAULT_MAX_RUNNING_CHROMES = 20;
export const DEFAULT_BROWSERS_NETWORK = "ai-browser-browsers";

export function validateChromeId(chromeId: string): string {
  const parsed = SafeIdentifierSchema.safeParse(chromeId);
  if (!parsed.success) {
    throw new ManagerError(
      400,
      "VALIDATION_ERROR",
      `Invalid chromeId '${chromeId}': ${parsed.error.issues[0]?.message ?? "invalid format"}`,
    );
  }
  return parsed.data;
}

export function chromeContainerName(chromeId: string): string {
  return `ai-browser-chrome-${validateChromeId(chromeId)}`;
}

export interface ChromeLifecycleState {
  chromeId: string;
  profileId: string;
  browserType: string;
  containerId: string;
  containerName: string;
  status: "created" | "running" | "stopped" | "error";
  cdpHost: string;
  cdpPort: number;
  vncPort: number;
  webSocketDebuggerUrl?: string;
}

export interface ChromeLifecycleOptions {
  baseImage?: string;
  shmSizeBytes?: number;
  memoryBytes?: number;
  cpuCores?: number;
  pidsLimit?: number;
  maxRunningChromes?: number;
  browsersNetwork?: string;
  cdpReadyTimeoutMs?: number;
  chromeProxy?: string;
  chromeProxyBypass?: string;
}

export class ChromeLifecycleManager {
  private readonly baseImage: string;
  private readonly shmSizeBytes: number;
  private readonly memoryBytes: number;
  private readonly nanoCpus: number;
  private readonly pidsLimit: number;
  private readonly maxRunningChromes: number;
  private readonly browsersNetwork: string;
  private readonly cdpReadyTimeoutMs: number;
  private readonly chromeProxy: string;
  private readonly chromeProxyBypass: string;

  constructor(
    private readonly dockerClient: ManagedDockerClient,
    private readonly profileVolumes: ProfileVolumeManager,
    private readonly cdpClient: CdpClient,
    options: ChromeLifecycleOptions = {},
  ) {
    this.baseImage = options.baseImage ?? process.env.CHROME_BASE_IMAGE ?? DEFAULT_CHROME_BASE_IMAGE;
    this.shmSizeBytes =
      options.shmSizeBytes ??
      Number(process.env.CHROME_SHM_SIZE_BYTES ?? DEFAULT_CHROME_SHM_SIZE_BYTES);
    this.memoryBytes =
      options.memoryBytes ??
      Number(process.env.CHROME_MEMORY_BYTES ?? DEFAULT_CHROME_MEMORY_BYTES);
    const cpuCores =
      options.cpuCores ?? Number(process.env.CHROME_CPU_CORES ?? DEFAULT_CHROME_CPU_CORES);
    this.nanoCpus = cpuCores > 0 ? Math.round(cpuCores * 1_000_000_000) : 0;
    this.pidsLimit =
      options.pidsLimit ?? Number(process.env.CHROME_PIDS_LIMIT ?? DEFAULT_CHROME_PIDS_LIMIT);
    this.maxRunningChromes =
      options.maxRunningChromes ??
      Number(process.env.MAX_RUNNING_CHROMES ?? DEFAULT_MAX_RUNNING_CHROMES);
    this.browsersNetwork =
      options.browsersNetwork ?? process.env.CHROME_BROWSERS_NETWORK ?? DEFAULT_BROWSERS_NETWORK;
    this.cdpReadyTimeoutMs = options.cdpReadyTimeoutMs ?? 25_000;
    this.chromeProxy = (options.chromeProxy ?? process.env.CHROME_PROXY ?? "").trim();
    this.chromeProxyBypass = (
      options.chromeProxyBypass ??
      process.env.CHROME_PROXY_BYPASS ??
      "localhost,127.0.0.1,::1"
    ).trim();
  }

  private async assertRunningQuota(excludeContainerName?: string): Promise<void> {
    if (this.maxRunningChromes <= 0) return;
    const running = await this.dockerClient.listManagedContainers(false);
    const activeCount = running.filter((c) => c.name !== excludeContainerName).length;
    if (activeCount >= this.maxRunningChromes) {
      throw new ManagerError(
        429,
        "VALIDATION_ERROR",
        `Maximum running Chrome limit reached (${activeCount}/${this.maxRunningChromes})`,
      );
    }
  }

  async createChrome(input: {
    chromeId: string;
    profileId: string;
    browserType?: string;
    autoStart?: boolean;
    proxyUrl?: string | null;
    proxyBypass?: string | null;
  }): Promise<ChromeLifecycleState> {
    const safeChromeId = validateChromeId(input.chromeId);
    const safeProfileId = validateProfileId(input.profileId);
    const safeBrowserType = validateBrowserType(input.browserType);
    const containerName = chromeContainerName(safeChromeId);

    const existing = await this.dockerClient.inspectManagedContainer(containerName);
    if (existing) {
      throw new ManagerError(409, "VALIDATION_ERROR", `Chrome container '${containerName}' already exists`);
    }

    // Ensure profile directory exists under ./data/browsers/<browserType>/profiles/<profileId>
    // and is not referenced by another container
    const profileStorage = await this.profileVolumes.ensureProfileVolume(safeProfileId, safeBrowserType);
    const refs = await this.profileVolumes.findReferencingContainers(safeProfileId, {
      runningOnly: false,
      excludeContainerName: containerName,
      browserType: safeBrowserType,
    });
    if (refs.length > 0) {
      throw new ManagerError(
        409,
        "VALIDATION_ERROR",
        `Profile '${safeProfileId}' is already bound to container(s): ${refs.join(", ")}`,
      );
    }

    if (input.autoStart !== false) {
      await this.assertRunningQuota(containerName);
    }

    const downloadsStorage = await this.profileVolumes.ensureDownloadsDir(
      safeChromeId,
      safeBrowserType,
    );

    // Explicit proxyUrl (including null for Direct) overrides fallback process CHROME_PROXY
    const effectiveProxy =
      input.proxyUrl !== undefined ? (input.proxyUrl ?? "").trim() : this.chromeProxy;
    const effectiveBypass =
      input.proxyBypass !== undefined
        ? (input.proxyBypass ?? "").trim() || "localhost,127.0.0.1,::1"
        : this.chromeProxyBypass || "localhost,127.0.0.1,::1";

    const proxyEnv = effectiveProxy
      ? [
          `CHROME_PROXY=${effectiveProxy}`,
          `CHROME_PROXY_BYPASS=${effectiveBypass}`,
        ]
      : undefined;

    const containerId = await this.dockerClient.createManagedContainer({
      name: containerName,
      image: this.baseImage,
      labels: {
        "ai-browser.chromeId": safeChromeId,
        "ai-browser.profileId": safeProfileId,
        "ai-browser.browserType": safeBrowserType,
        "ai-browser.kind": safeBrowserType,
      },
      ...(proxyEnv
        ? {
            env: proxyEnv,
            extraHosts: ["host.docker.internal:host-gateway"],
          }
        : {}),
      binds: [
        `${profileStorage.hostPath}:/data/profile`,
        `${downloadsStorage.hostPath}:/data/downloads`,
      ],
      shmSizeBytes: this.shmSizeBytes,
      memoryBytes: this.memoryBytes,
      nanoCpus: this.nanoCpus,
      pidsLimit: this.pidsLimit,
      networkName: this.browsersNetwork,
    });

    if (input.autoStart !== false) {
      return this.startChrome(safeChromeId);
    }

    return {
      chromeId: safeChromeId,
      profileId: safeProfileId,
      browserType: safeBrowserType,
      containerId,
      containerName,
      status: "created",
      cdpHost: containerName,
      cdpPort: 9222,
      vncPort: 6080,
    };
  }

  async startChrome(chromeId: string): Promise<ChromeLifecycleState> {
    const safeChromeId = validateChromeId(chromeId);
    const containerName = chromeContainerName(safeChromeId);
    const summary = await this.dockerClient.inspectManagedContainer(containerName);
    if (!summary) {
      throw new ManagerError(404, "CHROME_UNAVAILABLE", `Chrome container '${containerName}' not found`);
    }

    const profileId = summary.labels["ai-browser.profileId"] ?? "";
    const browserType = summary.labels["ai-browser.browserType"] ?? DEFAULT_BROWSER_TYPE;
    if (profileId) {
      await this.profileVolumes.assertProfileNotRunning(profileId, containerName, browserType);
    }

    if (summary.state !== "running") {
      await this.assertRunningQuota(containerName);
      const handle = await this.dockerClient.getManagedContainerHandle(containerName);
      await handle.start();
    }

    const version = await this.cdpClient.waitForReady(
      containerName,
      9222,
      this.cdpReadyTimeoutMs,
    );

    return {
      chromeId: safeChromeId,
      profileId,
      browserType,
      containerId: summary.id,
      containerName,
      status: "running",
      cdpHost: containerName,
      cdpPort: 9222,
      vncPort: 6080,
      webSocketDebuggerUrl: version.webSocketDebuggerUrl,
    };
  }

  async stopChrome(chromeId: string): Promise<ChromeLifecycleState> {
    const safeChromeId = validateChromeId(chromeId);
    const containerName = chromeContainerName(safeChromeId);
    const summary = await this.dockerClient.inspectManagedContainer(containerName);
    if (!summary) {
      throw new ManagerError(404, "CHROME_UNAVAILABLE", `Chrome container '${containerName}' not found`);
    }

    if (summary.state === "running") {
      await this.cdpClient.gracefulCloseBrowser?.(containerName, 9222);
      const handle = await this.dockerClient.getManagedContainerHandle(containerName);
      await handle.stop({ t: 10 });
    }

    return {
      chromeId: safeChromeId,
      profileId: summary.labels["ai-browser.profileId"] ?? "",
      browserType: summary.labels["ai-browser.browserType"] ?? DEFAULT_BROWSER_TYPE,
      containerId: summary.id,
      containerName,
      status: "stopped",
      cdpHost: containerName,
      cdpPort: 9222,
      vncPort: 6080,
    };
  }

  async restartChrome(chromeId: string): Promise<ChromeLifecycleState> {
    const safeChromeId = validateChromeId(chromeId);
    const containerName = chromeContainerName(safeChromeId);
    const summary = await this.dockerClient.inspectManagedContainer(containerName);
    if (!summary) {
      throw new ManagerError(404, "CHROME_UNAVAILABLE", `Chrome container '${containerName}' not found`);
    }

    const profileId = summary.labels["ai-browser.profileId"] ?? "";
    const browserType = summary.labels["ai-browser.browserType"] ?? DEFAULT_BROWSER_TYPE;
    if (profileId) {
      await this.profileVolumes.assertProfileNotRunning(profileId, containerName, browserType);
    }

    if (summary.state === "running") {
      await this.cdpClient.gracefulCloseBrowser?.(containerName, 9222);
    }
    const handle = await this.dockerClient.getManagedContainerHandle(containerName);
    await handle.restart({ t: 10 });
    const version = await this.cdpClient.waitForReady(
      containerName,
      9222,
      this.cdpReadyTimeoutMs,
    );

    return {
      chromeId: safeChromeId,
      profileId,
      browserType,
      containerId: summary.id,
      containerName,
      status: "running",
      cdpHost: containerName,
      cdpPort: 9222,
      vncPort: 6080,
      webSocketDebuggerUrl: version.webSocketDebuggerUrl,
    };
  }

  async recreateChrome(input: {
    chromeId: string;
    profileId?: string;
    browserType?: string;
    autoStart?: boolean;
    proxyUrl?: string | null;
    proxyBypass?: string | null;
  }): Promise<ChromeLifecycleState> {
    const safeChromeId = validateChromeId(input.chromeId);
    const containerName = chromeContainerName(safeChromeId);
    const summary = await this.dockerClient.inspectManagedContainer(containerName);
    if (!summary) {
      if (!input.profileId) {
        throw new ManagerError(404, "CHROME_UNAVAILABLE", `Chrome container '${containerName}' not found`);
      }
      return this.createChrome({
        chromeId: safeChromeId,
        profileId: input.profileId,
        browserType: input.browserType,
        autoStart: input.autoStart ?? false,
        proxyUrl: input.proxyUrl,
        proxyBypass: input.proxyBypass,
      });
    }

    const profileId = summary.labels["ai-browser.profileId"] || input.profileId || "";
    const browserType = summary.labels["ai-browser.browserType"] || input.browserType || DEFAULT_BROWSER_TYPE;
    const wasRunning = summary.state === "running";
    const handle = await this.dockerClient.getManagedContainerHandle(containerName);
    if (wasRunning) {
      await this.cdpClient.gracefulCloseBrowser?.(containerName, 9222);
      await handle.stop({ t: 10 }).catch(() => {});
    }
    await handle.remove({ force: true, v: false });

    return this.createChrome({
      chromeId: safeChromeId,
      profileId,
      browserType,
      autoStart: input.autoStart ?? wasRunning,
      proxyUrl: input.proxyUrl,
      proxyBypass: input.proxyBypass,
    });
  }

  /** Probes TCP reachability of a proxy endpoint from inside the container network. */
  async testProxyConnectivity(
    host: string,
    port: number,
    timeoutMs = 3_000,
  ): Promise<{
    ok: boolean;
    host: string;
    port: number;
    latencyMs: number;
    message: string;
    testedAt: string;
  }> {
    const started = Date.now();
    const cleanHost = host.trim();
    return new Promise((resolve) => {
      const socket = net.createConnection({ host: cleanHost, port });
      let settled = false;
      const done = (ok: boolean, message: string) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve({
          ok,
          host: cleanHost,
          port,
          latencyMs: Date.now() - started,
          message,
          testedAt: new Date().toISOString(),
        });
      };

      const timer = setTimeout(() => {
        done(false, `TCP connect to ${cleanHost}:${port} timed out after ${timeoutMs}ms`);
      }, timeoutMs);

      socket.once("connect", () => {
        clearTimeout(timer);
        done(true, `TCP reachable at ${cleanHost}:${port}`);
      });
      socket.once("error", (err) => {
        clearTimeout(timer);
        done(false, `TCP connect failed (${cleanHost}:${port}): ${err.message}`);
      });
    });
  }

  async deleteChrome(chromeId: string): Promise<{ deleted: true; chromeId: string; preservedProfileId: string }> {
    const safeChromeId = validateChromeId(chromeId);
    const containerName = chromeContainerName(safeChromeId);
    const summary = await this.dockerClient.inspectManagedContainer(containerName);
    if (!summary) {
      return { deleted: true, chromeId: safeChromeId, preservedProfileId: "" };
    }

    const profileId = summary.labels["ai-browser.profileId"] ?? "";
    const browserType = summary.labels["ai-browser.browserType"] ?? DEFAULT_BROWSER_TYPE;
    const handle = await this.dockerClient.getManagedContainerHandle(containerName);
    if (summary.state === "running") {
      await this.cdpClient.gracefulCloseBrowser?.(containerName, 9222);
      await handle.stop({ t: 5 }).catch(() => {});
    }
    await handle.remove({ force: true, v: false });

    // Remove empty downloads dir to avoid clutter while preserving downloaded files and Profile dir (ADR-011)
    await this.profileVolumes.cleanupEmptyDownloadsDir(safeChromeId, browserType).catch(() => {});

    return { deleted: true, chromeId: safeChromeId, preservedProfileId: profileId };
  }

  async getStatus(chromeId: string): Promise<ChromeLifecycleState> {
    const safeChromeId = validateChromeId(chromeId);
    const containerName = chromeContainerName(safeChromeId);
    const summary = await this.dockerClient.inspectManagedContainer(containerName);
    if (!summary) {
      throw new ManagerError(404, "CHROME_UNAVAILABLE", `Chrome container '${containerName}' not found`);
    }

    let wsUrl: string | undefined;
    const isRunning = summary.state === "running";
    if (isRunning) {
      try {
        const ver = await this.cdpClient.getVersion(containerName, 9222);
        wsUrl = ver.webSocketDebuggerUrl;
      } catch {
        // Container may still be starting or unhealthy
      }
    }

    return {
      chromeId: safeChromeId,
      profileId: summary.labels["ai-browser.profileId"] ?? "",
      browserType: summary.labels["ai-browser.browserType"] ?? DEFAULT_BROWSER_TYPE,
      containerId: summary.id,
      containerName,
      status: isRunning ? "running" : summary.status === "created" ? "created" : "stopped",
      cdpHost: containerName,
      cdpPort: 9222,
      vncPort: 6080,
      ...(wsUrl ? { webSocketDebuggerUrl: wsUrl } : {}),
    };
  }
}
