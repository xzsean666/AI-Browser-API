import os from "node:os";
import Docker from "dockerode";

export const MANAGED_LABEL_KEY = "ai-browser.managed";
export const MANAGED_LABEL_VALUE = "true";
export const MANAGED_LABEL_FILTER = `${MANAGED_LABEL_KEY}=${MANAGED_LABEL_VALUE}`;

export class ManagerError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = "ManagerError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface ManagedContainerSummary {
  id: string;
  name: string;
  state: string;
  status: string;
  labels: Record<string, string>;
  mounts: Array<{ type?: string; name?: string; source?: string; destination?: string }>;
  networks: string[];
}

export interface ManagedVolumeSummary {
  name: string;
  labels: Record<string, string>;
  mountpoint: string;
}

export interface DockerContainerOps {
  inspect(): Promise<{
    Id: string;
    Name: string;
    State: { Running: boolean; Status: string; Pid?: number };
    Config: { Labels?: Record<string, string> };
    Mounts?: Array<{ Type?: string; Name?: string; Source?: string; Destination?: string }>;
    NetworkSettings?: { Networks?: Record<string, unknown> };
  }>;
  start(): Promise<unknown>;
  stop(opts?: { t?: number }): Promise<unknown>;
  restart(opts?: { t?: number }): Promise<unknown>;
  remove(opts?: { force?: boolean; v?: boolean }): Promise<unknown>;
}

export interface DockerVolumeOps {
  inspect(): Promise<{ Name: string; Labels?: Record<string, string>; Mountpoint?: string }>;
  remove(opts?: { force?: boolean }): Promise<unknown>;
}

export interface DockerLike {
  ping(): Promise<unknown>;
  listContainers(opts?: {
    all?: boolean;
    filters?: Record<string, string[]>;
  }): Promise<
    Array<{
      Id: string;
      Names?: string[];
      State?: string;
      Status?: string;
      Labels?: Record<string, string>;
      Mounts?: Array<{ Type?: string; Name?: string; Source?: string; Destination?: string }>;
      NetworkSettings?: { Networks?: Record<string, unknown> };
    }>
  >;
  createContainer(opts: Record<string, unknown>): Promise<DockerContainerOps>;
  getContainer(idOrName: string): DockerContainerOps;
  listVolumes(opts?: {
    filters?: Record<string, string[]>;
  }): Promise<{
    Volumes?: Array<{ Name: string; Labels?: Record<string, string>; Mountpoint?: string }>;
  }>;
  createVolume(opts: Record<string, unknown>): Promise<unknown>;
  getVolume(name: string): DockerVolumeOps;
}

export function parseDockerHost(dockerHost?: string): Docker.DockerOptions {
  const raw = (dockerHost ?? process.env.DOCKER_HOST ?? "tcp://docker-socket-proxy:2375").trim();
  if (raw.startsWith("unix://")) {
    return { socketPath: raw.slice("unix://".length) };
  }
  if (raw.startsWith("/")) {
    return { socketPath: raw };
  }
  const normalized = raw.startsWith("tcp://") ? `http://${raw.slice("tcp://".length)}` : raw;
  const parsed = new URL(normalized);
  return {
    protocol: parsed.protocol === "https:" ? "https" : "http",
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 2375,
  };
}

export function isManagedLabels(labels: Record<string, string> | undefined | null): boolean {
  return labels?.[MANAGED_LABEL_KEY] === MANAGED_LABEL_VALUE;
}

export class ManagedDockerClient {
  readonly docker: DockerLike;

  constructor(docker?: DockerLike) {
    this.docker = docker ?? (new Docker(parseDockerHost()) as unknown as DockerLike);
  }

  async ping(): Promise<boolean> {
    try {
      await this.docker.ping();
      return true;
    } catch {
      return false;
    }
  }

