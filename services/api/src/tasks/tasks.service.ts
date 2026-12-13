import crypto from "node:crypto";
import { Inject, Injectable, Optional } from "@nestjs/common";
import {
  AuditLogDtoSchema,
  CleanupTasksResponseSchema,
  TaskAcceptedResponseSchema,
  TaskEventDtoSchema,
  TaskQueueStatsSchema,
  TaskStatusDtoSchema,
  TaskStatusSchema,
  TerminalTaskStatuses,
  UnifiedTaskResultSchema,
  WaitingTaskStatuses,
  type AuditLogDto,
  type CleanupTasksResponse,
  type CreateTaskInput,
  type TaskAcceptedResponse,
  type TaskDecisionRequest,
  type TaskEventDto,
  type TaskQueueStats,
  type TaskStatus,
  type TaskStatusDto,
  type UnifiedTaskResult,
} from "@ai-browser/contracts";
import { Observable } from "rxjs";
import { ChromesService } from "../chromes/chromes.service";
import { AppHttpException } from "../common/http-exception.filter";
import { EngineDispatcherClient } from "../engines/engine-dispatcher.client";
import { EnginesService } from "../engines/engines.service";
import { KvdbService } from "../kvdb/kvdb.service";
import type { TaskRecordKeys, TaskRecordValue } from "../kvdb/schemas";
import { ModelsService } from "../models/models.service";

export interface TaskSseMessage {
  data: TaskStatusDto | UnifiedTaskResult | Record<string, unknown>;
  type?: string;
}

@Injectable()
export class TasksService {
  constructor(
    @Inject(KvdbService) private readonly kvdb: KvdbService,
    @Inject(ChromesService) private readonly chromesService: ChromesService,
    @Inject(ModelsService) private readonly modelsService: ModelsService,
    @Inject(EnginesService) private readonly enginesService: EnginesService,
    @Optional() @Inject(EngineDispatcherClient) private readonly engineDispatcher?: EngineDispatcherClient,
  ) {}

  toStatusDto(rec: TaskRecordValue): TaskStatusDto {
    return TaskStatusDtoSchema.parse({
      taskId: rec.taskId,
      status: rec.status,
      chromeId: rec.chromeId,
      tabId: rec.tabId,
      mode: rec.mode,
      engine: rec.engineId,
      model: rec.modelName ?? rec.modelId,
      modelId: rec.modelId,
      progress: rec.progress,
      currentStep: rec.currentStep,
      humanReason: rec.humanReason,
      createdAt: rec.createdAt,
      startedAt: rec.startedAt,
      updatedAt: rec.updatedAt,
      completedAt: rec.completedAt,
    });
  }

  toUnifiedResult(rec: TaskRecordValue): UnifiedTaskResult {
    return UnifiedTaskResultSchema.parse({
      taskId: rec.taskId,
      ready: TerminalTaskStatuses.has(rec.status),
      status: rec.status,
      success: rec.status === "success",
      chromeId: rec.chromeId,
      tabId: rec.tabId,
      mode: rec.mode,
      instruction: rec.instruction,
      actions: rec.actions,
      model: rec.modelName ?? rec.modelId,
      modelId: rec.modelId,
      engine: rec.engineId,
      progress: rec.progress,
      currentStep: rec.currentStep,
      summary: rec.summary,
      data: rec.data,
      verification: rec.verification,
      error: rec.error,
      screenshot: rec.screenshot,
      artifacts: rec.artifacts,
      executionLog: rec.executionLog,
      createdAt: rec.createdAt,
      startedAt: rec.startedAt,
      completedAt: rec.completedAt,
    });
  }

  private toAcceptedResponse(rec: TaskRecordValue): TaskAcceptedResponse {
    return TaskAcceptedResponseSchema.parse({
      taskId: rec.taskId,
      status: "queued",
      statusUrl: `/api/v1/tasks/${rec.taskId}`,
      resultUrl: `/api/v1/tasks/${rec.taskId}/result`,
      eventsUrl: `/api/v1/tasks/${rec.taskId}/events`,
      createdAt: rec.createdAt,
    });
  }

