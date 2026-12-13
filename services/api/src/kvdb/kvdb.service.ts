import crypto from "node:crypto";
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
  KVDB,
  type DatabaseMetrics,
  type KVDBDriverName,
  type Queue,
  type Table,
} from "kvdb-sdk";
import type { ApiConfig } from "../app.module";
import {
  ARTIFACT_META_SCHEMA,
  AUDIT_LOGS_SCHEMA,
  CHROMES_SCHEMA,
  ENGINES_SCHEMA,
  MODELS_SCHEMA,
  PROFILES_SCHEMA,
  PROMPT_TEMPLATES_SCHEMA,
  PROXIES_SCHEMA,
  SCHEDULED_TASKS_SCHEMA,
  TASKS_SCHEMA,
  TASK_EVENTS_SCHEMA,
  VNC_TICKETS_SCHEMA,
  type ArtifactMetaKeys,
  type ArtifactMetaValue,
  type AuditLogKeys,
  type AuditLogValue,
  type ChromeRecordKeys,
  type ChromeRecordValue,
  type EngineRecordKeys,
  type EngineRecordValue,
  type ModelRecordKeys,
  type ModelRecordValue,
  type ProfileRecordKeys,
  type ProfileRecordValue,
  type PromptTemplateRecordKeys,
  type PromptTemplateRecordValue,
  type ProxyRecordKeys,
  type ProxyRecordValue,
  type ScheduledTaskRecordKeys,
  type ScheduledTaskRecordValue,
  type TaskEventKeys,
  type TaskEventValue,
  type TaskRecordKeys,
  type TaskRecordValue,
  type VncTicketKeys,
  type VncTicketValue,
} from "./schemas";

export interface BrowserTaskJobPayload {
  taskId: string;
  attemptReason?: "initial" | "lock_retry" | "resume" | "approve";
}

export interface EngineHealthJobPayload {
  type: "engine_health_check";
}

export interface ScheduledTaskJobPayload {
  scheduleId: string;
}

export const KVDB_OPTIONS = Symbol("KVDB_OPTIONS");

export interface KvdbInitOptions {
  driver: KVDBDriverName;
  url: string;
}

@Injectable()
export class KvdbService implements OnModuleInit, OnModuleDestroy {
  readonly db: KVDB;
  readonly driver: KVDBDriverName;

  readonly profiles: Table<ProfileRecordValue, ProfileRecordKeys>;
  readonly chromes: Table<ChromeRecordValue, ChromeRecordKeys>;
  readonly models: Table<ModelRecordValue, ModelRecordKeys>;
  readonly engines: Table<EngineRecordValue, EngineRecordKeys>;
  readonly tasks: Table<TaskRecordValue, TaskRecordKeys>;
  readonly taskEvents: Table<TaskEventValue, TaskEventKeys>;
  readonly auditLogs: Table<AuditLogValue, AuditLogKeys>;
  readonly artifactMeta: Table<ArtifactMetaValue, ArtifactMetaKeys>;
  readonly artifacts: Table<unknown>;
  readonly vncTickets: Table<VncTicketValue, VncTicketKeys>;
  readonly promptTemplates: Table<PromptTemplateRecordValue, PromptTemplateRecordKeys>;
  readonly scheduledTasks: Table<ScheduledTaskRecordValue, ScheduledTaskRecordKeys>;
  readonly proxies: Table<ProxyRecordValue, ProxyRecordKeys>;

  readonly taskQueue: Queue<BrowserTaskJobPayload>;
  readonly engineHealthQueue: Queue<EngineHealthJobPayload>;
  readonly scheduledTaskQueue: Queue<ScheduledTaskJobPayload>;

