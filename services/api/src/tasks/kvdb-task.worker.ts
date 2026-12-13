import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import {
  Inject,
  Injectable,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import {
  TerminalTaskStatuses,
  type EngineExecuteRequest,
  type EngineExecuteResponse,
  type HumanReason,
  type TaskArtifactRef,
  type TaskStatus,
} from "@ai-browser/contracts";
import type { Job, Worker } from "kvdb-sdk";
import type { ApiConfig } from "../app.module";
import { AppHttpException } from "../common/http-exception.filter";
import { ChromesService } from "../chromes/chromes.service";
import { EngineDispatcherClient } from "../engines/engine-dispatcher.client";
import { type BrowserTaskJobPayload, KvdbService } from "../kvdb/kvdb.service";
import type { TaskRecordValue } from "../kvdb/schemas";
import { ModelsService } from "../models/models.service";
import { ResultAnalyzerService } from "../verifier/result-analyzer.service";
import { ArtifactStorageService } from "./artifact-storage.service";
import { TasksService } from "./tasks.service";

export const TASK_WORKER_OPTIONS = Symbol.for("TASK_WORKER_OPTIONS");

export interface TaskWorkerOptions {
  enableWorker?: boolean;
  concurrency?: number;
  pollIntervalMs?: number;
  lockContentionDelayMs?: number;
  reconcileIntervalMs?: number;
  fetchImpl?: typeof fetch;
}

function mapHumanReasonToStatus(reason?: HumanReason | null): TaskStatus {
  if (reason === "login_required" || reason === "login_expired") {
    return "waiting_login";
  }
  if (reason === "captcha_required" || reason === "mfa_required") {
    return "waiting_verification";
  }
  return "waiting_human";
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  const normalized = ip.toLowerCase().replace(/^::ffff:/, "");
  if (net.isIPv4(normalized)) {
    const [a, b] = normalized.split(".").map((x) => Number(x));
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b !== undefined && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b !== undefined && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  if (net.isIPv6(normalized)) {
    return (
      normalized === "::1" ||
      normalized === "::" ||
      normalized.startsWith("fe80:") ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd")
    );
  }
  return false;
}

async function isAllowedWebhookUrl(rawUrl: string): Promise<boolean> {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    if (process.env.ALLOW_PRIVATE_WEBHOOKS === "true") {
      return true;
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "0.0.0.0" ||
      host === "169.254.169.254" ||
      host.endsWith(".internal") ||
      host.endsWith(".local")
    ) {
      return false;
    }
    if (net.isIP(host)) {
      return !isPrivateOrLoopbackIp(host);
    }
    const resolved = await dns.lookup(host, { all: true }).catch(() => []);
    if (resolved.length === 0) {
      return false;
    }
    return resolved.every((entry) => !isPrivateOrLoopbackIp(entry.address));
  } catch {
    return false;
  }
}

@Injectable()
export class KvdbTaskWorker implements OnModuleInit, OnModuleDestroy {
  private readonly enableWorker: boolean;
  private readonly concurrency: number;
  private readonly pollIntervalMs: number;
  private readonly lockContentionDelayMs: number;
  private readonly reconcileIntervalMs: number;
  private readonly fetchImpl: typeof fetch;
  private worker?: Worker<BrowserTaskJobPayload>;
  private reconcileTimer?: ReturnType<typeof setInterval>;

  constructor(
    @Inject(KvdbService) private readonly kvdb: KvdbService,
    @Inject(ChromesService) private readonly chromesService: ChromesService,
    @Inject(ModelsService) private readonly modelsService: ModelsService,
    @Inject(EngineDispatcherClient) private readonly engineDispatcher: EngineDispatcherClient,
    @Inject(ArtifactStorageService) private readonly artifactStorage: ArtifactStorageService,
    @Inject(TasksService) private readonly tasksService: TasksService,
    @Optional() @Inject(ResultAnalyzerService) private readonly resultAnalyzer?: ResultAnalyzerService,
    @Optional() @Inject(Symbol.for("API_CONFIG")) apiConfig?: ApiConfig,
    @Optional() @Inject(TASK_WORKER_OPTIONS) options?: TaskWorkerOptions,
  ) {
    this.enableWorker =
      options?.enableWorker ??
      (process.env.NODE_ENV !== "test" && process.env.DISABLE_TASK_WORKER !== "true");
    this.concurrency = options?.concurrency ?? apiConfig?.TASK_WORKER_CONCURRENCY ?? 4;
    this.pollIntervalMs = options?.pollIntervalMs ?? 350;
    this.lockContentionDelayMs = options?.lockContentionDelayMs ?? 2000;
    this.reconcileIntervalMs = options?.reconcileIntervalMs ?? 60_000;
    this.fetchImpl = options?.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  onModuleInit(): void {
    if (!this.enableWorker) return;

    void this.reconcileOrphanedState().catch(() => {});
    this.reconcileTimer = setInterval(() => {
      void this.reconcileOrphanedState().catch(() => {});
    }, this.reconcileIntervalMs);

    this.worker = this.kvdb.db.worker<BrowserTaskJobPayload>(
      this.kvdb.taskQueue,
      async (job) => {
        await this.processJob(job);
      },
      {
        concurrency: this.concurrency,
        pollIntervalMs: this.pollIntervalMs,
        visibilityTimeoutMs: 60_000,
        autoHeartbeat: true,
      },
    );
    this.worker.start();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = undefined;
    }
    if (this.worker) {
      await this.worker.close();
      this.worker = undefined;
    }
  }

  /**
   * Self-heals orphaned `ai_busy` Chrome instances and interrupted `running`/`verifying` tasks
   * after worker crash or restart when no distributed lock is actively held.
   */
  async reconcileOrphanedState(): Promise<{ unlockedChromes: number; recoveredTasks: number }> {
    let unlockedChromes = 0;
    let recoveredTasks = 0;

    await this.chromesService.reconcileChromeStatuses().catch(() => 0);

    const busyChromes = await this.kvdb.chromes.findRecords({
      where: { controlMode: "ai_busy" },
    });
    for (const rec of busyChromes) {
      const lock = await this.kvdb.db
        .acquireLock(`chrome:${rec.value.id}`, { waitTimeoutMs: 0, ttlMs: 5_000 })
        .catch(() => null);
      if (!lock) continue;
      try {
        const fresh = await this.kvdb.chromes.get(rec.value.id);
        if (fresh?.controlMode === "ai_busy") {
          await this.chromesService.setControlMode(rec.value.id, "idle");
          unlockedChromes += 1;
        }
      } finally {
        await lock.release().catch(() => {});
      }
    }

    const activeTasks = await this.kvdb.tasks.findRecords({
      where: { status: { $in: ["running", "verifying"] } },
    });
    for (const rec of activeTasks) {
      const task = rec.value;
      const createdAtMs = Number(rec.columns.createdAtMs ?? Date.now());
      const lock = await this.kvdb.db
        .acquireLock(`chrome:${task.chromeId}`, { waitTimeoutMs: 0, ttlMs: 5_000 })
        .catch(() => null);
      if (!lock) continue;
      let timedOutWebhookTask: TaskRecordValue | null = null;
      try {
        const freshTask = await this.kvdb.tasks.get(task.taskId);
        if (!freshTask || (freshTask.status !== "running" && freshTask.status !== "verifying")) {
          continue;
        }
        const elapsedMs = Date.now() - Date.parse(freshTask.startedAt ?? freshTask.createdAt);
        if (Number.isFinite(elapsedMs) && elapsedMs > freshTask.timeoutMs) {
          timedOutWebhookTask = await this.finishWithError(
            freshTask,
            createdAtMs,
            "timeout",
            "TASK_TIMEOUT",
            "Task timed out during worker recovery",
          );
        } else {
          const recovered: TaskRecordValue = {
            ...freshTask,
            status: "queued",
            currentStep: "Re-queued after worker restart recovery",
            updatedAt: new Date().toISOString(),
          };
          await this.saveTask(recovered, createdAtMs);
          await this.kvdb.taskQueue.push(
            { taskId: recovered.taskId, attemptReason: "initial" },
            {
              priority: Math.max(0, 100 - recovered.priority),
              delayMs: 500,
              maxAttempts: 3,
              removeOnComplete: true,
            },
          );
        }
        recoveredTasks += 1;
      } finally {
        await lock.release().catch(() => {});
      }
      if (timedOutWebhookTask?.webhookUrl) {
        await this.sendWebhook(timedOutWebhookTask);
      }
    }

    return { unlockedChromes, recoveredTasks };
  }

  /** Preserves `human_takeover` if an operator claimed control while an AI task was running. */
  private async restoreControlModeIfNotTakeover(
    chromeId: string,
    targetMode: "idle" | "paused_waiting_human",
  ): Promise<void> {
    const latest = await this.kvdb.chromes.get(chromeId).catch(() => undefined);
    if (latest?.controlMode === "human_takeover") {
      return;
    }
    await this.chromesService.setControlMode(chromeId, targetMode).catch(() => {});
  }

  /**
   * Restarts only the specified Chrome container when `autoRestartOnIdle` is enabled,
   * controlMode is `idle` (never interrupting `human_takeover`), and this Chrome has no
   * remaining queued/running/verifying/paused tasks.
   */
  private async maybeAutoRestartIdleChrome(
    chromeId: string,
    completedTaskId: string,
  ): Promise<void> {
    const latestChrome = await this.kvdb.chromes.get(chromeId).catch(() => undefined);
    if (
      !latestChrome ||
      latestChrome.status !== "running" ||
      !latestChrome.autoRestartOnIdle ||
      latestChrome.controlMode !== "idle"
    ) {
      return;
    }
    const pendingForChrome = await this.kvdb.tasks.findRecords({
      where: {
        chromeId,
        status: {
          $in: [
            "queued",
            "running",
            "verifying",
            "waiting_login",
            "waiting_verification",
            "waiting_human",
          ],
        },
      },
      limit: 1,
    });
    if (pendingForChrome.length > 0) {
      return;
    }
    try {
      await this.chromesService.restartChrome(chromeId);
      await this.kvdb.recordAuditLog("system", "chrome.auto_restart_idle", chromeId, {
        taskId: completedTaskId,
      });
    } catch {
      // Best-effort idle memory recovery; never fail a completed task
    }
  }

  async processJob(job: Job<BrowserTaskJobPayload>): Promise<void> {
    const taskId = job.payload.taskId;
    const taskRec = await this.kvdb.tasks.getRecord(taskId);
    if (!taskRec) return;

    const task = taskRec.value;
    const createdAtMs = Number(taskRec.columns.createdAtMs ?? Date.now());
    if (TerminalTaskStatuses.has(task.status)) {
      return;
    }

    const chrome = await this.kvdb.chromes.get(task.chromeId);
    if (!chrome || chrome.status !== "running") {
      const failedTask = await this.finishWithError(
        task,
        createdAtMs,
        "failed",
        "CHROME_UNAVAILABLE",
        `Chrome '${task.chromeId}' is not running`,
      );
      if (failedTask.webhookUrl) {
        await this.sendWebhook(failedTask);
      }
      return;
    }

    // Non-blocking reschedule if Chrome is currently in human takeover or busy
    if (chrome.controlMode !== "idle") {
      await this.rescheduleLater(task, createdAtMs, `Chrome controlMode is '${chrome.controlMode}'`);
      return;
    }

    const lock = await this.kvdb.db.acquireLock(`chrome:${task.chromeId}`, {
      waitTimeoutMs: 0,
      ttlMs: 30_000,
      autoHeartbeat: true,
    });
    if (!lock) {
      await this.rescheduleLater(task, createdAtMs, "Chrome lock busy; delaying without blocking worker");
      return;
    }

    let webhookTaskToSend: TaskRecordValue | null = null;
    try {
      // Double-check state inside exclusive lock
      const freshTask = await this.kvdb.tasks.get(taskId);
      if (!freshTask || TerminalTaskStatuses.has(freshTask.status)) {
        return;
      }
      const freshChrome = await this.kvdb.chromes.get(task.chromeId);
      if (!freshChrome || freshChrome.status !== "running") {
        webhookTaskToSend = await this.finishWithError(
          freshTask,
          createdAtMs,
          "failed",
          "CHROME_UNAVAILABLE",
          `Chrome '${task.chromeId}' stopped before execution`,
        );
        return;
      }
      if (freshChrome.controlMode !== "idle") {
        await this.rescheduleLater(
          freshTask,
          createdAtMs,
          `Chrome entered '${freshChrome.controlMode}'`,
        );
        return;
      }

      await this.chromesService.setControlMode(task.chromeId, "ai_busy");

      const startedAt = freshTask.startedAt ?? new Date().toISOString();
      const runningTask: TaskRecordValue = {
        ...freshTask,
        status: "running",
        startedAt,
        currentStep: "Dispatching task to browser engine",
        progress: 10,
        updatedAt: new Date().toISOString(),
      };
      await this.saveTask(runningTask, createdAtMs);
      await this.tasksService.recordTaskEvent(
        taskId,
        "task.running",
        "running",
        "Execution started",
        undefined,
        this.tasksService.toStatusDto(runningTask),
      );

      let engineResp: EngineExecuteResponse;
      let decryptedModel: EngineExecuteRequest["model"] = null;
      try {
        const cdpWsUrl = await this.chromesService.getCdpWsUrl(task.chromeId);
        const engine = await this.kvdb.engines.get(freshTask.engineId);
        if (!engine) {
          await this.restoreControlModeIfNotTakeover(task.chromeId, "idle");
          webhookTaskToSend = await this.finishWithError(
            runningTask,
            createdAtMs,
            "failed",
            "ENGINE_ERROR",
            `Engine '${freshTask.engineId}' is not registered`,
          );
          return;
        }

        if (freshTask.modelId) {
          const modelRec = await this.modelsService.getRawModelRecord(freshTask.modelId);
          if (!modelRec) {
            await this.restoreControlModeIfNotTakeover(task.chromeId, "idle");
            webhookTaskToSend = await this.finishWithError(
              runningTask,
              createdAtMs,
              "failed",
              "MODEL_ERROR",
              `Configured AI Key / Model '${freshTask.modelId}' no longer exists`,
            );
            return;
          }
          decryptedModel = {
            id: modelRec.id,
            provider: modelRec.provider,
            modelName: freshTask.modelName || modelRec.modelName,
            baseUrl: modelRec.baseUrl,
            apiKey: this.modelsService.decryptApiKey(modelRec),
            timeoutMs: modelRec.timeoutMs,
          };
        }

        const startFromStep =
          typeof freshTask.resumeHint?.startFromStep === "number"
            ? freshTask.resumeHint.startFromStep
            : 1;
        const actionsToRun =
          freshTask.mode === "actions" && freshTask.actions && startFromStep > 1
            ? freshTask.actions.slice(startFromStep - 1)
            : freshTask.actions;

        const hasResumeContext = Boolean(
          freshTask.humanNote ||
            freshTask.resumeHint?.approved === true ||
            typeof freshTask.resumeHint?.pausedAtStep === "number" ||
            typeof freshTask.resumeHint?.finalUrl === "string",
        );

        const executePayload: EngineExecuteRequest = {
          taskId,
          mode: freshTask.mode,
          cdpWsUrl,
          targetId: freshTask.tabId,
          tabStrategy: freshTask.tabStrategy,
          ...(freshTask.closeTabOnComplete !== undefined
            ? { closeTabOnComplete: freshTask.closeTabOnComplete }
            : {}),
          instruction: freshTask.instruction,
          actions: actionsToRun,
          extractionSchema: freshTask.extractionSchema,
          sensitiveActions: freshTask.sensitiveActions,
          ...(hasResumeContext
            ? {
                resumeContext: {
                  humanNote: freshTask.humanNote ?? null,
                  approved: freshTask.resumeHint?.approved === true ? true : undefined,
                  pausedAtStep:
                    typeof freshTask.resumeHint?.pausedAtStep === "number"
                      ? freshTask.resumeHint.pausedAtStep
                      : null,
                  finalUrl:
                    typeof freshTask.resumeHint?.finalUrl === "string"
                      ? freshTask.resumeHint.finalUrl
                      : null,
                },
              }
            : {}),
          model: decryptedModel,
          limits: {
            timeoutMs: freshTask.timeoutMs,
            maxSteps: freshTask.maxSteps,
          },
        };

        let progressPolling = false;
        let progressStopped = false;
        let inFlightProgress: Promise<void> | null = null;
        let lastProgressSig = "";
        const progressTimer =
          typeof this.engineDispatcher.getProgress === "function"
            ? setInterval(() => {
                if (progressPolling || progressStopped) return;
                progressPolling = true;
                inFlightProgress = (async () => {
                  try {
                    const prog = await this.engineDispatcher.getProgress!(engine.url, taskId);
                    if (progressStopped || !prog || !prog.running) return;
                    const sig = `${prog.step}:${prog.detail ?? ""}:${prog.logs?.length ?? 0}`;
                    if (sig === lastProgressSig) return;
                    lastProgressSig = sig;
                    const latest = await this.kvdb.tasks.get(taskId);
                    if (progressStopped || !latest || latest.status !== "running") return;
                    const maxBudget = Math.max(1, prog.maxSteps ?? freshTask.maxSteps);
                    const pct = Math.min(85, Math.max(12, Math.round(10 + (prog.step / maxBudget) * 75)));
                    const updatedRunning: TaskRecordValue = {
                      ...latest,
                      progress: pct,
                      currentStep: prog.detail ?? latest.currentStep,
                      executionLog:
                        prog.logs && prog.logs.length > 0
                          ? [...freshTask.executionLog, ...prog.logs]
                          : latest.executionLog,
                      updatedAt: new Date().toISOString(),
                    };
                    if (progressStopped) return;
                    await this.saveTask(updatedRunning, createdAtMs);
                  } catch {
                    // Best-effort live progress polling
                  } finally {
                    progressPolling = false;
                    inFlightProgress = null;
                  }
                })();
              }, 1_500)
            : null;

        try {
          engineResp = await this.engineDispatcher.execute(engine.url, executePayload);
        } finally {
          progressStopped = true;
          if (progressTimer) clearInterval(progressTimer);
          if (inFlightProgress) await inFlightProgress;
        }
      } catch (err) {
        await this.restoreControlModeIfNotTakeover(task.chromeId, "idle");
        const isRetryable = err instanceof AppHttpException && err.retryable === true;
        if (isRetryable && job.attempts < job.maxAttempts) {
          const retryingTask: TaskRecordValue = {
            ...runningTask,
            status: "queued",
            currentStep: `Transient error (attempt ${job.attempts}/${job.maxAttempts}); retrying`,
            updatedAt: new Date().toISOString(),
          };
          await this.saveTask(retryingTask, createdAtMs);
          await this.tasksService.recordTaskEvent(
            taskId,
            "task.retrying",
            "queued",
            err.message,
            undefined,
            this.tasksService.toStatusDto(retryingTask),
          );
          throw err;
        }
        const errCode =
          err instanceof AppHttpException && err.code === "CHROME_UNAVAILABLE"
            ? "CHROME_UNAVAILABLE"
            : err instanceof AppHttpException && err.code === "MODEL_ERROR"
              ? "MODEL_ERROR"
              : "ENGINE_ERROR";
        webhookTaskToSend = await this.finishWithError(
          runningTask,
          createdAtMs,
          "failed",
          errCode,
          err instanceof Error ? err.message : String(err),
        );
        if (errCode !== "CHROME_UNAVAILABLE") {
          await this.maybeAutoRestartIdleChrome(task.chromeId, taskId);
        }
        return;
      }

      const startFromStep =
        typeof freshTask.resumeHint?.startFromStep === "number"
          ? freshTask.resumeHint.startFromStep
          : 1;

      // Persist artifacts into kvdb BlobStorage (guard against unexpected storage/verifier errors)
      let savedArtifacts: TaskArtifactRef[];
      try {
        savedArtifacts = await this.artifactStorage.saveInlineArtifacts(
          taskId,
          engineResp.artifacts ?? [],
        );
      } catch (err) {
        await this.restoreControlModeIfNotTakeover(task.chromeId, "idle");
        webhookTaskToSend = await this.finishWithError(
          runningTask,
          createdAtMs,
          "failed",
          "UNKNOWN_ERROR",
          `Artifact persistence failed: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      }
      const allArtifacts = [...freshTask.artifacts, ...savedArtifacts];
      const latestScreenshot =
        [...allArtifacts].reverse().find((a) => a.type === "screenshot")?.url ??
        freshTask.screenshot;
      const mergedLogs = [...freshTask.executionLog, ...(engineResp.executionLog ?? [])];

      // Check if user cancelled while engine ran
      const afterExecTask = await this.kvdb.tasks.get(taskId);
      if (afterExecTask?.status === "cancelled") {
        await this.restoreControlModeIfNotTakeover(task.chromeId, "idle");
        await this.maybeAutoRestartIdleChrome(task.chromeId, taskId);
        return;
      }

      // Handle human intervention pause
      if (engineResp.executionStatus === "needs_human") {
        const pausedStatus = mapHumanReasonToStatus(engineResp.humanReason);
        const pausedStepEntry = [...(engineResp.executionLog ?? [])]
          .reverse()
          .find((entry) => entry.status === "paused");

        const pausedTask: TaskRecordValue = {
          ...runningTask,
          status: pausedStatus,
          tabId: engineResp.targetId ?? runningTask.tabId,
          humanReason: engineResp.humanReason ?? "human_requested",
          currentStep: engineResp.summary ?? `Waiting for human (${engineResp.humanReason ?? "manual"})`,
          summary: engineResp.summary ?? runningTask.summary,
          data: engineResp.data ?? runningTask.data,
          screenshot: latestScreenshot,
          artifacts: allArtifacts,
          executionLog: mergedLogs,
          resumeHint: {
            targetId: engineResp.targetId ?? null,
            finalUrl: engineResp.finalUrl ?? null,
            pausedAtStep: pausedStepEntry ? startFromStep - 1 + pausedStepEntry.step : null,
          },
          updatedAt: new Date().toISOString(),
        };

        await this.saveTask(pausedTask, createdAtMs);
        await this.restoreControlModeIfNotTakeover(task.chromeId, "paused_waiting_human");
        await this.tasksService.recordTaskEvent(
          taskId,
          "task.needs_human",
          pausedStatus,
          pausedTask.currentStep ?? "Awaiting human intervention",
          undefined,
          this.tasksService.toStatusDto(pausedTask),
        );
        return;
      }

      // Verification stage
      const verifyingTask: TaskRecordValue = {
        ...runningTask,
        status: "verifying",
        tabId: engineResp.targetId ?? runningTask.tabId,
        progress: 90,
        currentStep: "Verifying execution outcome",
        updatedAt: new Date().toISOString(),
      };
      await this.saveTask(verifyingTask, createdAtMs);

      const analyzer = this.resultAnalyzer ?? new ResultAnalyzerService();
      let analysis;
      try {
        analysis = await analyzer.analyze({
          verificationMode: freshTask.verificationMode,
          strictVerification: freshTask.strictVerification ?? false,
          instruction: freshTask.instruction,
          extractionSchema: freshTask.extractionSchema,
          engineResponse: engineResp,
          model: decryptedModel,
        });
      } catch (err) {
        await this.restoreControlModeIfNotTakeover(task.chromeId, "idle");
        webhookTaskToSend = await this.finishWithError(
          verifyingTask,
          createdAtMs,
          "failed",
          "UNKNOWN_ERROR",
          `Result verification crashed: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      }

      // Guard against concurrent cancellation during LLM verification
      const beforeFinalSave = await this.kvdb.tasks.get(taskId);
      if (beforeFinalSave?.status === "cancelled") {
        await this.restoreControlModeIfNotTakeover(task.chromeId, "idle");
        await this.maybeAutoRestartIdleChrome(task.chromeId, taskId);
        return;
      }

      const isWaiting =
        analysis.finalStatus === "waiting_login" ||
        analysis.finalStatus === "waiting_verification" ||
        analysis.finalStatus === "waiting_human";

      const completedAt = isWaiting ? null : new Date().toISOString();
      const finalTask: TaskRecordValue = {
        ...verifyingTask,
        status: analysis.finalStatus,
        humanReason: analysis.humanReason ?? null,
        summary: engineResp.summary ?? analysis.verification.reason,
        data: engineResp.data ?? null,
        verification: analysis.verification,
        error: analysis.error,
        screenshot: latestScreenshot,
        artifacts: allArtifacts,
        executionLog: mergedLogs,
        progress: analysis.success ? 100 : verifyingTask.progress,
        currentStep: analysis.verification.reason,
        updatedAt: new Date().toISOString(),
        completedAt,
      };

      await this.saveTask(finalTask, createdAtMs);
      await this.restoreControlModeIfNotTakeover(
        task.chromeId,
        isWaiting ? "paused_waiting_human" : "idle",
      );
      await this.tasksService.recordTaskEvent(
        taskId,
        isWaiting ? "task.needs_human" : `task.${finalTask.status}`,
        finalTask.status,
        finalTask.currentStep ?? finalTask.status,
        undefined,
        this.tasksService.toStatusDto(finalTask),
      );

      if (!isWaiting && finalTask.webhookUrl) {
        webhookTaskToSend = finalTask;
      }
      if (!isWaiting) {
        await this.maybeAutoRestartIdleChrome(task.chromeId, taskId);
      }
    } finally {
      await lock.release().catch(() => {});
    }

    // Deliver webhook strictly after releasing the Chrome exclusive lock
    if (webhookTaskToSend) {
      await this.sendWebhook(webhookTaskToSend);
    }
  }

  private async rescheduleLater(
    task: TaskRecordValue,
    createdAtMs: number,
    reason: string,
  ): Promise<void> {
    const prevCount = Number(task.resumeHint?.lockWaitCount ?? 0);
    const waitStartedAtMs = Number(task.resumeHint?.lockWaitStartedAtMs ?? Date.now());
    const nextCount = prevCount + 1;
    const maxWaitMs = Math.max(task.timeoutMs, 300_000);

    if (Date.now() - waitStartedAtMs > maxWaitMs || nextCount > 60) {
      const failedTask = await this.finishWithError(
        task,
        createdAtMs,
        "failed",
        "CHROME_UNAVAILABLE",
        `Task exceeded queue wait limit while Chrome '${task.chromeId}' remained unavailable (${reason})`,
      );
      if (failedTask.webhookUrl) {
        await this.sendWebhook(failedTask);
      }
      return;
    }

    const backoffDelayMs = Math.min(30_000, this.lockContentionDelayMs * 2 ** Math.min(prevCount, 4));
    const updated: TaskRecordValue = {
      ...task,
      status: "queued",
      currentStep: `${reason} (retry #${nextCount} in ${backoffDelayMs}ms)`,
      resumeHint: {
        ...(task.resumeHint ?? {}),
        lockWaitCount: nextCount,
        lockWaitStartedAtMs: waitStartedAtMs,
      },
      updatedAt: new Date().toISOString(),
    };
    await this.saveTask(updated, createdAtMs);
    await this.kvdb.taskQueue.push(
      { taskId: task.taskId, attemptReason: "lock_retry" },
      {
        priority: Math.max(0, 100 - task.priority),
        delayMs: backoffDelayMs,
        maxAttempts: 3,
        removeOnComplete: true,
      },
    );
  }

  private async finishWithError(
    task: TaskRecordValue,
    createdAtMs: number,
    status: TaskStatus,
    code: "CHROME_UNAVAILABLE" | "ENGINE_ERROR" | "MODEL_ERROR" | "TASK_TIMEOUT" | "UNKNOWN_ERROR",
    message: string,
  ): Promise<TaskRecordValue> {
    const now = new Date().toISOString();
    const updated: TaskRecordValue = {
      ...task,
      status,
      currentStep: message,
      error: { code, message, retryable: false },
      updatedAt: now,
      completedAt: now,
    };
    await this.saveTask(updated, createdAtMs);
    await this.tasksService.recordTaskEvent(
      task.taskId,
      `task.${status}`,
      status,
      message,
      undefined,
      this.tasksService.toStatusDto(updated),
    );
    return updated;
  }

  private async saveTask(task: TaskRecordValue, createdAtMs: number): Promise<void> {
    await this.kvdb.tasks.set(task.taskId, task, {
      keys: {
        chromeId: task.chromeId,
        status: task.status,
        mode: task.mode,
        engineId: task.engineId,
        modelId: task.modelId,
        idempotencyKey: task.idempotencyKey,
        createdAtMs,
      },
    });
  }

  private async sendWebhook(task: TaskRecordValue): Promise<void> {
    if (!task.webhookUrl || !(await isAllowedWebhookUrl(task.webhookUrl))) {
      return;
    }
    const payloadJson = JSON.stringify(this.tasksService.toUnifiedResult(task));
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const signingSecret = process.env.WEBHOOK_SIGNING_SECRET?.trim();
    if (signingSecret) {
      const sig = crypto.createHmac("sha256", signingSecret).update(payloadJson, "utf8").digest("hex");
      headers["X-AI-Browser-Signature"] = `sha256=${sig}`;
    }

    const backoffMs = [0, 500, 1500];
    for (let attempt = 0; attempt < backoffMs.length; attempt++) {
      if (backoffMs[attempt]! > 0) {
        await new Promise((r) => setTimeout(r, backoffMs[attempt]));
      }
      try {
        const resp = await this.fetchImpl(task.webhookUrl, {
          method: "POST",
          headers,
          body: payloadJson,
          redirect: "error",
          signal: AbortSignal.timeout(5_000),
        });
        if (resp.ok || (resp.status >= 400 && resp.status < 500 && resp.status !== 429)) {
          return;
        }
      } catch {
        // Retry transient delivery error up to backoff limit
      }
    }
  }
}