  async listManagedContainers(all = true): Promise<ManagedContainerSummary[]> {
    const raw = await this.docker.listContainers({
      all,
      filters: { label: [MANAGED_LABEL_FILTER] },
    });
    return raw
      .filter((c) => isManagedLabels(c.Labels))
      .map((c) => ({
        id: c.Id,
        name: (c.Names?.[0] ?? "").replace(/^\//, ""),
        state: c.State ?? "unknown",
        status: c.Status ?? "unknown",
        labels: c.Labels ?? {},
        mounts: (c.Mounts ?? []).map((m) => ({
          type: m.Type,
          name: m.Name,
          source: m.Source,
          destination: m.Destination,
        })),
        networks: Object.keys(c.NetworkSettings?.Networks ?? {}),
      }));
  }

  async resolveSelfBindSource(destinations: string[], selfId?: string): Promise<string | null> {
    const containerRef = (selfId ?? process.env.HOSTNAME ?? os.hostname()).trim();
    if (!containerRef) return null;
    try {
      const info = await this.docker.getContainer(containerRef).inspect();
      const mounts = info.Mounts ?? [];
      for (const dest of destinations) {
        const match = mounts.find(
          (m) => m.Type === "bind" && m.Destination === dest && typeof m.Source === "string" && m.Source.length > 0,
        );
        if (match?.Source) {
          return match.Source;
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  async inspectManagedContainer(idOrName: string): Promise<ManagedContainerSummary | null> {
    try {
      const container = this.docker.getContainer(idOrName);
      const info = await container.inspect();
      if (!isManagedLabels(info.Config?.Labels)) {
        throw new ManagerError(
          403,
          "PERMISSION_DENIED",
          `Refusing to access unmanaged container '${idOrName}'`,
        );
      }
      return {
        id: info.Id,
        name: info.Name.replace(/^\//, ""),
        state: info.State?.Running ? "running" : (info.State?.Status ?? "stopped"),
        status: info.State?.Status ?? "unknown",
        labels: info.Config?.Labels ?? {},
        mounts: (info.Mounts ?? []).map((m) => ({
          type: m.Type,
          name: m.Name,
          source: m.Source,
          destination: m.Destination,
        })),
        networks: Object.keys(info.NetworkSettings?.Networks ?? {}),
      };
    } catch (err) {
      if (err instanceof ManagerError) throw err;
      const status = (err as { statusCode?: number })?.statusCode;
      if (status === 404) return null;
      throw err;
    }
  }

  async getManagedContainerHandle(idOrName: string): Promise<DockerContainerOps> {
    const summary = await this.inspectManagedContainer(idOrName);
    if (!summary) {
      throw new ManagerError(404, "CHROME_UNAVAILABLE", `Managed container '${idOrName}' not found`);
    }
    return this.docker.getContainer(summary.id);
  }

  async createManagedContainer(options: {
    name: string;
    image: string;
    labels: Record<string, string>;
    env?: string[];
    binds: string[];
    shmSizeBytes: number;
    networkName: string;
    memoryBytes?: number;
    nanoCpus?: number;
    pidsLimit?: number;
    restartPolicy?: { Name: string; MaximumRetryCount?: number };
  }): Promise<string> {
    const labels: Record<string, string> = {
      ...options.labels,
      [MANAGED_LABEL_KEY]: MANAGED_LABEL_VALUE,
    };

    const hostConfig: Record<string, unknown> = {
      Binds: options.binds,
      ShmSize: options.shmSizeBytes,
      NetworkMode: options.networkName,
      RestartPolicy: options.restartPolicy ?? { Name: "on-failure", MaximumRetryCount: 3 },
      LogConfig: {
        Type: "json-file",
        Config: {
          "max-size": "20m",
          "max-file": "3",
        },
      },
    };
    if (options.memoryBytes && options.memoryBytes > 0) {
      hostConfig.Memory = options.memoryBytes;
      hostConfig.MemorySwap = options.memoryBytes;
    }
    if (options.nanoCpus && options.nanoCpus > 0) {
      hostConfig.NanoCpus = options.nanoCpus;
    }
    if (options.pidsLimit && options.pidsLimit > 0) {
      hostConfig.PidsLimit = options.pidsLimit;
    }

    const created = await this.docker.createContainer({
      name: options.name,
      Image: options.image,
      Env: options.env,
      Labels: labels,
      HostConfig: hostConfig,
    });
    const info = await created.inspect();
    return info.Id;
  }

  async listManagedVolumes(): Promise<ManagedVolumeSummary[]> {
    const res = await this.docker.listVolumes({
      filters: { label: [MANAGED_LABEL_FILTER] },
    });
    return (res.Volumes ?? [])
      .filter((v) => isManagedLabels(v.Labels))
      .map((v) => ({
        name: v.Name,
        labels: v.Labels ?? {},
        mountpoint: v.Mountpoint ?? "",
      }));
  }

  async inspectManagedVolume(volumeName: string): Promise<ManagedVolumeSummary | null> {
    try {
      const vol = this.docker.getVolume(volumeName);
      const info = await vol.inspect();
      if (!isManagedLabels(info.Labels)) {
        throw new ManagerError(
          403,
          "PERMISSION_DENIED",
          `Refusing to access unmanaged volume '${volumeName}'`,
        );
      }
      return {
        name: info.Name,
        labels: info.Labels ?? {},
        mountpoint: info.Mountpoint ?? "",
      };
    } catch (err) {
      if (err instanceof ManagerError) throw err;
      const status = (err as { statusCode?: number })?.statusCode;
      if (status === 404) return null;
      throw err;
    }
  }

  async ensureManagedVolume(
    volumeName: string,
    extraLabels: Record<string, string>,
  ): Promise<ManagedVolumeSummary> {
    const existing = await this.inspectManagedVolume(volumeName);
    if (existing) return existing;

    await this.docker.createVolume({
      Name: volumeName,
      Labels: {
        ...extraLabels,
        [MANAGED_LABEL_KEY]: MANAGED_LABEL_VALUE,
      },
    });

    const created = await this.inspectManagedVolume(volumeName);
    if (!created) {
      throw new ManagerError(500, "UNKNOWN_ERROR", `Failed to inspect created volume '${volumeName}'`);
    }
    return created;
  }

  async removeManagedVolume(volumeName: string): Promise<void> {
    const existing = await this.inspectManagedVolume(volumeName);
    if (!existing) return;
    await this.docker.getVolume(volumeName).remove();
  }
}