  async createTask(input: CreateTaskInput): Promise<TaskAcceptedResponse> {
    if (input.idempotencyKey) {
      const existingByIdem = await this.kvdb.tasks.getBy("idempotencyKey", input.idempotencyKey);
      if (existingByIdem) {
        return this.toAcceptedResponse(existingByIdem.value);
      }
    }

    let resolvedChromeId = input.chromeId?.trim() || "";
    if (!resolvedChromeId && input.profileId) {
      const profile = await this.kvdb.profiles.get(input.profileId);
      if (!profile) {
        throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Profile '${input.profileId}' not found`);
      }
      if (!profile.boundChromeId) {
        throw new AppHttpException(
          409,
          "CHROME_UNAVAILABLE",
          `Profile '${input.profileId}' is not bound to any Chrome instance`,
        );
      }
      resolvedChromeId = profile.boundChromeId;
    }
    if (!resolvedChromeId) {
      throw new AppHttpException(400, "VALIDATION_ERROR", "Either chromeId or profileId is required");
    }

    const chrome = await this.chromesService.getChromeRecord(resolvedChromeId);
    if (chrome.status !== "running" && chrome.status !== "starting") {
      throw new AppHttpException(
        409,
        "CHROME_UNAVAILABLE",
        `Chrome '${resolvedChromeId}' is not running (status=${chrome.status})`,
      );
    }

    if (input.tabId && chrome.status === "running") {
      try {
        const tabs = await this.chromesService.listTabs(resolvedChromeId);
        if (Array.isArray(tabs) && !tabs.some((t) => t.targetId === input.tabId || t.id === input.tabId)) {
          throw new AppHttpException(
            404,
            "ELEMENT_NOT_FOUND",
            `TAB_NOT_FOUND: Tab '${input.tabId}' does not exist on Chrome '${resolvedChromeId}'`,
          );
        }
      } catch (err) {
        if (err instanceof AppHttpException && err.message.includes("TAB_NOT_FOUND")) {
          throw err;
        }
      }
    }

    const engine = await this.enginesService.resolveEngineForTask(input.mode, input.engine);
    const verificationMode = input.verificationMode ?? (input.mode === "actions" ? "rule" : "hybrid");

    const explicitModelRef = input.model ?? input.modelId;
    let modelRec = explicitModelRef
      ? await this.modelsService.getRawModelRecord(explicitModelRef)
      : null;
    if (explicitModelRef && !modelRec) {
      throw new AppHttpException(400, "MODEL_ERROR", `Model '${explicitModelRef}' not found`);
    }

    if (!modelRec && chrome.profileId) {
      const boundProfile = await this.kvdb.profiles.get(chrome.profileId);
      if (boundProfile?.defaultModelId) {
        modelRec = await this.modelsService.getRawModelRecord(boundProfile.defaultModelId);
      }
    }

    if (!modelRec) {
      modelRec = await this.modelsService.getRawModelRecord(undefined);
    }

    if (input.mode === "natural" && !modelRec) {
      throw new AppHttpException(
        400,
        "MODEL_ERROR",
        "No AI API Key / model configured on task, bound profile, or global default for natural-language mode",
      );
    }
    if (input.modelName && !modelRec) {
      throw new AppHttpException(
        400,
        "MODEL_ERROR",
        "modelName override requires a configured AI API Key on task, bound profile, or global default",
      );
    }

    const effectiveModelName = input.modelName?.trim() || modelRec?.modelName || null;

    const performCreate = async (): Promise<TaskAcceptedResponse> => {
      if (input.idempotencyKey) {
        const doubleCheck = await this.kvdb.tasks.getBy("idempotencyKey", input.idempotencyKey);
        if (doubleCheck) {
          return this.toAcceptedResponse(doubleCheck.value);
        }
      }

      const taskId = `tsk_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
      const now = new Date().toISOString();
      const nowMs = Date.now();

      const record: TaskRecordValue = {
        taskId,
        status: "queued",
        chromeId: resolvedChromeId,
        tabId: input.tabId ?? null,
        tabStrategy: input.tabId ? "target" : (input.tabStrategy ?? "active"),
        ...(input.closeTabOnComplete !== undefined
          ? { closeTabOnComplete: input.closeTabOnComplete }
          : {}),
        mode: input.mode,
        instruction: input.instruction ?? null,
        actions: input.actions ?? null,
        engineId: engine.id,
        modelId: modelRec?.id ?? null,
        modelName: effectiveModelName,
        verificationMode,
        extractionSchema: input.extractionSchema ?? null,
        sensitiveActions: input.sensitiveActions ?? [],
        timeoutMs: input.timeoutMs ?? 120_000,
        maxSteps: input.maxSteps ?? 40,
        priority: input.priority ?? 5,
        delayMs: input.delayMs ?? 0,
        strictVerification: input.strictVerification ?? false,
        idempotencyKey: input.idempotencyKey ?? null,
        webhookUrl: input.webhookUrl ?? null,
        progress: 0,
        currentStep: "Queued for asynchronous execution",
        humanReason: null,
        humanNote: null,
        resumeHint: null,
        summary: null,
        data: null,
        verification: null,
        error: null,
        screenshot: null,
        artifacts: [],
        executionLog: [],
        createdAt: now,
        startedAt: null,
        updatedAt: now,
        completedAt: null,
      };

      const keys: TaskRecordKeys = {
        chromeId: record.chromeId,
        status: record.status,
        mode: record.mode,
        engineId: record.engineId,
        modelId: record.modelId,
        idempotencyKey: record.idempotencyKey,
        createdAtMs: nowMs,
      };

      await this.kvdb.tasks.set(taskId, record, { keys });

      const queuePriority = Math.max(0, 100 - (input.priority ?? 5));
      try {
        await this.kvdb.taskQueue.push(
          { taskId, attemptReason: "initial" },
          {
            priority: queuePriority,
            delayMs: input.delayMs ?? 0,
            maxAttempts: 3,
            removeOnComplete: true,
          },
        );
      } catch (err) {
        await this.kvdb.tasks.delete(taskId).catch(() => {});
        throw err;
      }

      await this.recordTaskEvent(
        taskId,
        "task.queued",
        "queued",
        "Task accepted and queued",
        undefined,
        this.toStatusDto(record),
      );

      return this.toAcceptedResponse(record);
    };

    if (input.idempotencyKey) {
      return this.kvdb.db.idempotent(
        `create_task:${input.idempotencyKey}`,
        performCreate,
        { ttlMs: 86_400_000 },
      );
    }

    return performCreate();
  }

  async listTasks(filters: { status?: string; chromeId?: string; limit?: number } = {}): Promise<TaskStatusDto[]> {
    const where: Record<string, unknown> = {};
    if (filters.status) {
      where.status = TaskStatusSchema.parse(filters.status);
    }
    if (filters.chromeId) where.chromeId = filters.chromeId;

    const rawLimit = filters.limit ?? 100;
    const boundedLimit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.trunc(rawLimit))) : 100;

