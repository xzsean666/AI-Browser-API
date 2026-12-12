import fs from "node:fs";
import path from "node:path";
import { BrowserTypeSchema, SafeIdentifierSchema } from "@ai-browser/contracts";
import { type ManagedDockerClient, ManagerError } from "./docker-client";

export const DEFAULT_BROWSER_TYPE = "chrome";

export function validateProfileId(profileId: string): string {
  const parsed = SafeIdentifierSchema.safeParse(profileId);
  if (!parsed.success) {
    throw new ManagerError(
      400,
      "VALIDATION_ERROR",
      `Invalid profileId '${profileId}': ${parsed.error.issues[0]?.message ?? "invalid format"}`,
    );
  }
  return parsed.data;
}

export function validateBrowserType(browserType?: string): string {
  const candidate = (browserType ?? DEFAULT_BROWSER_TYPE).trim() || DEFAULT_BROWSER_TYPE;
  const parsed = BrowserTypeSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new ManagerError(
      400,
      "VALIDATION_ERROR",
      `Invalid browserType '${candidate}': ${parsed.error.issues[0]?.message ?? "invalid format"}`,
    );
  }
  return parsed.data;
}

export function validateDownloadFilename(filename: string): string {
  const trimmed = filename.trim();
  if (
    !trimmed ||
    trimmed.length > 255 ||
    trimmed.startsWith(".") ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0") ||
    trimmed.includes("..")
  ) {
    throw new ManagerError(400, "VALIDATION_ERROR", `Invalid download filename '${filename}'`);
  }
  return trimmed;
}

export function profileVolumeName(profileId: string): string {
  const safeId = validateProfileId(profileId);
  return `ai-browser-profile-${safeId}`;
}

export function profileRelativeStoragePath(
  profileId: string,
  browserType: string = DEFAULT_BROWSER_TYPE,
): string {
  const safeId = validateProfileId(profileId);
  const safeType = validateBrowserType(browserType);
  return `./data/browsers/${safeType}/profiles/${safeId}`;
}

export function downloadsRelativeStoragePath(
  instanceId: string,
  browserType: string = DEFAULT_BROWSER_TYPE,
): string {
  const safeId = validateProfileId(instanceId);
  const safeType = validateBrowserType(browserType);
  return `./data/browsers/${safeType}/downloads/${safeId}`;
}

export interface ProfileStorageOptions {
  dataDir?: string;
  hostDataDir?: string;
}

export interface EnsuredProfileStorage {
  profileId: string;
  browserType: string;
  volumeName: string;
  storagePath: string;
  hostPath: string;
  containerPath: string;
}

export interface EnsuredDownloadsStorage {
  instanceId: string;
  browserType: string;
  storagePath: string;
  hostPath: string;
  containerPath: string;
}

function resolveSafeSubpath(baseDir: string, ...segments: string[]): string {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, ...segments);
  const prefix = normalizedBase.endsWith(path.sep) ? normalizedBase : `${normalizedBase}${path.sep}`;
  if (!resolved.startsWith(prefix)) {
    throw new ManagerError(400, "VALIDATION_ERROR", "Resolved storage path escapes data root");
  }
  return resolved;
}

export class ProfileVolumeManager {
  readonly dataDir: string;
  private readonly explicitHostDataDir?: string;
  private cachedHostDataDir?: string;

  constructor(
    private readonly dockerClient: ManagedDockerClient,
    options: ProfileStorageOptions = {},
  ) {
    const rawDataDir = options.dataDir ?? process.env.DATA_DIR ?? "./data";
    this.dataDir = path.resolve(rawDataDir);
    const rawHostDataDir = options.hostDataDir ?? process.env.HOST_DATA_DIR;
    this.explicitHostDataDir =
      rawHostDataDir && rawHostDataDir.trim().length > 0
        ? path.resolve(rawHostDataDir.trim())
        : undefined;
  }

  async resolveHostDataDir(): Promise<string> {
    if (this.cachedHostDataDir) {
      return this.cachedHostDataDir;
    }
    if (this.explicitHostDataDir) {
      this.cachedHostDataDir = this.explicitHostDataDir;
      return this.cachedHostDataDir;
    }

    const detected = await this.dockerClient.resolveSelfBindSource([
      this.dataDir,
      "/app/data",
      "/data",
    ]);
    this.cachedHostDataDir = detected ? path.resolve(detected) : this.dataDir;
    return this.cachedHostDataDir;
  }

