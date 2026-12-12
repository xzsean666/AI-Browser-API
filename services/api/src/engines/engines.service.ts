import fs from "node:fs";
import path from "node:path";
import {
  Inject,
  Injectable,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import {
  EngineDtoSchema,
  EngineModeSchema,
  type EngineDto,
  type EngineMode,
} from "@ai-browser/contracts";
import type { Worker } from "kvdb-sdk";
import { z } from "zod";
import type { ApiConfig } from "../app.module";
import { AppHttpException } from "../common/http-exception.filter";
import { type EngineHealthJobPayload, KvdbService } from "../kvdb/kvdb.service";
import type { EngineRecordKeys, EngineRecordValue } from "../kvdb/schemas";
import { EngineDispatcherClient } from "./engine-dispatcher.client";

const EngineSeedItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  url: z.string().url(),
  modes: z.array(EngineModeSchema).min(1),
  defaultForModes: z.array(EngineModeSchema).default([]),
  maxConcurrency: z.number().int().positive().default(2),
  enabled: z.boolean().default(true),
});

export type EngineSeedItem = z.infer<typeof EngineSeedItemSchema>;

function parseScalar(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(",").map((s) => parseScalar(s));
  }
  return trimmed;
}

/** Parses the static config/engines.yml format without external runtime dependencies. */
export function parseEnginesYaml(content: string): EngineSeedItem[] {
  const rawItems: Array<Record<string, unknown>> = [];
  let current: Record<string, unknown> | null = null;
  let activeArrayKey: string | null = null;
  let inEnginesSection = false;

  for (const rawLine of content.split(/\r?\n/)) {
    const stripped = rawLine.replace(/\s+#.*$/, "").trimEnd();
    const trimmed = stripped.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (trimmed === "engines:") {
      inEnginesSection = true;
      continue;
    }
    if (!inEnginesSection) continue;

    const indent = rawLine.length - rawLine.trimStart().length;

    if (trimmed.startsWith("- ")) {
      const rest = trimmed.slice(2).trim();
      if (indent <= 4 && rest.includes(":")) {
        current = {};
        rawItems.push(current);
        activeArrayKey = null;
        const colonIdx = rest.indexOf(":");
        const key = rest.slice(0, colonIdx).trim();
        const valStr = rest.slice(colonIdx + 1).trim();
        if (valStr.length === 0) {
          current[key] = [];
          activeArrayKey = key;
        } else {
          current[key] = parseScalar(valStr);
        }
      } else if (current && activeArrayKey) {
        const list = current[activeArrayKey];
        if (Array.isArray(list)) {
          list.push(parseScalar(rest));
        }
      }
      continue;
    }

    if (current && trimmed.includes(":")) {
      const colonIdx = trimmed.indexOf(":");
      const key = trimmed.slice(0, colonIdx).trim();
      const valStr = trimmed.slice(colonIdx + 1).trim();
      if (valStr.length === 0) {
        current[key] = [];
        activeArrayKey = key;
      } else {
        current[key] = parseScalar(valStr);
        activeArrayKey = null;
      }
    }
  }

  return rawItems.map((item) => EngineSeedItemSchema.parse(item));
}

export const ENGINES_SERVICE_OPTIONS = Symbol.for("ENGINES_SERVICE_OPTIONS");

export interface EnginesServiceOptions {
  configPath?: string;
  enableHealthWorker?: boolean;
  healthIntervalMs?: number;
}

@Injectable()
export class EnginesService implements OnModuleInit, OnModuleDestroy {
  private readonly configPath: string;
  private readonly enableHealthWorker: boolean;
  private readonly healthIntervalMs: number;
  private healthWorker?: Worker<EngineHealthJobPayload>;

  constructor(
    @Inject(KvdbService) private readonly kvdb: KvdbService,
    @Inject(EngineDispatcherClient) private readonly dispatcher: EngineDispatcherClient,
    @Optional() @Inject(Symbol.for("API_CONFIG")) apiConfig?: ApiConfig,
    @Optional() @Inject(ENGINES_SERVICE_OPTIONS) options?: EnginesServiceOptions,
  ) {
    this.configPath =
      options?.configPath ??
      apiConfig?.ENGINES_CONFIG_PATH ??
      process.env.ENGINES_CONFIG_PATH ??
      "./config/engines.yml";
    this.enableHealthWorker = options?.enableHealthWorker ?? process.env.NODE_ENV !== "test";
    this.healthIntervalMs = options?.healthIntervalMs ?? 60_000;
  }

  async onModuleInit(): Promise<void> {
    await this.syncFromConfigFile();

    if (this.enableHealthWorker) {
      await this.kvdb.engineHealthQueue.schedule(
        "engine-health-probe",
        { everyMs: this.healthIntervalMs },
        { type: "engine_health_check" },
      );
      this.healthWorker = this.kvdb.db.worker<EngineHealthJobPayload>(
        this.kvdb.engineHealthQueue,
        async () => {
          await this.pollAllEnginesHealth();
        },
        { concurrency: 1, pollIntervalMs: 5000, autoHeartbeat: true },
      );
      this.healthWorker.start();
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.healthWorker) {
      await this.healthWorker.close();
      this.healthWorker = undefined;
    }
  }

  private resolveConfigPath(): string | null {
    const candidates = [
      path.resolve(this.configPath),
      path.resolve(process.cwd(), this.configPath),
      path.resolve(process.cwd(), "../..", this.configPath),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  async syncFromConfigFile(customPath?: string): Promise<EngineDto[]> {
    const targetPath = customPath ? path.resolve(customPath) : this.resolveConfigPath();
    if (!targetPath || !fs.existsSync(targetPath)) {
      return this.listEngines();
    }

    const content = fs.readFileSync(targetPath, "utf8");
    const seeds = parseEnginesYaml(content);
    return this.syncSeedEngines(seeds);
  }

  async syncSeedEngines(seeds: EngineSeedItem[]): Promise<EngineDto[]> {
    const now = new Date().toISOString();
    const nowMs = Date.now();

    const existingRecords = await this.kvdb.engines.findRecords();
    const existingById = new Map(existingRecords.map((r) => [String(r.key), r.value]));

    const hasDefaultForNatural = existingRecords.some((r) =>
      r.value.isDefaultForModes.includes("natural"),
    );
    const hasDefaultForActions = existingRecords.some((r) =>
      r.value.isDefaultForModes.includes("actions"),
    );

    for (const seed of seeds) {
      const prev = existingById.get(seed.id);
      let isDefaultForModes: EngineMode[];

      if (prev) {
        // Preserve admin default selections across restarts (ADR-006)
        isDefaultForModes = prev.isDefaultForModes.filter((m) => seed.modes.includes(m));
      } else {
        isDefaultForModes = seed.defaultForModes.filter((m) => {
          if (m === "natural" && hasDefaultForNatural) return false;
          if (m === "actions" && hasDefaultForActions) return false;
          return seed.modes.includes(m);
        });
      }

      const nextVal: EngineRecordValue = {
        id: seed.id,
        name: seed.name,
        url: seed.url,
        modes: seed.modes,
        isDefaultForModes,
        status: prev?.status ?? "unknown",
        version: prev?.version ?? null,
        activeTasks: prev?.activeTasks ?? 0,
        maxConcurrency: seed.maxConcurrency,
        enabled: seed.enabled,
        lastCheckedAt: prev?.lastCheckedAt ?? null,
        createdAt: prev?.createdAt ?? now,
        updatedAt: now,
      };

      const keys: EngineRecordKeys = {
        status: nextVal.status,
        supportsNatural: nextVal.modes.includes("natural"),
        supportsActions: nextVal.modes.includes("actions"),
        defaultForNatural: nextVal.isDefaultForModes.includes("natural"),
        defaultForActions: nextVal.isDefaultForModes.includes("actions"),
        updatedAtMs: nowMs,
      };

      await this.kvdb.engines.set(seed.id, nextVal, { keys });
    }

    return this.listEngines();
  }

  toDto(rec: EngineRecordValue): EngineDto {
    return EngineDtoSchema.parse({
      id: rec.id,
      name: rec.name,
      url: rec.url,
      modes: rec.modes,
      isDefaultForModes: rec.isDefaultForModes,
      status: rec.status,
      version: rec.version,
      activeTasks: rec.activeTasks,
      maxConcurrency: rec.maxConcurrency,
      lastCheckedAt: rec.lastCheckedAt,
    });
  }

  async listEngines(): Promise<EngineDto[]> {
    const records = await this.kvdb.engines.findRecords();
    return records.map((r) => this.toDto(r.value));
  }

  async getEngineById(id: string): Promise<EngineDto> {
    const rec = await this.kvdb.engines.get(id);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Engine '${id}' not found`);
    }
    return this.toDto(rec);
  }

  async resolveEngineForTask(mode: EngineMode, requestedEngineId?: string): Promise<EngineRecordValue> {
    if (requestedEngineId) {
      const rec = await this.kvdb.engines.get(requestedEngineId);
      if (!rec) {
        throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Engine '${requestedEngineId}' not found`);
      }
      if (!rec.enabled) {
        throw new AppHttpException(
          503,
          "ENGINE_ERROR",
          `Engine '${requestedEngineId}' is disabled`,
        );
      }
      if (!rec.modes.includes(mode)) {
        throw new AppHttpException(
          400,
          "VALIDATION_ERROR",
          `Engine '${requestedEngineId}' does not support mode '${mode}'`,
        );
      }
      return rec;
    }

    const supportKey = mode === "natural" ? "supportsNatural" : "supportsActions";
    const candidates = await this.kvdb.engines.findRecords({
      where: { [supportKey]: true },
    });
    const enabled = candidates.map((r) => r.value).filter((e) => e.enabled);
    if (enabled.length === 0) {
      throw new AppHttpException(
        503,
        "ENGINE_ERROR",
        `No engine registered for mode '${mode}'`,
      );
    }

    const healthRank = (status: EngineRecordValue["status"]): number =>
      status === "healthy" ? 0 : status === "unknown" ? 1 : 2;
    const loadRatio = (e: EngineRecordValue): number =>
      e.activeTasks / Math.max(1, e.maxConcurrency);

    enabled.sort((a, b) => {
      // Unhealthy default automatically fails over when a healthy/unknown engine exists
      const aHealth = healthRank(a.status);
      const bHealth = healthRank(b.status);
      const aUsable = aHealth < 2 ? 0 : 1;
      const bUsable = bHealth < 2 ? 0 : 1;
      if (aUsable !== bUsable) return aUsable - bUsable;

      const aDefault = a.isDefaultForModes.includes(mode) ? 0 : 1;
      const bDefault = b.isDefaultForModes.includes(mode) ? 0 : 1;
      if (aDefault !== bDefault) return aDefault - bDefault;

      if (aHealth !== bHealth) return aHealth - bHealth;
      return loadRatio(a) - loadRatio(b);
    });

    return enabled[0]!;
  }

  async setDefaultEngine(engineId: string, mode: EngineMode): Promise<EngineDto> {
    let result!: EngineRecordValue;
    const now = new Date().toISOString();
    const nowMs = Date.now();

    await this.kvdb.db.transaction(async () => {
      const target = await this.kvdb.engines.get(engineId);
      if (!target) {
        throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Engine '${engineId}' not found`);
      }
      if (!target.modes.includes(mode)) {
        throw new AppHttpException(
          400,
          "VALIDATION_ERROR",
          `Engine '${engineId}' does not support mode '${mode}'`,
        );
      }

      const all = await this.kvdb.engines.findRecords();
      for (const rec of all) {
        const id = String(rec.key);
        const val = rec.value;
        const nextDefaults =
          id === engineId
            ? Array.from(new Set([...val.isDefaultForModes, mode]))
            : val.isDefaultForModes.filter((m) => m !== mode);

        const nextVal: EngineRecordValue = {
          ...val,
          isDefaultForModes: nextDefaults,
          updatedAt: now,
        };
        if (id === engineId) {
          result = nextVal;
        }
        await this.kvdb.engines.set(id, nextVal, {
          keys: {
            status: nextVal.status,
            supportsNatural: nextVal.modes.includes("natural"),
            supportsActions: nextVal.modes.includes("actions"),
            defaultForNatural: nextDefaults.includes("natural"),
            defaultForActions: nextDefaults.includes("actions"),
            updatedAtMs: nowMs,
          },
        });
      }
    });

    return this.toDto(result);
  }

  async pollAllEnginesHealth(): Promise<EngineDto[]> {
    const records = await this.kvdb.engines.findRecords();
    const now = new Date().toISOString();
    const nowMs = Date.now();

    for (const rec of records) {
      if (!rec.value.enabled) continue;
      let status: "healthy" | "unhealthy" = "unhealthy";
      let version = rec.value.version;
      let activeTasks = rec.value.activeTasks;
      let maxConcurrency = rec.value.maxConcurrency;

      try {
        const probe = await this.dispatcher.checkHealth(rec.value.url);
        status = probe.status === "ok" ? "healthy" : "unhealthy";
        version = probe.version;
        activeTasks = probe.activeTasks;
        maxConcurrency = probe.maxConcurrency;
      } catch {
        status = "unhealthy";
      }

      const updated: EngineRecordValue = {
        ...rec.value,
        status,
        version,
        activeTasks,
        maxConcurrency,
        lastCheckedAt: now,
        updatedAt: now,
      };

      await this.kvdb.engines.set(rec.value.id, updated, {
        keys: {
          status,
          supportsNatural: updated.modes.includes("natural"),
          supportsActions: updated.modes.includes("actions"),
          defaultForNatural: updated.isDefaultForModes.includes("natural"),
          defaultForActions: updated.isDefaultForModes.includes("actions"),
          updatedAtMs: nowMs,
        },
      });
    }

    return this.listEngines();
  }
}
