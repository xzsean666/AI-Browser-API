import crypto from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  ChromeDtoSchema,
  type ChromeControlMode,
  type ChromeDownloadFile,
  type ChromeDto,
  type CreateChromeInput,
  type CreateTabInput,
  type TabDto,
} from "@ai-browser/contracts";
import { BrowserManagerClient } from "../browser-manager/browser-manager.client";
import { AppHttpException } from "../common/http-exception.filter";
import { KvdbService } from "../kvdb/kvdb.service";
import type { ChromeRecordKeys, ChromeRecordValue } from "../kvdb/schemas";
import { ProfilesService } from "../profiles/profiles.service";

@Injectable()
export class ChromesService {
  constructor(
    @Inject(KvdbService) private readonly kvdb: KvdbService,
    @Inject(BrowserManagerClient) private readonly browserManager: BrowserManagerClient,
    @Inject(ProfilesService) private readonly profilesService: ProfilesService,
  ) {}

  toDto(rec: ChromeRecordValue): ChromeDto {
    return ChromeDtoSchema.parse({
      id: rec.id,
      name: rec.name,
      browserType: rec.browserType ?? "chrome",
      profileId: rec.profileId,
      containerId: rec.containerId,
      containerName: rec.containerName,
      status: rec.status,
      controlMode: rec.controlMode,
      cdpHost: rec.cdpHost,
      cdpPort: rec.cdpPort,
      vncPort: rec.vncPort,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
    });
  }