  async ensureProfileVolume(
    profileId: string,
    browserType: string = DEFAULT_BROWSER_TYPE,
  ): Promise<EnsuredProfileStorage> {
    const safeId = validateProfileId(profileId);
    const safeType = validateBrowserType(browserType);
    const relPath = profileRelativeStoragePath(safeId, safeType);

    const containerPath = resolveSafeSubpath(this.dataDir, "browsers", safeType, "profiles", safeId);
    await fs.promises.mkdir(containerPath, { recursive: true });

    const hostDataDir = await this.resolveHostDataDir();
    const hostPath = resolveSafeSubpath(hostDataDir, "browsers", safeType, "profiles", safeId);

    return {
      profileId: safeId,
      browserType: safeType,
      volumeName: relPath,
      storagePath: relPath,
      hostPath,
      containerPath,
    };
  }

  async ensureDownloadsDir(
    instanceId: string,
    browserType: string = DEFAULT_BROWSER_TYPE,
  ): Promise<EnsuredDownloadsStorage> {
    const safeId = validateProfileId(instanceId);
    const safeType = validateBrowserType(browserType);
    const relPath = downloadsRelativeStoragePath(safeId, safeType);

    const containerPath = resolveSafeSubpath(this.dataDir, "browsers", safeType, "downloads", safeId);
    await fs.promises.mkdir(containerPath, { recursive: true });

    const hostDataDir = await this.resolveHostDataDir();
    const hostPath = resolveSafeSubpath(hostDataDir, "browsers", safeType, "downloads", safeId);

    return {
      instanceId: safeId,
      browserType: safeType,
      storagePath: relPath,
      hostPath,
      containerPath,
    };
  }

  async cleanupEmptyDownloadsDir(
    instanceId: string,
    browserType: string = DEFAULT_BROWSER_TYPE,
  ): Promise<boolean> {
    const safeId = validateProfileId(instanceId);
    const safeType = validateBrowserType(browserType);
    const containerPath = resolveSafeSubpath(this.dataDir, "browsers", safeType, "downloads", safeId);
    try {
      const entries = await fs.promises.readdir(containerPath);
      if (entries.length === 0) {
        await fs.promises.rmdir(containerPath);
        return true;
      }
    return false;
    } catch {
      return false;
    }
  }

  async listDownloads(
    instanceId: string,
    browserType: string = DEFAULT_BROWSER_TYPE,
  ): Promise<Array<{ filename: string; sizeBytes: number; modifiedAt: string }>> {
    const safeId = validateProfileId(instanceId);
    const safeType = validateBrowserType(browserType);
    const dirPath = resolveSafeSubpath(this.dataDir, "browsers", safeType, "downloads", safeId);
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    } catch {
      return [];
    }

