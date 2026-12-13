import crypto from "node:crypto";
import { Inject, Injectable, Optional } from "@nestjs/common";
import {
  ModelDtoSchema,
  ModelTestResultSchema,
  type CreateModelInput,
  type ModelDto,
  type ModelTestResult,
  type UpdateModelInput,
} from "@ai-browser/contracts";
import { CryptoService } from "../common/crypto.service";
import { AppHttpException } from "../common/http-exception.filter";
import { KvdbService } from "../kvdb/kvdb.service";
import type { ModelRecordKeys, ModelRecordValue } from "../kvdb/schemas";
import { ModelClientService, sanitizeSecretFromText } from "./model-client.service";

@Injectable()
export class ModelsService {
  constructor(
    @Inject(KvdbService) private readonly kvdb: KvdbService,
    @Inject(CryptoService) private readonly cryptoService: CryptoService,
    @Optional() @Inject(ModelClientService) private readonly modelClient?: ModelClientService,
  ) {}

  toDto(record: ModelRecordValue): ModelDto {
    return ModelDtoSchema.parse({
      id: record.id,
      name: record.name,
      provider: record.provider,
      modelName: record.modelName,
      baseUrl: record.baseUrl,
      apiKeyMasked: record.apiKeyMasked,
      keyFingerprint: record.keyFingerprint ?? null,
      isDefault: record.isDefault,
      timeoutMs: record.timeoutMs,
      notes: record.notes ?? null,
      lastTestStatus: record.lastTestStatus,
      lastTestError: record.lastTestError,
      lastTestedAt: record.lastTestedAt,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  async listModels(): Promise<ModelDto[]> {
    const records = await this.kvdb.models.findRecords({
      sort: [{ path: "createdAtMs", direction: "asc" }],
    });
    return records.map((r) => this.toDto(r.value));
  }

  async getModelById(id: string): Promise<ModelDto> {
    const record = await this.kvdb.models.get(id);
    if (!record) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Model '${id}' not found`);
    }
    return this.toDto(record);
  }

  async getRawModelRecord(idOrName?: string): Promise<ModelRecordValue | null> {
    if (idOrName) {
      const byId = await this.kvdb.models.get(idOrName);
      if (byId) return byId;
      const byName = await this.kvdb.models.getBy("name", idOrName);
      if (byName) return byName.value;

      // Fallback: match by concrete modelName (preferring global default when multiple groups share a modelName)
      const all = await this.kvdb.models.findRecords({
        sort: [{ path: "createdAtMs", direction: "asc" }],
      });
      const matches = all.filter((r) => r.value.modelName === idOrName);
      if (matches.length > 0) {
        return (matches.find((r) => r.value.isDefault) ?? matches[0])!.value;
      }
      return null;
    }
    const defaults = await this.kvdb.models.findRecords({
      where: { isDefault: true },
      limit: 1,
    });
    return defaults[0]?.value ?? null;
  }

  decryptApiKey(record: ModelRecordValue): string {
    return this.cryptoService.decryptSecret({
      ciphertext: record.apiKeyEncrypted,
      iv: record.apiKeyIv,
      tag: record.apiKeyTag,
    });
  }

  async createModel(input: CreateModelInput): Promise<ModelDto> {
    const id = input.id ?? `mod_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const existingById = await this.kvdb.models.get(id);
    if (existingById) {
      throw new AppHttpException(409, "VALIDATION_ERROR", `Model ID '${id}' already exists`);
    }
    const existingByName = await this.kvdb.models.getBy("name", input.name);
    if (existingByName) {
      throw new AppHttpException(409, "VALIDATION_ERROR", `Model name '${input.name}' already exists`);
    }

    let resolvedApiKey = input.apiKey?.trim() ?? "";
    let inheritedBaseUrl: string | null | undefined = undefined;
    if (!resolvedApiKey && input.sourceModelId) {
      const sourceRec = await this.kvdb.models.get(input.sourceModelId);
      if (!sourceRec) {
        throw new AppHttpException(
          404,
          "ELEMENT_NOT_FOUND",
          `Source model '${input.sourceModelId}' not found`,
        );
      }
      resolvedApiKey = this.decryptApiKey(sourceRec);
      if (input.baseUrl === undefined && sourceRec.provider === input.provider) {
        inheritedBaseUrl = sourceRec.baseUrl;
      }
    }
    if (!resolvedApiKey) {
      throw new AppHttpException(400, "VALIDATION_ERROR", "Either apiKey or sourceModelId is required");
    }

    const encrypted = this.cryptoService.encryptSecret(resolvedApiKey);
    const now = new Date().toISOString();
    const nowMs = Date.now();

    const record: ModelRecordValue = {
      id,
      name: input.name,
      provider: input.provider,
      modelName: input.modelName,
      baseUrl: input.baseUrl ?? inheritedBaseUrl ?? null,
      apiKeyEncrypted: encrypted.ciphertext,
      apiKeyIv: encrypted.iv,
      apiKeyTag: encrypted.tag,
      apiKeyMasked: this.cryptoService.maskSecret(resolvedApiKey),
      keyFingerprint: this.cryptoService.fingerprintSecret(resolvedApiKey),
      isDefault: Boolean(input.isDefault),
      timeoutMs: input.timeoutMs ?? 60_000,
      notes: input.notes ?? null,
      lastTestStatus: null,
      lastTestError: null,
      lastTestedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const keys: ModelRecordKeys = {
      name: record.name,
      provider: record.provider,
      isDefault: record.isDefault,
      createdAtMs: nowMs,
    };

    await this.kvdb.db.transaction(async () => {
      if (record.isDefault) {
        await this.clearOtherDefaults(record.id, now);
      }
      await this.kvdb.models.set(record.id, record, { keys });
    });

    return this.toDto(record);
  }

  async updateModel(id: string, input: UpdateModelInput): Promise<ModelDto> {
    const currentRec = await this.kvdb.models.getRecord(id);
    if (!currentRec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Model '${id}' not found`);
    }

    const existing = currentRec.value;
    if (input.name && input.name !== existing.name) {
      const collision = await this.kvdb.models.getBy("name", input.name);
      if (collision && String(collision.key) !== id) {
        throw new AppHttpException(409, "VALIDATION_ERROR", `Model name '${input.name}' already exists`);
      }
    }

    let apiKeyEncrypted = existing.apiKeyEncrypted;
    let apiKeyIv = existing.apiKeyIv;
    let apiKeyTag = existing.apiKeyTag;
    let apiKeyMasked = existing.apiKeyMasked;
    let keyFingerprint = existing.keyFingerprint ?? null;

    if (input.apiKey !== undefined) {
      const encrypted = this.cryptoService.encryptSecret(input.apiKey);
      apiKeyEncrypted = encrypted.ciphertext;
      apiKeyIv = encrypted.iv;
      apiKeyTag = encrypted.tag;
      apiKeyMasked = this.cryptoService.maskSecret(input.apiKey);
      keyFingerprint = this.cryptoService.fingerprintSecret(input.apiKey);
    }

    const now = new Date().toISOString();
    const updated: ModelRecordValue = {
      ...existing,
      name: input.name ?? existing.name,
      provider: input.provider ?? existing.provider,
      modelName: input.modelName ?? existing.modelName,
      baseUrl: input.baseUrl !== undefined ? input.baseUrl : existing.baseUrl,
      apiKeyEncrypted,
      apiKeyIv,
      apiKeyTag,
      apiKeyMasked,
      keyFingerprint,
      isDefault: input.isDefault !== undefined ? input.isDefault : existing.isDefault,
      timeoutMs: input.timeoutMs ?? existing.timeoutMs,
      notes: input.notes !== undefined ? input.notes : (existing.notes ?? null),
      updatedAt: now,
    };
    if (updated.provider === "openai_compatible" && (!updated.baseUrl || !updated.baseUrl.trim())) {
      throw new AppHttpException(
        400,
        "VALIDATION_ERROR",
        "baseUrl is required for provider 'openai_compatible'",
      );
    }

    const keys: ModelRecordKeys = {
      name: updated.name,
      provider: updated.provider,
      isDefault: updated.isDefault,
      createdAtMs: Number(currentRec.columns.createdAtMs ?? Date.now()),
    };

    await this.kvdb.db.transaction(async () => {
      if (updated.isDefault) {
        await this.clearOtherDefaults(id, now);
      }
      await this.kvdb.models.set(id, updated, { keys });
    });

    return this.toDto(updated);
  }

  async deleteModel(id: string): Promise<{ deleted: true; id: string }> {
    const existed = await this.kvdb.models.delete(id);
    if (!existed) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Model '${id}' not found`);
    }

    // Clear dangling defaultModelId bindings on any profiles referencing this deleted key
    const boundProfiles = await this.kvdb.profiles.findRecords();
    const now = new Date().toISOString();
    for (const rec of boundProfiles) {
      if (rec.value.defaultModelId === id) {
        const nextVal = { ...rec.value, defaultModelId: null, updatedAt: now };
        await this.kvdb.profiles.set(rec.value.id, nextVal, {
          keys: {
            name: nextVal.name,
            volumeName: nextVal.volumeName,
            boundChromeId: nextVal.boundChromeId,
            status: nextVal.status,
            createdAtMs: Number(rec.columns.createdAtMs ?? Date.now()),
          },
        });
      }
    }

    return { deleted: true, id };
  }

  async setDefaultModel(modelId: string): Promise<ModelDto> {
    let result!: ModelRecordValue;
    const now = new Date().toISOString();

    await this.kvdb.db.transaction(async () => {
      const targetRec = await this.kvdb.models.getRecord(modelId);
      if (!targetRec) {
        throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Model '${modelId}' not found`);
      }

      await this.clearOtherDefaults(modelId, now);

      result = {
        ...targetRec.value,
        isDefault: true,
        updatedAt: now,
      };
      await this.kvdb.models.set(modelId, result, {
        keys: {
          name: result.name,
          provider: result.provider,
          isDefault: true,
          createdAtMs: Number(targetRec.columns.createdAtMs ?? Date.now()),
        },
      });
    });

    return this.toDto(result);
  }

  async testModelConnectivity(id: string): Promise<ModelTestResult> {
    const rec = await this.kvdb.models.getRecord(id);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Model '${id}' not found`);
    }

    const client = this.modelClient ?? new ModelClientService();
    const apiKey = this.decryptApiKey(rec.value);
    const start = Date.now();
    const testedAt = new Date().toISOString();

    let ok = false;
    let message = "Connectivity check succeeded";

    try {
      const reply = await client.chatCompletion(
        {
          id: rec.value.id,
          provider: rec.value.provider,
          modelName: rec.value.modelName,
          baseUrl: rec.value.baseUrl,
          apiKey,
          timeoutMs: Math.min(rec.value.timeoutMs, 25_000),
        },
        [{ role: "user", content: "Reply with OK" }],
        // Allow enough tokens for reasoning models (e.g. Nemotron / DeepSeek-R1) before final content
        { maxTokens: 512, temperature: 0 },
      );
      ok = true;
      message = reply.content.trim() || (reply.reasoningContent ? "OK (reasoning response)" : "OK");
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      message = sanitizeSecretFromText(raw, apiKey);
    }

    const latencyMs = Math.max(0, Date.now() - start);
    const updated: ModelRecordValue = {
      ...rec.value,
      lastTestStatus: ok ? "ok" : "error",
      lastTestError: ok ? null : message,
      lastTestedAt: testedAt,
      updatedAt: testedAt,
    };

    await this.kvdb.models.set(id, updated, {
      keys: {
        name: updated.name,
        provider: updated.provider,
        isDefault: updated.isDefault,
        createdAtMs: Number(rec.columns.createdAtMs ?? Date.now()),
      },
    });

    return ModelTestResultSchema.parse({
      modelId: id,
      ok,
      latencyMs,
      message,
      testedAt,
    });
  }

  private async clearOtherDefaults(keepId: string, now: string): Promise<void> {
    const currentDefaults = await this.kvdb.models.findRecords({
      where: { isDefault: true },
    });
    for (const rec of currentDefaults) {
      const recId = String(rec.key);
      if (recId === keepId) continue;
      const nextVal: ModelRecordValue = {
        ...rec.value,
        isDefault: false,
        updatedAt: now,
      };
      await this.kvdb.models.set(recId, nextVal, {
        keys: {
          name: nextVal.name,
          provider: nextVal.provider,
          isDefault: false,
          createdAtMs: Number(rec.columns.createdAtMs ?? Date.now()),
        },
      });
    }
  }
}
