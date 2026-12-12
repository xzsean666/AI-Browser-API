import crypto from "node:crypto";
import { Inject, Injectable, Optional } from "@nestjs/common";
import {
  ProfileDtoSchema,
  type CreateProfileInput,
  type ProfileDto,
  type UpdateProfileInput,
} from "@ai-browser/contracts";
import { BrowserManagerClient } from "../browser-manager/browser-manager.client";
import { AppHttpException } from "../common/http-exception.filter";
import { KvdbService } from "../kvdb/kvdb.service";
import type { ProfileRecordKeys, ProfileRecordValue } from "../kvdb/schemas";
import { ModelsService } from "../models/models.service";

@Injectable()
export class ProfilesService {
  constructor(
    @Inject(KvdbService) private readonly kvdb: KvdbService,
    @Inject(BrowserManagerClient) private readonly browserManager: BrowserManagerClient,
    @Optional() @Inject(ModelsService) private readonly modelsService?: ModelsService,
  ) {}

  private async resolveValidatedModelId(modelRef?: string | null): Promise<string | null> {
    if (modelRef === undefined || modelRef === null || modelRef.trim().length === 0) {
      return null;
    }
    const trimmed = modelRef.trim();
    const found = this.modelsService
      ? await this.modelsService.getRawModelRecord(trimmed)
      : await this.kvdb.models.get(trimmed);
    if (!found) {
      throw new AppHttpException(400, "MODEL_ERROR", `AI Key / Model '${trimmed}' not found`);
    }
    return found.id;
  }

  toDto(rec: ProfileRecordValue): ProfileDto {
    return ProfileDtoSchema.parse({
      id: rec.id,
      name: rec.name,
      browserType: rec.browserType ?? "chrome",
      volumeName: rec.volumeName,
      storagePath: rec.storagePath ?? rec.volumeName,
      boundChromeId: rec.boundChromeId,
      defaultModelId: rec.defaultModelId ?? null,
      status: rec.status,
      notes: rec.notes,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
    });
  }

  async createProfile(input: CreateProfileInput): Promise<ProfileDto> {
    const id = input.id ?? `prof_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const existing = await this.kvdb.profiles.get(id);
    if (existing) {
      throw new AppHttpException(409, "VALIDATION_ERROR", `Profile '${id}' already exists`);
    }

    const defaultModelId = await this.resolveValidatedModelId(input.defaultModelId);
    const browserType = input.browserType ?? "chrome";
    const storagePath = `./data/browsers/${browserType}/profiles/${id}`;
    const now = new Date().toISOString();
    const nowMs = Date.now();
    const value: ProfileRecordValue = {
      id,
      name: input.name,
      browserType,
      volumeName: storagePath,
      storagePath,
      boundChromeId: null,
      defaultModelId,
      status: "ready",
      notes: input.notes ?? null,
      createdAt: now,
      updatedAt: now,
    };
    const keys: ProfileRecordKeys = {
      name: value.name,
      volumeName: storagePath,
      boundChromeId: null,
      status: "ready",
      createdAtMs: nowMs,
    };

    await this.kvdb.profiles.set(id, value, { keys });

    try {
      await this.browserManager.ensureProfileVolume(id, browserType);
    } catch (err) {
      // Roll back DB record if host profile directory initialization fails
      await this.kvdb.profiles.delete(id).catch(() => {});
      throw err;
    }

    return this.toDto(value);
  }

  async listProfiles(): Promise<ProfileDto[]> {
    const records = await this.kvdb.profiles.findRecords({
      sort: [{ path: "createdAtMs", direction: "asc" }],
    });
    return records.map((r) => this.toDto(r.value));
  }

  async getProfile(id: string): Promise<ProfileDto> {
    const rec = await this.kvdb.profiles.get(id);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Profile '${id}' not found`);
    }
    return this.toDto(rec);
  }

  async updateProfile(id: string, input: UpdateProfileInput): Promise<ProfileDto> {
    const rec = await this.kvdb.profiles.getRecord(id);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Profile '${id}' not found`);
    }

    const nextDefaultModelId =
      input.defaultModelId !== undefined
        ? await this.resolveValidatedModelId(input.defaultModelId)
        : (rec.value.defaultModelId ?? null);

    const updated: ProfileRecordValue = {
      ...rec.value,
      name: input.name ?? rec.value.name,
      notes: input.notes !== undefined ? input.notes : rec.value.notes,
      defaultModelId: nextDefaultModelId,
      updatedAt: new Date().toISOString(),
    };

    await this.kvdb.profiles.set(id, updated, {
      keys: {
        name: updated.name,
        volumeName: updated.volumeName,
        boundChromeId: updated.boundChromeId,
        status: updated.status,
        createdAtMs: Number(rec.columns.createdAtMs ?? Date.now()),
      },
    });
    return this.toDto(updated);
  }

  async bindChrome(profileId: string, chromeId: string): Promise<ProfileDto> {
    const rec = await this.kvdb.profiles.getRecord(profileId);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Profile '${profileId}' not found`);
    }
    if (rec.value.boundChromeId && rec.value.boundChromeId !== chromeId) {
      throw new AppHttpException(
        409,
        "VALIDATION_ERROR",
        `Profile '${profileId}' is already bound to Chrome '${rec.value.boundChromeId}'`,
      );
    }

    const now = new Date().toISOString();
    const updated: ProfileRecordValue = {
      ...rec.value,
      boundChromeId: chromeId,
      status: "bound",
      updatedAt: now,
    };

    await this.kvdb.profiles.set(profileId, updated, {
      keys: {
        name: updated.name,
        volumeName: updated.volumeName,
        boundChromeId: chromeId,
        status: "bound",
        createdAtMs: Number(rec.columns.createdAtMs ?? Date.now()),
      },
    });
    return this.toDto(updated);
  }

  async unbindChrome(profileId: string): Promise<void> {
    const rec = await this.kvdb.profiles.getRecord(profileId);
    if (!rec) return;

    const updated: ProfileRecordValue = {
      ...rec.value,
      boundChromeId: null,
      status: "ready",
      updatedAt: new Date().toISOString(),
    };
    await this.kvdb.profiles.set(profileId, updated, {
      keys: {
        name: updated.name,
        volumeName: updated.volumeName,
        boundChromeId: null,
        status: "ready",
        createdAtMs: Number(rec.columns.createdAtMs ?? Date.now()),
      },
    });
  }

  async deleteProfile(id: string): Promise<{ deleted: true; id: string }> {
    const rec = await this.kvdb.profiles.get(id);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Profile '${id}' not found`);
    }

    const boundChrome = await this.kvdb.chromes.getBy("profileId", id);
    if (rec.boundChromeId || boundChrome) {
      throw new AppHttpException(
        409,
        "VALIDATION_ERROR",
        `Profile '${id}' is bound to Chrome '${rec.boundChromeId ?? boundChrome?.key}' and cannot be deleted`,
      );
    }

    await this.browserManager.deleteProfileVolume(id, rec.browserType ?? "chrome");
    await this.kvdb.profiles.delete(id);
    return { deleted: true, id };
  }
}