  constructor(
    @Optional() @Inject(Symbol.for("API_CONFIG")) apiConfig?: ApiConfig,
    @Optional() @Inject(KVDB_OPTIONS) explicitOptions?: KvdbInitOptions,
  ) {
    const envFallbackDriver = process.env.NODE_ENV !== "test" ? process.env.KVDB_DRIVER : undefined;
    const envFallbackUrl = process.env.NODE_ENV !== "test" ? process.env.KVDB_URL : undefined;
    const driver = (
      explicitOptions?.driver ??
      apiConfig?.KVDB_DRIVER ??
      envFallbackDriver ??
      "sqlite"
    ) as KVDBDriverName;
    const url = explicitOptions?.url ?? apiConfig?.KVDB_URL ?? envFallbackUrl ?? ":memory:";
    this.driver = driver;

    if (driver === "sqlite" && url !== ":memory:" && !url.startsWith("file:")) {
      const parentDir = path.dirname(path.resolve(url));
      fs.mkdirSync(parentDir, { recursive: true });
    }

    this.db = new KVDB({
      driver,
      url,
      ttlCleanupIntervalMs: 60_000,
    });

    // Strict write-after-read consistency for operational state tables
    this.profiles = this.db.table<ProfileRecordValue, ProfileRecordKeys>("profiles", {
      schema: PROFILES_SCHEMA,
      autoBatch: false,
    });
    this.chromes = this.db.table<ChromeRecordValue, ChromeRecordKeys>("chromes", {
      schema: CHROMES_SCHEMA,
      autoBatch: false,
    });
    this.models = this.db.table<ModelRecordValue, ModelRecordKeys>("models", {
      schema: MODELS_SCHEMA,
      autoBatch: false,
    });
    this.engines = this.db.table<EngineRecordValue, EngineRecordKeys>("engines", {
      schema: ENGINES_SCHEMA,
      autoBatch: false,
    });
    this.tasks = this.db.table<TaskRecordValue, TaskRecordKeys>("tasks", {
      schema: TASKS_SCHEMA,
      autoBatch: false,
    });
    this.artifactMeta = this.db.table<ArtifactMetaValue, ArtifactMetaKeys>("artifact_meta", {
      schema: ARTIFACT_META_SCHEMA,
      autoBatch: false,
    });
    // Blob table must NOT enable softDelete
    this.artifacts = this.db.table("artifacts", {
      softDelete: false,
      autoBatch: false,
    });
    this.vncTickets = this.db.table<VncTicketValue, VncTicketKeys>("vnc_tickets", {
      schema: VNC_TICKETS_SCHEMA,
      autoBatch: false,
    });
    this.promptTemplates = this.db.table<PromptTemplateRecordValue, PromptTemplateRecordKeys>(
      "prompt_templates",
      {
        schema: PROMPT_TEMPLATES_SCHEMA,
        autoBatch: false,
      },
    );
    this.scheduledTasks = this.db.table<ScheduledTaskRecordValue, ScheduledTaskRecordKeys>(
      "scheduled_tasks",
      {
        schema: SCHEDULED_TASKS_SCHEMA,
        autoBatch: false,
      },
    );
    this.proxies = this.db.table<ProxyRecordValue, ProxyRecordKeys>("proxies", {
      schema: PROXIES_SCHEMA,
      autoBatch: false,
    });

    // High-throughput micro-batched logs/audit tables
    this.taskEvents = this.db.table<TaskEventValue, TaskEventKeys>("task_events", {
      schema: TASK_EVENTS_SCHEMA,
      autoBatch: true,
    });
    this.auditLogs = this.db.table<AuditLogValue, AuditLogKeys>("audit_logs", {
      schema: AUDIT_LOGS_SCHEMA,
      autoBatch: true,
    });

    this.taskQueue = this.db.queue<BrowserTaskJobPayload>("browser_tasks", {
      defaultVisibilityTimeoutMs: 60_000,
      defaultMaxAttempts: 3,
      defaultBackoff: { type: "exponential", delayMs: 2000 },
    });

    this.engineHealthQueue = this.db.queue<EngineHealthJobPayload>("engine_health", {
      defaultVisibilityTimeoutMs: 15_000,
      defaultMaxAttempts: 2,
    });

    this.scheduledTaskQueue = this.db.queue<ScheduledTaskJobPayload>("scheduled_tasks", {
      defaultVisibilityTimeoutMs: 60_000,
      defaultMaxAttempts: 1,
    });
  }

  async onModuleInit(): Promise<void> {
    await this.db.connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.db.close();
  }

  getMetrics(): DatabaseMetrics {
    return this.db.getMetrics();
  }

  async healthCheck(): Promise<{
    ok: boolean;
    provider: string;
    latencyMs: number;
    error?: string;
    metrics: DatabaseMetrics;
  }> {
    const check = await this.db.healthCheck();
    return {
      ...check,
      metrics: this.db.getMetrics(),
    };
  }

  /** Appends an operational audit entry without failing the caller if logging errs. */
  async recordAuditLog(
    actor: string,
    action: string,
    targetId: string | null,
    detail: Record<string, unknown> = {},
  ): Promise<void> {
    const id = `aud_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    await this.auditLogs
      .set(
        id,
        {
          id,
          actor: actor.trim() || "admin",
          action,
          targetId,
          detail,
          createdAt: new Date().toISOString(),
        },
        { keys: { actor: actor.trim() || "admin", action, targetId, createdAtMs: Date.now() } },
      )
      .catch(() => {});
  }
}