  async createChrome(input: CreateChromeInput): Promise<ChromeDto> {
    const id = input.id ?? `chr_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const existing = await this.kvdb.chromes.get(id);
    if (existing) {
      throw new AppHttpException(409, "VALIDATION_ERROR", `Chrome '${id}' already exists`);
    }

    let profileId: string;
    let browserType = input.browserType ?? "chrome";
    let createdNewProfile = false;

    if (input.profileMode === "existing") {
      if (!input.profileId) {
        throw new AppHttpException(400, "VALIDATION_ERROR", "profileId is required");
      }
      const profile = await this.profilesService.getProfile(input.profileId);
      const profileBrowserType = profile.browserType ?? "chrome";
      if (input.browserType && input.browserType !== profileBrowserType) {
        throw new AppHttpException(
          409,
          "VALIDATION_ERROR",
          `Profile '${input.profileId}' is for browserType '${profileBrowserType}', not '${input.browserType}'`,
        );
      }
      browserType = profileBrowserType;
      const bound = await this.kvdb.chromes.getBy("profileId", input.profileId);
      if (profile.boundChromeId || bound) {
        throw new AppHttpException(
          409,
          "VALIDATION_ERROR",
          `Profile '${input.profileId}' is already bound to another Chrome`,
        );
      }
      profileId = input.profileId;
    } else {
      const createdProf = await this.profilesService.createProfile({
        name: input.profileName ?? `${input.name} Profile`,
        browserType,
      });
      profileId = createdProf.id;
      createdNewProfile = true;
    }

    const containerName = `ai-browser-chrome-${id}`;
    const now = new Date().toISOString();
    const nowMs = Date.now();

    const record: ChromeRecordValue = {
      id,
      name: input.name,
      browserType,
      profileId,
      containerId: null,
      containerName,
      status: "created",
      controlMode: "idle",
      cdpHost: containerName,
      cdpPort: 9222,
      vncPort: 6080,
      createdAt: now,
      updatedAt: now,
    };

    const keys: ChromeRecordKeys = {
      name: record.name,
      profileId,
      containerName,
      status: record.status,
      controlMode: record.controlMode,
      createdAtMs: nowMs,
    };

    await this.profilesService.bindChrome(profileId, id);
    await this.kvdb.chromes.set(id, record, { keys });

    try {
      const bmState = await this.browserManager.createChrome({
        chromeId: id,
        profileId,
        browserType,
        autoStart: input.autoStart ?? true,
      });

      const updated: ChromeRecordValue = {
        ...record,
        containerId: bmState.containerId,
        containerName: bmState.containerName,
        status: bmState.status,
        cdpHost: bmState.cdpHost,
        cdpPort: bmState.cdpPort,
        vncPort: bmState.vncPort,
        updatedAt: new Date().toISOString(),
      };
      await this.kvdb.chromes.set(id, updated, {
        keys: { ...keys, status: updated.status },
      });
      return this.toDto(updated);
    } catch (err) {
      await this.kvdb.chromes.delete(id).catch(() => {});
      await this.profilesService.unbindChrome(profileId).catch(() => {});
      if (createdNewProfile) {
        await this.profilesService.deleteProfile(profileId).catch(() => {});
      }
      throw err;
    }
  }

  async listChromes(): Promise<ChromeDto[]> {
    const records = await this.kvdb.chromes.findRecords({
      sort: [{ path: "createdAtMs", direction: "asc" }],
    });
    return records.map((r) => this.toDto(r.value));
  }

  async getChrome(id: string): Promise<ChromeDto> {
    const rec = await this.kvdb.chromes.get(id);
    if (!rec) {
      throw new AppHttpException(404, "CHROME_UNAVAILABLE", `Chrome '${id}' not found`);
    }
    return this.toDto(rec);
  }

  async getChromeRecord(id: string): Promise<ChromeRecordValue> {
    const rec = await this.kvdb.chromes.get(id);
    if (!rec) {
      throw new AppHttpException(404, "CHROME_UNAVAILABLE", `Chrome '${id}' not found`);
    }
    return rec;
  }

  /** Synchronizes persisted Chrome container statuses against live browser-manager state. */
  async reconcileChromeStatuses(): Promise<number> {
    const records = await this.kvdb.chromes.findRecords();
    let updatedCount = 0;

    for (const rec of records) {
      try {
        const bmState = await this.browserManager.getChromeStatus(rec.value.id);
        const nextStatus = bmState.status;
        const nextControlMode =
          nextStatus !== "running" && rec.value.controlMode === "ai_busy"
            ? "idle"
            : rec.value.controlMode;

        if (nextStatus !== rec.value.status || nextControlMode !== rec.value.controlMode) {
          const updated: ChromeRecordValue = {
            ...rec.value,
            status: nextStatus,
            controlMode: nextControlMode,
            cdpHost: bmState.cdpHost,
            cdpPort: bmState.cdpPort,
            vncPort: bmState.vncPort,
            updatedAt: new Date().toISOString(),
          };
          await this.kvdb.chromes.set(rec.value.id, updated, {
            keys: {
              name: updated.name,
              profileId: updated.profileId,
              containerName: updated.containerName,
              status: updated.status,
              controlMode: updated.controlMode,
              createdAtMs: Number(rec.columns.createdAtMs ?? Date.now()),
            },
          });
          updatedCount += 1;
        }
      } catch {
        // Ignore transient browser-manager unavailability or missing containers during reconciliation
      }
    }

    return updatedCount;
  }

  async startChrome(id: string): Promise<ChromeDto> {
    const rec = await this.kvdb.chromes.getRecord(id);
    if (!rec) {
      throw new AppHttpException(404, "CHROME_UNAVAILABLE", `Chrome '${id}' not found`);
    }

    const bmState = await this.browserManager.startChrome(id);
    const updated: ChromeRecordValue = {
      ...rec.value,
      containerId: bmState.containerId,
      status: bmState.status,
      cdpHost: bmState.cdpHost,
      cdpPort: bmState.cdpPort,
      vncPort: bmState.vncPort,
      updatedAt: new Date().toISOString(),
    };
    await this.kvdb.chromes.set(id, updated, {
      keys: {
        name: updated.name,
        profileId: updated.profileId,
        containerName: updated.containerName,
        status: updated.status,
        controlMode: updated.controlMode,
        createdAtMs: Number(rec.columns.createdAtMs ?? Date.now()),
      },
    });
    return this.toDto(updated);
  }

  async stopChrome(id: string): Promise<ChromeDto> {
    const rec = await this.kvdb.chromes.getRecord(id);
    if (!rec) {
      throw new AppHttpException(404, "CHROME_UNAVAILABLE", `Chrome '${id}' not found`);
    }

    const bmState = await this.browserManager.stopChrome(id);
    const nextControlMode = rec.value.controlMode === "ai_busy" ? "idle" : rec.value.controlMode;
    const updated: ChromeRecordValue = {
      ...rec.value,
      status: bmState.status,
      controlMode: nextControlMode,
      updatedAt: new Date().toISOString(),
    };
    await this.kvdb.chromes.set(id, updated, {
      keys: {
        name: updated.name,
        profileId: updated.profileId,
        containerName: updated.containerName,
        status: updated.status,
        controlMode: updated.controlMode,
        createdAtMs: Number(rec.columns.createdAtMs ?? Date.now()),
      },
    });
    return this.toDto(updated);
  }

  async restartChrome(id: string): Promise<ChromeDto> {
    const rec = await this.kvdb.chromes.getRecord(id);
    if (!rec) {
      throw new AppHttpException(404, "CHROME_UNAVAILABLE", `Chrome '${id}' not found`);
    }

    const bmState = await this.browserManager.restartChrome(id);
    const nextControlMode = rec.value.controlMode === "ai_busy" ? "idle" : rec.value.controlMode;
    const updated: ChromeRecordValue = {
      ...rec.value,
      status: bmState.status,
      controlMode: nextControlMode,
      updatedAt: new Date().toISOString(),
    };
    await this.kvdb.chromes.set(id, updated, {
      keys: {
        name: updated.name,
        profileId: updated.profileId,
        containerName: updated.containerName,
        status: updated.status,
        controlMode: updated.controlMode,
        createdAtMs: Number(rec.columns.createdAtMs ?? Date.now()),
      },
    });
    return this.toDto(updated);
  }

  async deleteChrome(id: string, deleteProfile = false): Promise<{ deleted: true; id: string; profilePreserved: boolean }> {
    const rec = await this.kvdb.chromes.get(id);
    if (!rec) {
      throw new AppHttpException(404, "CHROME_UNAVAILABLE", `Chrome '${id}' not found`);
    }

    await this.browserManager.deleteChrome(id);
    await this.kvdb.chromes.delete(id);
    await this.profilesService.unbindChrome(rec.profileId);

    if (deleteProfile) {
      await this.profilesService.deleteProfile(rec.profileId);
    }

    return { deleted: true, id, profilePreserved: !deleteProfile };
  }

  async listTabs(id: string): Promise<TabDto[]> {
    const chrome = await this.getChromeRecord(id);
    if (chrome.status !== "running") {
      throw new AppHttpException(409, "CHROME_UNAVAILABLE", `Chrome '${id}' is not running`);
    }
    return this.browserManager.listTabs(id);
  }

  async openTab(id: string, input: CreateTabInput): Promise<TabDto> {
    const chrome = await this.getChromeRecord(id);
    if (chrome.status !== "running") {
      throw new AppHttpException(409, "CHROME_UNAVAILABLE", `Chrome '${id}' is not running`);
    }
    return this.browserManager.openTab(id, input.url);
  }

  async closeTab(id: string, tabId: string): Promise<{ closed: true; tabId: string }> {
    const chrome = await this.getChromeRecord(id);
    if (chrome.status !== "running") {
      throw new AppHttpException(409, "CHROME_UNAVAILABLE", `Chrome '${id}' is not running`);
    }
    return this.browserManager.closeTab(id, tabId);
  }

  private assertSafeDownloadFilename(filename: string): string {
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
      throw new AppHttpException(400, "VALIDATION_ERROR", `Invalid download filename '${filename}'`);
    }
    return trimmed;
  }

  async listDownloads(id: string): Promise<ChromeDownloadFile[]> {
    const chrome = await this.getChromeRecord(id);
    return this.browserManager.listDownloads(id, chrome.browserType ?? "chrome");
  }

  async getDownloadFile(
    id: string,
    filename: string,
  ): Promise<{ filename: string; buffer: Buffer }> {
    const chrome = await this.getChromeRecord(id);
    const safeName = this.assertSafeDownloadFilename(filename);
    return this.browserManager.fetchDownloadFile(id, safeName, chrome.browserType ?? "chrome");
  }

  async deleteDownloadFile(
    id: string,
    filename: string,
  ): Promise<{ deleted: true; filename: string }> {
    const chrome = await this.getChromeRecord(id);
    const safeName = this.assertSafeDownloadFilename(filename);
    return this.browserManager.deleteDownloadFile(id, safeName, chrome.browserType ?? "chrome");
  }

  async setControlMode(id: string, controlMode: ChromeControlMode): Promise<ChromeDto> {
    const rec = await this.kvdb.chromes.getRecord(id);
    if (!rec) {
      throw new AppHttpException(404, "CHROME_UNAVAILABLE", `Chrome '${id}' not found`);
    }

    const updated: ChromeRecordValue = {
      ...rec.value,
      controlMode,
      updatedAt: new Date().toISOString(),
    };
    await this.kvdb.chromes.set(id, updated, {
      keys: {
        name: updated.name,
        profileId: updated.profileId,
        containerName: updated.containerName,
        status: updated.status,
        controlMode,
        createdAtMs: Number(rec.columns.createdAtMs ?? Date.now()),
      },
    });
    return this.toDto(updated);
  }

  async takeoverChrome(id: string): Promise<ChromeDto> {
    const dto = await this.setControlMode(id, "human_takeover");
    await this.writeAudit("admin", "chrome.takeover", id, { controlMode: "human_takeover" });
    return dto;
  }

  async releaseChrome(id: string): Promise<ChromeDto> {
    const dto = await this.setControlMode(id, "idle");
    await this.writeAudit("admin", "chrome.release", id, { controlMode: "idle" });
    return dto;
  }

  async getCdpWsUrl(id: string): Promise<string> {
    const bmStatus = await this.browserManager.getChromeStatus(id);
    if (bmStatus.status !== "running" || !bmStatus.webSocketDebuggerUrl) {
      throw new AppHttpException(
        409,
        "CHROME_UNAVAILABLE",
        `Chrome '${id}' CDP endpoint is unavailable`,
      );
    }
    return bmStatus.webSocketDebuggerUrl;
  }

  private async writeAudit(
    actor: string,
    action: string,
    targetId: string,
    detail: Record<string, unknown>,
  ): Promise<void> {
    const auditId = `aud_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();
    await this.kvdb.auditLogs
      .set(
        auditId,
        { id: auditId, actor, action, targetId, detail, createdAt: now },
        { keys: { actor, action, targetId, createdAtMs: Date.now() } },
      )
      .catch(() => {});
  }
}