    const records = await this.kvdb.tasks.findRecords({
      ...(Object.keys(where).length > 0 ? { where } : {}),
      sort: [{ path: "createdAtMs", direction: "desc" }],
      limit: boundedLimit,
    });
    return records.map((r) => this.toStatusDto(r.value));
  }

  /** Clones an existing task's configuration into a new queued task (202 Accepted). */
  async retryTask(taskId: string, actor = "admin"): Promise<TaskAcceptedResponse> {
    const rec = await this.kvdb.tasks.get(taskId);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Task '${taskId}' not found`);
    }

    const input: CreateTaskInput = {
      chromeId: rec.chromeId,
      ...(rec.tabId ? { tabId: rec.tabId } : {}),
      tabStrategy: rec.tabId ? "target" : rec.tabStrategy,
      ...(rec.closeTabOnComplete !== undefined
        ? { closeTabOnComplete: rec.closeTabOnComplete }
        : {}),
      mode: rec.mode,
      ...(rec.mode === "natural" && rec.instruction ? { instruction: rec.instruction } : {}),
      ...(rec.mode === "actions" && rec.actions ? { actions: rec.actions } : {}),
      ...(rec.modelId ? { modelId: rec.modelId } : {}),
      ...(rec.modelName ? { modelName: rec.modelName } : {}),
      ...(rec.engineId ? { engine: rec.engineId } : {}),
      verificationMode: rec.verificationMode,
      ...(rec.extractionSchema ? { extractionSchema: rec.extractionSchema } : {}),
      ...(rec.sensitiveActions.length > 0 ? { sensitiveActions: rec.sensitiveActions } : {}),
      timeoutMs: rec.timeoutMs,
      maxSteps: rec.maxSteps,
      priority: rec.priority,
      delayMs: 0,
      strictVerification: Boolean(rec.strictVerification),
      ...(rec.webhookUrl ? { webhookUrl: rec.webhookUrl } : {}),
    };

    const accepted = await this.createTask(input);
    await this.kvdb.recordAuditLog(actor, "task.retry", accepted.taskId, { sourceTaskId: taskId });
    return accepted;
  }

  /** Returns persisted lifecycle events for a single task sorted chronologically. */
  async getTaskHistory(taskId: string): Promise<TaskEventDto[]> {
    const rec = await this.kvdb.tasks.get(taskId);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Task '${taskId}' not found`);
    }
    const events = await this.kvdb.taskEvents.findRecords({
      where: { taskId },
      sort: [{ path: "createdAtMs", direction: "asc" }],
      limit: 200,
    });
    return events.map((e) => TaskEventDtoSchema.parse(e.value));
  }

  /** Lists recent operational audit logs (takeover, approve, reject, retry, cleanup, etc.). */
  async listAuditLogs(
    filters: { action?: string; targetId?: string; limit?: number } = {},
  ): Promise<AuditLogDto[]> {
    const where: Record<string, unknown> = {};
    if (filters.action) where.action = filters.action;
    if (filters.targetId) where.targetId = filters.targetId;
    const rawLimit = filters.limit ?? 50;
    const boundedLimit = Number.isFinite(rawLimit)
      ? Math.min(200, Math.max(1, Math.trunc(rawLimit)))
      : 50;

    const logs = await this.kvdb.auditLogs.findRecords({
      ...(Object.keys(where).length > 0 ? { where } : {}),
      sort: [{ path: "createdAtMs", direction: "desc" }],
      limit: boundedLimit,
    });
    return logs.map((l) => AuditLogDtoSchema.parse(l.value));
  }

  private async purgeTaskData(rec: TaskRecordValue): Promise<void> {
    const events = await this.kvdb.taskEvents.findRecords({ where: { taskId: rec.taskId } });
    for (const evt of events) {
      await this.kvdb.taskEvents.delete(String(evt.key)).catch(() => {});
    }
    const artMetaList = await this.kvdb.artifactMeta.findRecords({ where: { taskId: rec.taskId } });
    for (const art of artMetaList) {
      await this.kvdb.artifacts.delete(art.value.blobKey).catch(() => {});
      await this.kvdb.artifactMeta.delete(String(art.key)).catch(() => {});
    }
    await this.kvdb.tasks.delete(rec.taskId);
  }

  /** Deletes a single terminal task along with its events and artifact blobs. */
  async deleteTask(taskId: string, actor = "admin"): Promise<{ deleted: true; taskId: string }> {
    const rec = await this.kvdb.tasks.get(taskId);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Task '${taskId}' not found`);
    }
    if (!TerminalTaskStatuses.has(rec.status)) {
      throw new AppHttpException(
        409,
        "VALIDATION_ERROR",
        `Task '${taskId}' in status '${rec.status}' cannot be deleted until it reaches a terminal state`,
      );
    }
    await this.purgeTaskData(rec);
    await this.kvdb.recordAuditLog(actor, "task.delete", taskId, { status: rec.status });
    return { deleted: true, taskId };
  }

  /** Cleans up terminal tasks (and their events/artifacts) older than `olderThanDays`. */
  async cleanupTasks(olderThanDays = 7, actor = "admin"): Promise<CleanupTasksResponse> {
    const cutoffMs = Date.now() - Math.max(0, olderThanDays) * 24 * 60 * 60 * 1000;
    const candidates = await this.kvdb.tasks.findRecords({
      where: {
        status: { $in: Array.from(TerminalTaskStatuses) },
      },
      sort: [{ path: "createdAtMs", direction: "asc" }],
      limit: 500,
    });

    let deletedCount = 0;
    for (const rec of candidates) {
      const finishedMs = Date.parse(rec.value.completedAt ?? rec.value.updatedAt ?? rec.value.createdAt);
      const ts = Number.isFinite(finishedMs) ? finishedMs : Number(rec.columns.createdAtMs ?? 0);
      if (olderThanDays === 0 || ts <= cutoffMs) {
        await this.purgeTaskData(rec.value);
        deletedCount += 1;
      }
    }

    await this.kvdb.recordAuditLog(actor, "task.cleanup", null, { olderThanDays, deletedCount });
    return CleanupTasksResponseSchema.parse({ deletedCount, olderThanDays });
  }

  async getQueueStats(): Promise<TaskQueueStats> {
    const stats = await this.kvdb.taskQueue.getStats();
    const pausedOrHuman = await this.kvdb.tasks.count({
      where: {
        status: { $in: ["waiting_login", "waiting_verification", "waiting_human"] },
      },
    });
    return TaskQueueStatsSchema.parse({
      waiting: stats.waiting,
      active: stats.active,
      delayed: stats.delayed,
      completed: stats.completed,
      failed: stats.failed,
      pausedOrHuman,
    });
  }

  async getTaskStatus(taskId: string): Promise<TaskStatusDto> {
    const rec = await this.kvdb.tasks.get(taskId);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Task '${taskId}' not found`);
    }
    return this.toStatusDto(rec);
  }

  async getTaskResult(taskId: string): Promise<UnifiedTaskResult> {
    const rec = await this.kvdb.tasks.get(taskId);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Task '${taskId}' not found`);
    }
    return this.toUnifiedResult(rec);
  }

  async cancelTask(taskId: string, actor = "admin"): Promise<TaskStatusDto> {
    const rec = await this.kvdb.tasks.getRecord(taskId);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Task '${taskId}' not found`);
    }

    const current = rec.value;
    if (TerminalTaskStatuses.has(current.status)) {
      return this.toStatusDto(current);
    }

    const wasRunning = current.status === "running" || current.status === "verifying";
    const wasWaitingHuman = WaitingTaskStatuses.has(current.status);
    const now = new Date().toISOString();

    const updated: TaskRecordValue = {
      ...current,
      status: "cancelled",
      currentStep: "Cancelled by user",
      error: {
        code: "TASK_CANCELLED",
        message: "Task was cancelled by caller",
        retryable: false,
      },
      updatedAt: now,
      completedAt: now,
    };

    await this.kvdb.tasks.set(taskId, updated, {
      keys: {
        chromeId: updated.chromeId,
        status: "cancelled",
        mode: updated.mode,
        engineId: updated.engineId,
        modelId: updated.modelId,
        idempotencyKey: updated.idempotencyKey,
        createdAtMs: Number(rec.columns.createdAtMs ?? Date.now()),
      },
    });

    if (wasWaitingHuman) {
      await this.chromesService.setControlMode(updated.chromeId, "idle").catch(() => {});
    }

    if (wasRunning && this.engineDispatcher) {
      const engine = await this.kvdb.engines.get(updated.engineId);
      if (engine) {
        await Promise.resolve(this.engineDispatcher.cancel(engine.url, taskId)).catch(() => {});
      }
    }

    await this.kvdb.recordAuditLog(actor, "task.cancel", taskId, { previousStatus: current.status });
    await this.recordTaskEvent(
      taskId,
      "task.cancelled",
      "cancelled",
      "Task cancelled",
      undefined,
      this.toStatusDto(updated),
    );
    return this.toStatusDto(updated);
  }

  async resumeTask(taskId: string, input: TaskDecisionRequest = {}): Promise<TaskStatusDto> {
    const rec = await this.kvdb.tasks.getRecord(taskId);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Task '${taskId}' not found`);
    }
    const current = rec.value;
    if (
      current.status !== "waiting_login" &&
      current.status !== "waiting_verification" &&
      current.status !== "waiting_human"
    ) {
      throw new AppHttpException(
        409,
        "VALIDATION_ERROR",
        `Task '${taskId}' is in status '${current.status}' and cannot be resumed`,
      );
    }

    const pausedStep =
      typeof current.resumeHint?.pausedAtStep === "number" ? current.resumeHint.pausedAtStep : null;
    const base =
      current.mode === "actions" && pausedStep !== null
        ? {
            ...current,
            resumeHint: {
              ...(current.resumeHint ?? {}),
              startFromStep: pausedStep,
            },
          }
        : current;

    return this.requeueAfterHuman(base, Number(rec.columns.createdAtMs ?? Date.now()), "resume", input.note);
  }

  async approveTask(
    taskId: string,
    input: TaskDecisionRequest = {},
    actor = "admin",
  ): Promise<TaskStatusDto> {
    const rec = await this.kvdb.tasks.getRecord(taskId);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Task '${taskId}' not found`);
    }
    const current = rec.value;
    if (current.status !== "waiting_human") {
      throw new AppHttpException(
        409,
        "VALIDATION_ERROR",
        `Task '${taskId}' must be in 'waiting_human' status to approve`,
      );
    }

    const pausedStep =
      typeof current.resumeHint?.pausedAtStep === "number" ? current.resumeHint.pausedAtStep : null;
    const nextActions =
      current.mode === "actions" && current.actions
        ? current.actions.map((action, idx) => {
            const stepNum = idx + 1;
            const shouldClear =
              pausedStep !== null ? stepNum === pausedStep : true;
            if (shouldClear && (action.type === "click" || action.type === "fill") && action.sensitive) {
              return { ...action, sensitive: false };
            }
            return action;
          })
        : current.actions;

    const updatedValue: TaskRecordValue = {
      ...current,
      actions: nextActions,
      resumeHint: {
        ...(current.resumeHint ?? {}),
        approved: true,
        ...(pausedStep !== null ? { startFromStep: pausedStep } : {}),
      },
    };

    await this.kvdb.recordAuditLog(actor, "task.approve", taskId, { note: input.note ?? null });
    return this.requeueAfterHuman(
      updatedValue,
      Number(rec.columns.createdAtMs ?? Date.now()),
      "approve",
      input.note,
    );
  }

  async rejectTask(
    taskId: string,
    input: TaskDecisionRequest = {},
    actor = "admin",
  ): Promise<TaskStatusDto> {
    const rec = await this.kvdb.tasks.getRecord(taskId);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Task '${taskId}' not found`);
    }
    const current = rec.value;
    if (!WaitingTaskStatuses.has(current.status)) {
      throw new AppHttpException(
        409,
        "VALIDATION_ERROR",
        `Task '${taskId}' is not awaiting human intervention`,
      );
    }

    const now = new Date().toISOString();
    const message = input.note?.trim() || "Sensitive or manual action rejected by operator";
    const updated: TaskRecordValue = {
      ...current,
      status: "failed",
      humanNote: input.note ?? null,
      currentStep: "Rejected by operator",
      error: {
        code: "HUMAN_REJECTED",
        message,
        retryable: false,
      },
      updatedAt: now,
      completedAt: now,
    };

    await this.kvdb.tasks.set(taskId, updated, {
      keys: {
        chromeId: updated.chromeId,
        status: "failed",
        mode: updated.mode,
        engineId: updated.engineId,
        modelId: updated.modelId,
        idempotencyKey: updated.idempotencyKey,
        createdAtMs: Number(rec.columns.createdAtMs ?? Date.now()),
      },
    });
    await this.chromesService.setControlMode(updated.chromeId, "idle").catch(() => {});
    await this.kvdb.recordAuditLog(actor, "task.reject", taskId, { note: message });
    await this.recordTaskEvent(
      taskId,
      "task.rejected",
      "failed",
      message,
      undefined,
      this.toStatusDto(updated),
    );

    return this.toStatusDto(updated);
  }

  private async requeueAfterHuman(
    base: TaskRecordValue,
    createdAtMs: number,
    attemptReason: "resume" | "approve",
    note?: string,
  ): Promise<TaskStatusDto> {
    const now = new Date().toISOString();
    const updated: TaskRecordValue = {
      ...base,
      status: "queued",
      humanReason: null,
      humanNote: note ?? null,
      currentStep: `Re-queued after human ${attemptReason}`,
      error: null,
      updatedAt: now,
    };

    await this.kvdb.tasks.set(updated.taskId, updated, {
      keys: {
        chromeId: updated.chromeId,
        status: "queued",
        mode: updated.mode,
        engineId: updated.engineId,
        modelId: updated.modelId,
        idempotencyKey: updated.idempotencyKey,
        createdAtMs,
      },
    });

    try {
      await this.kvdb.taskQueue.push(
        { taskId: updated.taskId, attemptReason },
        {
          priority: Math.max(0, 100 - updated.priority),
          delayMs: 0,
          maxAttempts: 3,
          removeOnComplete: true,
        },
      );
    } catch (err) {
      await this.kvdb.tasks
        .set(base.taskId, base, {
          keys: {
            chromeId: base.chromeId,
            status: base.status,
            mode: base.mode,
            engineId: base.engineId,
            modelId: base.modelId,
            idempotencyKey: base.idempotencyKey,
            createdAtMs,
          },
        })
        .catch(() => {});
      throw err;
    }

    await this.chromesService.setControlMode(updated.chromeId, "idle").catch(() => {});
    await this.recordTaskEvent(
      updated.taskId,
      `task.${attemptReason}`,
      "queued",
      `Task re-queued after human ${attemptReason}`,
      undefined,
      this.toStatusDto(updated),
    );

    return this.toStatusDto(updated);
  }

  streamTaskEvents(taskId: string): Observable<TaskSseMessage> {
    return new Observable<TaskSseMessage>((subscriber) => {
      let active = true;
      let watchSub: { unsubscribe(): Promise<void> } | null = null;
      let pubSub: { unsubscribe(): Promise<void> } | null = null;
      let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

      const emitStatus = (rec: TaskRecordValue) => {
        if (!active) return;
        const dto = this.toStatusDto(rec);
        subscriber.next({
          type: "status",
          data: dto,
        });
        if (TerminalTaskStatuses.has(rec.status)) {
          subscriber.next({
            type: "result",
            data: this.toUnifiedResult(rec),
          });
          active = false;
          subscriber.complete();
        }
      };

      void (async () => {
        try {
          const initial = await this.kvdb.tasks.get(taskId);
          if (!initial) {
            subscriber.error(new AppHttpException(404, "ELEMENT_NOT_FOUND", `Task '${taskId}' not found`));
            return;
          }

          watchSub = await this.kvdb.tasks.watch(taskId, (evt) => {
            if (evt.value) {
              emitStatus(evt.value);
            }
          });
          pubSub = await this.kvdb.db.pubsub().subscribe<TaskStatusDto>(`task:${taskId}`, (payload) => {
            if (!active) return;
            subscriber.next({ type: "update", data: payload });
          });

          emitStatus(initial);
          heartbeatTimer = setInterval(() => {
            if (!active) return;
            subscriber.next({
              type: "heartbeat",
              data: { taskId, timestamp: new Date().toISOString() },
            });
          }, 15_000);
        } catch (err) {
          subscriber.error(err);
        }
      })();

      return () => {
        active = false;
        if (heartbeatTimer) {
          clearInterval(heartbeatTimer);
          heartbeatTimer = null;
        }
        void watchSub?.unsubscribe().catch(() => {});
        void pubSub?.unsubscribe().catch(() => {});
      };
    });
  }

  async recordTaskEvent(
    taskId: string,
    eventType: string,
    status: TaskStatus,
    message: string,
    payload?: Record<string, unknown>,
    statusDto?: TaskStatusDto,
  ): Promise<void> {
    const id = `evt_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const now = new Date().toISOString();
    await this.kvdb.taskEvents
      .set(
        id,
        { id, taskId, eventType, status, message, payload, createdAt: now },
        { keys: { taskId, eventType, createdAtMs: Date.now() } },
      )
      .catch(() => {});

    const dto =
      statusDto ??
      (await this.kvdb.tasks
        .get(taskId)
        .then((rec) => (rec ? this.toStatusDto(rec) : null))
        .catch(() => null));
    if (dto) {
      await this.kvdb.db
        .pubsub()
        .publish(`task:${taskId}`, dto)
        .catch(() => {});
    }
  }
}