    const files: Array<{ filename: string; sizeBytes: number; modifiedAt: string; mtimeMs: number }> = [];
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith(".")) continue;
      const filePath = resolveSafeSubpath(dirPath, entry.name);
      try {
        const st = await fs.promises.lstat(filePath);
        if (!st.isFile() || st.isSymbolicLink()) continue;
        files.push({
          filename: entry.name,
          sizeBytes: st.size,
          modifiedAt: st.mtime.toISOString(),
          mtimeMs: st.mtimeMs,
        });
      } catch {
        // Ignore files vanishing mid-scan
      }
    }

    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return files.map(({ filename, sizeBytes, modifiedAt }) => ({ filename, sizeBytes, modifiedAt }));
  }

  async readDownloadFile(
    instanceId: string,
    filename: string,
    browserType: string = DEFAULT_BROWSER_TYPE,
  ): Promise<{ filename: string; sizeBytes: number; buffer: Buffer }> {
    const safeId = validateProfileId(instanceId);
    const safeType = validateBrowserType(browserType);
    const safeFile = validateDownloadFilename(filename);
    const dirPath = resolveSafeSubpath(this.dataDir, "browsers", safeType, "downloads", safeId);
    const filePath = resolveSafeSubpath(dirPath, safeFile);

    let st: fs.Stats;
    try {
      st = await fs.promises.lstat(filePath);
    } catch {
      throw new ManagerError(404, "ELEMENT_NOT_FOUND", `Download file '${safeFile}' not found`);
    }
    if (!st.isFile() || st.isSymbolicLink()) {
      throw new ManagerError(400, "VALIDATION_ERROR", `Refusing non-regular file '${safeFile}'`);
    }

    const buffer = await fs.promises.readFile(filePath);
    return { filename: safeFile, sizeBytes: buffer.length, buffer };
  }

  async deleteDownloadFile(
    instanceId: string,
    filename: string,
    browserType: string = DEFAULT_BROWSER_TYPE,
  ): Promise<{ deleted: true; filename: string }> {
    const safeId = validateProfileId(instanceId);
    const safeType = validateBrowserType(browserType);
    const safeFile = validateDownloadFilename(filename);
    const dirPath = resolveSafeSubpath(this.dataDir, "browsers", safeType, "downloads", safeId);
    const filePath = resolveSafeSubpath(dirPath, safeFile);

    let st: fs.Stats;
    try {
      st = await fs.promises.lstat(filePath);
    } catch {
      throw new ManagerError(404, "ELEMENT_NOT_FOUND", `Download file '${safeFile}' not found`);
    }
    if (!st.isFile() || st.isSymbolicLink()) {
      throw new ManagerError(400, "VALIDATION_ERROR", `Refusing non-regular file '${safeFile}'`);
    }

    await fs.promises.unlink(filePath);
    return { deleted: true, filename: safeFile };
  }

  async findReferencingContainers(
    profileId: string,
    options: { runningOnly?: boolean; excludeContainerName?: string; browserType?: string } = {},
  ): Promise<string[]> {
    const safeId = validateProfileId(profileId);
    const safeType = validateBrowserType(options.browserType);
    const legacyVolName = profileVolumeName(safeId);
    const hostDataDir = await this.resolveHostDataDir();
    const hostProfilePath = resolveSafeSubpath(
      hostDataDir,
      "browsers",
      safeType,
      "profiles",
      safeId,
    );
    const containers = await this.dockerClient.listManagedContainers(!options.runningOnly);

    const refs: string[] = [];
    for (const c of containers) {
      if (options.excludeContainerName && c.name === options.excludeContainerName) {
        continue;
      }
      const usesBind = c.mounts.some(
        (m) =>
          (m.source && path.posix.normalize(m.source) === path.posix.normalize(hostProfilePath)) ||
          m.name === legacyVolName,
      );
      const labelType = c.labels["ai-browser.browserType"];
      const typeMatches = !options.browserType || !labelType || labelType === safeType;
      const usesLabel = c.labels["ai-browser.profileId"] === safeId && typeMatches;
      if (usesBind || usesLabel) {
        refs.push(c.name || c.id);
      }
    }
    return refs;
  }

  async assertProfileNotRunning(
    profileId: string,
    excludeContainerName?: string,
    browserType?: string,
  ): Promise<void> {
    const runningRefs = await this.findReferencingContainers(profileId, {
      runningOnly: true,
      excludeContainerName,
      browserType,
    });
    if (runningRefs.length > 0) {
      throw new ManagerError(
        409,
        "VALIDATION_ERROR",
        `Profile '${profileId}' is currently mounted by running container(s): ${runningRefs.join(", ")}`,
      );
    }
  }

  async deleteProfileVolume(
    profileId: string,
    browserType: string = DEFAULT_BROWSER_TYPE,
  ): Promise<{ deleted: true; volumeName: string; storagePath: string }> {
    const safeId = validateProfileId(profileId);
    const safeType = validateBrowserType(browserType);
    const relPath = profileRelativeStoragePath(safeId, safeType);

    const refs = await this.findReferencingContainers(safeId, {
      runningOnly: false,
      browserType: safeType,
    });
    if (refs.length > 0) {
      throw new ManagerError(
        409,
        "VALIDATION_ERROR",
        `Cannot delete profile storage '${relPath}'; referenced by container(s): ${refs.join(", ")}`,
      );
    }

    const containerPath = resolveSafeSubpath(this.dataDir, "browsers", safeType, "profiles", safeId);
    await fs.promises.rm(containerPath, { recursive: true, force: true });

    // Best-effort cleanup if a legacy Docker Named Volume existed prior to ./data migration
    await this.dockerClient.removeManagedVolume(profileVolumeName(safeId)).catch(() => {});
    return { deleted: true, volumeName: relPath, storagePath: relPath };
  }
}
