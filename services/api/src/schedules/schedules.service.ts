import crypto from "node:crypto";
import {
  Inject,
  Injectable,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import {
  ScheduledTaskDtoSchema,
  type CreateScheduledTaskInput,
  type ScheduledTaskDto,
  type TaskAcceptedResponse,
  type UpdateScheduledTaskInput,
} from "@ai-browser/contracts";
import type { Worker } from "kvdb-sdk";
import { ChromesService } from "../chromes/chromes.service";
import { AppHttpException } from "../common/http-exception.filter";
import { EnginesService } from "../engines/engines.service";
import { KvdbService, type ScheduledTaskJobPayload } from "../kvdb/kvdb.service";
import type { ScheduledTaskRecordKeys, ScheduledTaskRecordValue } from "../kvdb/schemas";
import { ModelsService } from "../models/models.service";
import { ProfilesService } from "../profiles/profiles.service";
import { TasksService } from "../tasks/tasks.service";

export const SCHEDULES_SERVICE_OPTIONS = Symbol.for("SCHEDULES_SERVICE_OPTIONS");

export interface SchedulesServiceOptions {
  enableWorker?: boolean;
  pollIntervalMs?: number;
}

@Injectable()
export class SchedulesService implements OnModuleInit, OnModuleDestroy {
  private readonly enableWorker: boolean;
  private readonly pollIntervalMs: number;
  private worker?: Worker<ScheduledTaskJobPayload>;

  constructor(
    @Inject(KvdbService) private readonly kvdb: KvdbService,
    @Inject(ProfilesService) private readonly profilesService: ProfilesService,
    @Inject(ChromesService) private readonly chromesService: ChromesService,
    @Inject(ModelsService) private readonly modelsService: ModelsService,
    @Inject(EnginesService) private readonly enginesService: EnginesService,
    @Inject(TasksService) private readonly tasksService: TasksService,
    @Optional() @Inject(SCHEDULES_SERVICE_OPTIONS) options?: SchedulesServiceOptions,
  ) {
    this.enableWorker =
      options?.enableWorker ??
      (process.env.NODE_ENV !== "test" && process.env.DISABLE_TASK_WORKER !== "true");
    this.pollIntervalMs = options?.pollIntervalMs ?? 5_000;
  }

  async onModuleInit(): Promise<void> {
    const records = await this.kvdb.scheduledTasks.findRecords().catch(() => []);
    for (const rec of records) {
      if (rec.value.enabled) {
        await this.syncQueueRegistration(rec.value).catch(() => {});
      }
    }

    if (this.enableWorker) {
      this.worker = this.kvdb.db.worker<ScheduledTaskJobPayload>(
        this.kvdb.scheduledTaskQueue,
        async (job) => {
          await this.triggerSchedule(job.payload.scheduleId, { manual: false, actor: "scheduler" });
        },
        { concurrency: 2, pollIntervalMs: this.pollIntervalMs, autoHeartbeat: true },
      );
      this.worker.start();
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.worker) {
      await this.worker.close();
      this.worker = undefined;
    }
  }

  private queueScheduleName(id: string): string {
    return `sched_${id}`;
  }

  private async syncQueueRegistration(rec: ScheduledTaskRecordValue): Promise<string | null> {
    const jobName = this.queueScheduleName(rec.id);
    if (!rec.enabled) {
      await this.kvdb.scheduledTaskQueue.unschedule(jobName).catch(() => false);
      return null;
    }

    const spec =
      rec.scheduleType === "cron"
        ? { cron: rec.cron ?? "" }
        : { everyMs: Math.max(1, rec.everyMinutes ?? 60) * 60_000 };

    try {
      const scheduled = await this.kvdb.scheduledTaskQueue.schedule(jobName, spec, {
        scheduleId: rec.id,
      });
      return Number.isFinite(scheduled.nextRunAt)
        ? new Date(scheduled.nextRunAt).toISOString()
        : null;
    } catch (err) {
      throw new AppHttpException(
        400,
        "VALIDATION_ERROR",
        `Invalid schedule specification: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private toDto(rec: ScheduledTaskRecordValue): ScheduledTaskDto {
    return ScheduledTaskDtoSchema.parse(rec);
  }

  private async saveRecord(rec: ScheduledTaskRecordValue, createdAtMs: number): Promise<void> {
    const keys: ScheduledTaskRecordKeys = {
      name: rec.name,
      profileId: rec.profileId,
      enabled: rec.enabled,
      createdAtMs,
    };
    await this.kvdb.scheduledTasks.set(rec.id, rec, { keys });
  }

  private async validateDependencies(input: {
    profileId: string;
    modelId?: string | null;
    mode: "natural" | "actions";
    engine?: string | null;
  }): Promise<string | null> {
    await this.profilesService.getProfile(input.profileId);

    let resolvedModelId: string | null = null;
    if (input.modelId && input.modelId.trim().length > 0) {
      const found = await this.modelsService.getRawModelRecord(input.modelId.trim());
      if (!found) {
        throw new AppHttpException(400, "MODEL_ERROR", `Model '${input.modelId}' not found`);
      }
      resolvedModelId = found.id;
    }

    if (input.engine && input.engine.trim().length > 0) {
      await this.enginesService.resolveEngineForTask(input.mode, input.engine.trim());
    }

    return resolvedModelId;
  }

  async listSchedules(): Promise<ScheduledTaskDto[]> {
    const [records, queueSchedules] = await Promise.all([
      this.kvdb.scheduledTasks.findRecords({
        sort: [{ path: "createdAtMs", direction: "asc" }],
      }),
      this.kvdb.scheduledTaskQueue.listScheduled().catch(() => []),
    ]);

    const nextRunByName = new Map(
      queueSchedules.map((s) => [s.name, new Date(s.nextRunAt).toISOString()]),
    );

    return records.map((r) => {
      const liveNext = r.value.enabled
        ? (nextRunByName.get(this.queueScheduleName(r.value.id)) ?? r.value.nextRunAt)
        : null;
      return this.toDto({ ...r.value, nextRunAt: liveNext });
    });
  }

  async getSchedule(id: string): Promise<ScheduledTaskDto> {
    const rec = await this.kvdb.scheduledTasks.get(id);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Schedule '${id}' not found`);
    }
    if (rec.enabled) {
      const queueSchedules = await this.kvdb.scheduledTaskQueue.listScheduled().catch(() => []);
      const match = queueSchedules.find((s) => s.name === this.queueScheduleName(id));
      if (match) {
        return this.toDto({ ...rec, nextRunAt: new Date(match.nextRunAt).toISOString() });
      }
    }
    return this.toDto({ ...rec, nextRunAt: rec.enabled ? rec.nextRunAt : null });
  }

  async createSchedule(
    input: CreateScheduledTaskInput,
    actor = "admin",
  ): Promise<ScheduledTaskDto> {
    const id = input.id ?? `sch_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    if (await this.kvdb.scheduledTasks.get(id)) {
      throw new AppHttpException(409, "VALIDATION_ERROR", `Schedule '${id}' already exists`);
    }
    if (await this.kvdb.scheduledTasks.getBy("name", input.name)) {
      throw new AppHttpException(409, "VALIDATION_ERROR", `Schedule name '${input.name}' already exists`);
    }

    const resolvedModelId = await this.validateDependencies({
      profileId: input.profileId,
      modelId: input.modelId ?? input.model ?? null,
      mode: input.mode,
      engine: input.engine ?? null,
    });

    const now = new Date().toISOString();
    const nowMs = Date.now();
    const rec: ScheduledTaskRecordValue = {
      id,
      name: input.name,
      profileId: input.profileId,
      modelId: resolvedModelId,
      modelName: input.modelName?.trim() || null,
      mode: input.mode,
      instruction: input.mode === "natural" ? (input.instruction?.trim() ?? null) : null,
      actions: input.mode === "actions" ? (input.actions ?? null) : null,
      engine: input.engine?.trim() || null,
      verificationMode: input.verificationMode ?? null,
      sensitiveActions: input.sensitiveActions ?? [],
      timeoutMs: input.timeoutMs ?? 120_000,
      maxSteps: input.maxSteps ?? 40,
      strictVerification: input.strictVerification ?? false,
      webhookUrl: input.webhookUrl ?? null,
      scheduleType: input.scheduleType,
      everyMinutes: input.scheduleType === "interval" ? (input.everyMinutes ?? 60) : null,
      cron: input.scheduleType === "cron" ? (input.cron?.trim() ?? null) : null,
      enabled: input.enabled ?? true,
      autoStartChrome: input.autoStartChrome ?? false,
      lastRunAt: null,
      lastTaskId: null,
      lastError: null,
      nextRunAt: null,
      runCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    const nextRunAt = await this.syncQueueRegistration(rec);
    rec.nextRunAt = nextRunAt;
    await this.saveRecord(rec, nowMs);
    await this.kvdb.recordAuditLog(actor, "schedule.create", id, {
      profileId: rec.profileId,
      modelId: rec.modelId,
      scheduleType: rec.scheduleType,
    });
    return this.toDto(rec);
  }

  async updateSchedule(
    id: string,
    input: UpdateScheduledTaskInput,
    actor = "admin",
  ): Promise<ScheduledTaskDto> {
    const current = await this.kvdb.scheduledTasks.getRecord(id);
    if (!current) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Schedule '${id}' not found`);
    }

    const existing = current.value;
    if (input.name && input.name !== existing.name) {
      const collision = await this.kvdb.scheduledTasks.getBy("name", input.name);
      if (collision && String(collision.key) !== id) {
        throw new AppHttpException(409, "VALIDATION_ERROR", `Schedule name '${input.name}' already exists`);
      }
    }

    const nextProfileId = input.profileId ?? existing.profileId;
    const nextModelIdInput = input.modelId !== undefined ? input.modelId : existing.modelId;
    const nextMode = input.mode ?? existing.mode;
    const nextEngine = input.engine !== undefined ? input.engine : existing.engine;
    const nextInstruction =
      input.instruction !== undefined ? input.instruction : existing.instruction;
    const nextActions = input.actions !== undefined ? input.actions : existing.actions;
    const nextScheduleType = input.scheduleType ?? existing.scheduleType;
    const nextEveryMinutes =
      input.everyMinutes !== undefined ? input.everyMinutes : existing.everyMinutes;
    const nextCron = input.cron !== undefined ? input.cron : existing.cron;

    if (nextMode === "natural" && (!nextInstruction || !nextInstruction.trim())) {
      throw new AppHttpException(400, "VALIDATION_ERROR", "instruction is required for natural mode");
    }
    if (nextMode === "actions" && (!nextActions || nextActions.length === 0)) {
      throw new AppHttpException(400, "VALIDATION_ERROR", "actions must be non-empty for actions mode");
    }
    if (nextScheduleType === "interval" && (!nextEveryMinutes || nextEveryMinutes < 1)) {
      throw new AppHttpException(400, "VALIDATION_ERROR", "everyMinutes is required for interval schedule");
    }
    if (nextScheduleType === "cron" && (!nextCron || nextCron.trim().split(/\s+/).length !== 5)) {
      throw new AppHttpException(400, "VALIDATION_ERROR", "cron must be a 5-field expression");
    }

    const resolvedModelId = await this.validateDependencies({
      profileId: nextProfileId,
      modelId: nextModelIdInput,
      mode: nextMode,
      engine: nextEngine,
    });

    const updated: ScheduledTaskRecordValue = {
      ...existing,
      name: input.name ?? existing.name,
      profileId: nextProfileId,
      modelId: resolvedModelId,
      modelName:
        input.modelName !== undefined
          ? (input.modelName?.trim() || null)
          : existing.modelName,
      mode: nextMode,
      instruction: nextMode === "natural" ? (nextInstruction?.trim() ?? null) : null,
      actions: nextMode === "actions" ? (nextActions ?? null) : null,
      engine: nextEngine?.trim() || null,
      verificationMode:
        input.verificationMode !== undefined ? input.verificationMode : existing.verificationMode,
      sensitiveActions: input.sensitiveActions ?? existing.sensitiveActions,
      timeoutMs: input.timeoutMs ?? existing.timeoutMs,
      maxSteps: input.maxSteps ?? existing.maxSteps,
      strictVerification: input.strictVerification ?? existing.strictVerification,
      webhookUrl: input.webhookUrl !== undefined ? input.webhookUrl : existing.webhookUrl,
      scheduleType: nextScheduleType,
      everyMinutes: nextScheduleType === "interval" ? nextEveryMinutes : null,
      cron: nextScheduleType === "cron" ? (nextCron?.trim() ?? null) : null,
      enabled: input.enabled ?? existing.enabled,
      autoStartChrome: input.autoStartChrome ?? existing.autoStartChrome,
      updatedAt: new Date().toISOString(),
    };

    await this.kvdb.scheduledTaskQueue.unschedule(this.queueScheduleName(id)).catch(() => false);
    updated.nextRunAt = await this.syncQueueRegistration(updated);
    await this.saveRecord(updated, Number(current.columns.createdAtMs ?? Date.now()));
    await this.kvdb.recordAuditLog(actor, "schedule.update", id, { enabled: updated.enabled });
    return this.toDto(updated);
  }

  async deleteSchedule(
    id: string,
    actor = "admin",
  ): Promise<{ deleted: true; id: string }> {
    await this.kvdb.scheduledTaskQueue.unschedule(this.queueScheduleName(id)).catch(() => false);
    const deleted = await this.kvdb.scheduledTasks.delete(id);
    if (!deleted) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Schedule '${id}' not found`);
    }
    await this.kvdb.recordAuditLog(actor, "schedule.delete", id, {});
    return { deleted: true, id };
  }

  async triggerSchedule(
    id: string,
    opts: { manual?: boolean; actor?: string } = {},
  ): Promise<{ triggered: boolean; task?: TaskAcceptedResponse; reason?: string }> {
    const current = await this.kvdb.scheduledTasks.getRecord(id);
    if (!current) {
      if (opts.manual) {
        throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Schedule '${id}' not found`);
      }
      return { triggered: false, reason: "Schedule deleted" };
    }

    const rec = current.value;
    const createdAtMs = Number(current.columns.createdAtMs ?? Date.now());
    const now = new Date().toISOString();

    if (!opts.manual && !rec.enabled) {
      return { triggered: false, reason: "Schedule is disabled" };
    }

    const failAndRecord = async (reason: string): Promise<{ triggered: false; reason: string }> => {
      await this.saveRecord(
        {
          ...rec,
          lastRunAt: now,
          lastError: reason,
          updatedAt: now,
        },
        createdAtMs,
      );
      if (opts.manual) {
        throw new AppHttpException(409, "CHROME_UNAVAILABLE", reason);
      }
      return { triggered: false, reason };
    };

    const profile = await this.kvdb.profiles.get(rec.profileId);
    if (!profile) {
      return failAndRecord(`Profile '${rec.profileId}' no longer exists`);
    }
    if (!profile.boundChromeId) {
      return failAndRecord(
        `Profile '${profile.name}' (${profile.id}) is not bound to any Chrome instance`,
      );
    }

    let chrome = await this.kvdb.chromes.get(profile.boundChromeId);
    if (!chrome) {
      return failAndRecord(`Bound Chrome '${profile.boundChromeId}' was not found`);
    }

    if (chrome.status !== "running") {
      if (rec.autoStartChrome) {
        try {
          const started = await this.chromesService.startChrome(chrome.id);
          chrome = { ...chrome, status: started.status };
        } catch (err) {
          return failAndRecord(
            `Auto-start failed for Chrome '${chrome.id}': ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      } else {
        return failAndRecord(
          `Bound Chrome '${chrome.name}' (${chrome.id}) is not running (status=${chrome.status})`,
        );
      }
    }

    try {
      const accepted = await this.tasksService.createTask({
        chromeId: chrome.id,
        tabStrategy: "active",
        mode: rec.mode,
        ...(rec.mode === "natural" && rec.instruction ? { instruction: rec.instruction } : {}),
        ...(rec.mode === "actions" && rec.actions ? { actions: rec.actions } : {}),
        ...(rec.modelId ? { modelId: rec.modelId } : {}),
        ...(rec.modelName ? { modelName: rec.modelName } : {}),
        ...(rec.engine ? { engine: rec.engine } : {}),
        ...(rec.verificationMode ? { verificationMode: rec.verificationMode } : {}),
        sensitiveActions: rec.sensitiveActions,
        timeoutMs: rec.timeoutMs,
        maxSteps: rec.maxSteps,
        priority: 5,
        delayMs: 0,
        strictVerification: rec.strictVerification,
        ...(rec.webhookUrl ? { webhookUrl: rec.webhookUrl } : {}),
      });

      const queueSchedules = await this.kvdb.scheduledTaskQueue.listScheduled().catch(() => []);
      const match = queueSchedules.find((s) => s.name === this.queueScheduleName(id));

      await this.saveRecord(
        {
          ...rec,
          lastRunAt: now,
          lastTaskId: accepted.taskId,
          lastError: null,
          nextRunAt: match ? new Date(match.nextRunAt).toISOString() : rec.nextRunAt,
          runCount: rec.runCount + 1,
          updatedAt: now,
        },
        createdAtMs,
      );

      await this.kvdb.recordAuditLog(
        opts.actor ?? (opts.manual ? "admin" : "scheduler"),
        opts.manual ? "schedule.run" : "schedule.trigger",
        id,
        {
          taskId: accepted.taskId,
          profileId: rec.profileId,
          chromeId: chrome.id,
          modelId: rec.modelId,
        },
      );

      return { triggered: true, task: accepted };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.saveRecord(
        {
          ...rec,
          lastRunAt: now,
          lastError: msg,
          updatedAt: now,
        },
        createdAtMs,
      );
      if (opts.manual) throw err;
      return { triggered: false, reason: msg };
    }
  }
}
