import { describe, expect, it, vi } from "vitest";
import type { BrowserManagerClient } from "../src/browser-manager/browser-manager.client";
import { ChromesService } from "../src/chromes/chromes.service";
import { CryptoService } from "../src/common/crypto.service";
import type { EngineDispatcherClient } from "../src/engines/engine-dispatcher.client";
import { EnginesService } from "../src/engines/engines.service";
import { KvdbService } from "../src/kvdb/kvdb.service";
import { ModelsService } from "../src/models/models.service";
import { ProfilesService } from "../src/profiles/profiles.service";
import { ArtifactStorageService } from "../src/tasks/artifact-storage.service";
import { KvdbTaskWorker } from "../src/tasks/kvdb-task.worker";
import { TasksService } from "../src/tasks/tasks.service";
import { ResultAnalyzerService } from "../src/verifier/result-analyzer.service";

describe("KvdbTaskWorker (Chrome Mutex, Delay Reschedule & Human Approve/Reject)", () => {
  const hexKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  it("reschedules non-blockingly when Chrome is in human_takeover and completes sensitive approve cycle", async () => {
    const kvdb = new KvdbService(undefined, { driver: "sqlite", url: ":memory:" });
    await kvdb.onModuleInit();

    try {
      const bmMock = {
        ensureProfileVolume: vi.fn().mockResolvedValue({ profileId: "p1", volumeName: "v1" }),
        createChrome: vi.fn().mockResolvedValue({
          chromeId: "chr_w",
          profileId: "p1",
          containerId: "cid_1",
          containerName: "ai-browser-chrome-chr_w",
          status: "running",
          cdpHost: "ai-browser-chrome-chr_w",
          cdpPort: 9222,
          vncPort: 6080,
          webSocketDebuggerUrl: "ws://ai-browser-chrome-chr_w:9222/devtools/browser/1",
        }),
        getChromeStatus: vi.fn().mockResolvedValue({
          status: "running",
          webSocketDebuggerUrl: "ws://ai-browser-chrome-chr_w:9222/devtools/browser/1",
        }),
      } as unknown as BrowserManagerClient;

      const executeMock = vi
        .fn()
        .mockResolvedValueOnce({
          taskId: "",
          executionStatus: "needs_human",
          humanReason: "sensitive_action",
          targetId: "T1",
          finalUrl: "https://shop.example/checkout",
          summary: "Paused before payment click",
          artifacts: [
            {
              type: "screenshot",
              mimeType: "image/png",
              filename: "paused.png",
              contentBase64: Buffer.from("png1").toString("base64"),
            },
          ],
          executionLog: [
            { step: 1, timestamp: new Date().toISOString(), action: "goto", status: "ok" },
            { step: 2, timestamp: new Date().toISOString(), action: "click", status: "paused" },
          ],
        })
        .mockResolvedValueOnce({
          taskId: "",
          executionStatus: "completed",
          targetId: "T1",
          finalUrl: "https://shop.example/done",
          pageTitle: "Order Confirmed",
          httpStatus: 200,
          pageTextSnippet: "Order #1001 confirmed",
          summary: "Order submitted",
          data: { orderId: "1001" },
          artifacts: [
            {
              type: "screenshot",
              mimeType: "image/png",
              filename: "done.png",
              contentBase64: Buffer.from("png2").toString("base64"),
            },
          ],
          executionLog: [{ step: 1, timestamp: new Date().toISOString(), action: "click", status: "ok" }],
        });

      const dispatcherMock = {
        execute: executeMock,
        cancel: vi.fn().mockResolvedValue({ cancelled: true }),
      } as unknown as EngineDispatcherClient;

      const profiles = new ProfilesService(kvdb, bmMock);
      const chromes = new ChromesService(kvdb, bmMock, profiles);
      await chromes.createChrome({ id: "chr_w", name: "Worker Chrome", profileMode: "new", autoStart: true });

      const models = new ModelsService(kvdb, new CryptoService(undefined, hexKey));
      const engines = new EnginesService(kvdb, dispatcherMock, undefined, { enableHealthWorker: false });
      await engines.syncSeedEngines([
        {
          id: "playwright",
          name: "Playwright",
          url: "http://playwright-worker:3003",
          modes: ["actions"],
          defaultForModes: ["actions"],
          maxConcurrency: 4,
          enabled: true,
        },
      ]);

      const tasks = new TasksService(kvdb, chromes, models, engines, dispatcherMock);
      const artifacts = new ArtifactStorageService(kvdb);
      const worker = new KvdbTaskWorker(
        kvdb,
        chromes,
        models,
        dispatcherMock,
        artifacts,
        tasks,
        new ResultAnalyzerService(),
        undefined,
        { enableWorker: false, lockContentionDelayMs: 500 },
      );

      // 1. Place Chrome in human_takeover -> worker must reschedule non-blockingly
      await chromes.takeoverChrome("chr_w");
      const accepted = await tasks.createTask({
        chromeId: "chr_w",
        tabStrategy: "active",
        mode: "actions",
        actions: [
          { type: "goto", url: "https://shop.example/checkout" },
          { type: "click", selector: "#pay", sensitive: true },
        ],
        timeoutMs: 30000,
        maxSteps: 10,
        priority: 5,
        delayMs: 0,
      });

      const job1 = await kvdb.taskQueue.pop();
      expect(job1).toBeDefined();
      await worker.processJob(job1!);
      await kvdb.taskQueue.ack(job1!.id, job1!.lockToken!);

      expect(executeMock).not.toHaveBeenCalled();
      const statsAfterTakeover = await kvdb.taskQueue.getStats();
      expect(statsAfterTakeover.delayed).toBe(1);

      // 2. Release takeover and process -> hits needs_human (sensitive_action)
      await chromes.releaseChrome("chr_w");
      await worker.processJob({
        id: "manual_run_1",
        state: "active",
        priority: 95,
        runAt: Date.now(),
        attempts: 1,
        maxAttempts: 3,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        payload: { taskId: accepted.taskId },
      });

      const pausedStatus = await tasks.getTaskStatus(accepted.taskId);
      expect(pausedStatus.status).toBe("waiting_human");
      expect(pausedStatus.humanReason).toBe("sensitive_action");
      expect((await chromes.getChrome("chr_w")).controlMode).toBe("paused_waiting_human");

      // 3. Approve -> re-queues and executes remaining step -> success
      const approved = await tasks.approveTask(accepted.taskId, { note: "Proceed payment" });
      expect(approved.status).toBe("queued");
      expect((await chromes.getChrome("chr_w")).controlMode).toBe("idle");

      await worker.processJob({
        id: "manual_run_2",
        state: "active",
        priority: 95,
        runAt: Date.now(),
        attempts: 1,
        maxAttempts: 3,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        payload: { taskId: accepted.taskId, attemptReason: "approve" },
      });

      const finalResult = await tasks.getTaskResult(accepted.taskId);
      expect(finalResult.ready).toBe(true);
      expect(finalResult.success).toBe(true);
      expect(finalResult.status).toBe("success");
      expect(finalResult.data).toEqual({ orderId: "1001" });
      expect(finalResult.artifacts.length).toBe(2);
      expect((await chromes.getChrome("chr_w")).controlMode).toBe("idle");
      expect(executeMock).toHaveBeenLastCalledWith(
        expect.any(String),
        expect.objectContaining({
          resumeContext: expect.objectContaining({
            humanNote: "Proceed payment",
            approved: true,
            pausedAtStep: 2,
            finalUrl: "https://shop.example/checkout",
          }),
        }),
      );
    } finally {
      await kvdb.onModuleDestroy();
    }
  });

  it("reconciles orphaned ai_busy Chromes, preserves concurrent human_takeover, and retries transient engine errors", async () => {
    const kvdb = new KvdbService(undefined, { driver: "sqlite", url: ":memory:" });
    await kvdb.onModuleInit();

    try {
      const bmMock = {
        ensureProfileVolume: vi.fn().mockResolvedValue({ profileId: "p1", volumeName: "v1" }),
        createChrome: vi.fn().mockResolvedValue({
          chromeId: "chr_rec",
          profileId: "p1",
          containerId: "cid_rec",
          containerName: "ai-browser-chrome-chr_rec",
          status: "running",
          cdpHost: "ai-browser-chrome-chr_rec",
          cdpPort: 9222,
          vncPort: 6080,
          webSocketDebuggerUrl: "ws://ai-browser-chrome-chr_rec:9222/devtools/browser/1",
        }),
        getChromeStatus: vi.fn().mockResolvedValue({
          chromeId: "chr_rec",
          status: "running",
          cdpHost: "ai-browser-chrome-chr_rec",
          cdpPort: 9222,
          vncPort: 6080,
          webSocketDebuggerUrl: "ws://ai-browser-chrome-chr_rec:9222/devtools/browser/1",
        }),
      } as unknown as BrowserManagerClient;

      const profiles = new ProfilesService(kvdb, bmMock);
      const chromes = new ChromesService(kvdb, bmMock, profiles);
      await chromes.createChrome({ id: "chr_rec", name: "Reconcile Chrome", profileMode: "new", autoStart: true });
      await chromes.setControlMode("chr_rec", "ai_busy");

      const { AppHttpException } = await import("../src/common/http-exception.filter");
      const executeMock = vi
        .fn()
        .mockImplementationOnce(async () => {
          // Simulate operator claiming human_takeover while task is running
          await chromes.takeoverChrome("chr_rec");
          return {
            taskId: "",
            executionStatus: "completed",
            targetId: "T1",
            finalUrl: "https://example.com",
            summary: "Completed during takeover",
            artifacts: [],
            executionLog: [],
          };
        })
        .mockRejectedValueOnce(new AppHttpException(502, "ENGINE_ERROR", "Temporary 502", undefined, true));

      const dispatcherMock = {
        execute: executeMock,
        cancel: vi.fn().mockResolvedValue({ cancelled: true }),
      } as unknown as EngineDispatcherClient;

      const models = new ModelsService(kvdb, new CryptoService(undefined, hexKey));
      const engines = new EnginesService(kvdb, dispatcherMock, undefined, { enableHealthWorker: false });
      await engines.syncSeedEngines([
        {
          id: "playwright",
          name: "Playwright",
          url: "http://playwright-worker:3003",
          modes: ["actions"],
          defaultForModes: ["actions"],
          maxConcurrency: 4,
          enabled: true,
        },
      ]);

      const tasks = new TasksService(kvdb, chromes, models, engines, dispatcherMock);
      const artifacts = new ArtifactStorageService(kvdb);
      const worker = new KvdbTaskWorker(
        kvdb,
        chromes,
        models,
        dispatcherMock,
        artifacts,
        tasks,
        new ResultAnalyzerService(),
        undefined,
        { enableWorker: false, lockContentionDelayMs: 100 },
      );

      // 1. Orphaned ai_busy without active lock must self-heal to idle
      const recSummary = await worker.reconcileOrphanedState();
      expect(recSummary.unlockedChromes).toBe(1);
      expect((await chromes.getChrome("chr_rec")).controlMode).toBe("idle");

      // 2. Task finishing while operator initiated human_takeover must NOT overwrite controlMode back to idle
      const t1 = await tasks.createTask({
        chromeId: "chr_rec",
        tabStrategy: "active",
        mode: "actions",
        actions: [{ type: "goto", url: "https://example.com" }],
      });
      await worker.processJob({
        id: "j_takeover",
        state: "active",
        priority: 95,
        runAt: Date.now(),
        attempts: 1,
        maxAttempts: 3,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        payload: { taskId: t1.taskId },
      });
      expect((await tasks.getTaskStatus(t1.taskId)).status).toBe("success");
      expect((await chromes.getChrome("chr_rec")).controlMode).toBe("human_takeover");

      // 3. Release and test retryable ENGINE_ERROR rethrows on attempt 1/3 and keeps status queued
      await chromes.releaseChrome("chr_rec");
      const t2 = await tasks.createTask({
        chromeId: "chr_rec",
        tabStrategy: "active",
        mode: "actions",
        actions: [{ type: "goto", url: "https://example.com" }],
      });
      await expect(
        worker.processJob({
          id: "j_retry",
          state: "active",
          priority: 95,
          runAt: Date.now(),
          attempts: 1,
          maxAttempts: 3,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          payload: { taskId: t2.taskId },
        }),
      ).rejects.toThrow("Temporary 502");
      expect((await tasks.getTaskStatus(t2.taskId)).status).toBe("queued");

      // 4. Task referencing a deleted model fails explicitly with MODEL_ERROR
      const tempModel = await models.createModel({
        name: "ephemeral-model",
        provider: "openai",
        modelName: "gpt-4o-mini",
        apiKey: "sk-ephemeral-123456",
      });
      await engines.syncSeedEngines([
        {
          id: "browser-use",
          name: "Browser Use",
          url: "http://browser-use-worker:8000",
          modes: ["natural"],
          defaultForModes: ["natural"],
          maxConcurrency: 2,
          enabled: true,
        },
      ]);
      const tDeletedModel = await tasks.createTask({
        chromeId: "chr_rec",
        tabStrategy: "active",
        mode: "natural",
        instruction: "Run with ephemeral model",
        modelId: tempModel.id,
      });
      await models.deleteModel(tempModel.id);

      await worker.processJob({
        id: "j_deleted_model",
        state: "active",
        priority: 95,
        runAt: Date.now(),
        attempts: 1,
        maxAttempts: 3,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        payload: { taskId: tDeletedModel.taskId },
      });
      const deletedModelRes = await tasks.getTaskResult(tDeletedModel.taskId);
      expect(deletedModelRes.status).toBe("failed");
      expect(deletedModelRes.error?.code).toBe("MODEL_ERROR");
      expect((await chromes.getChrome("chr_rec")).controlMode).toBe("idle");

      // 5. Mid-flight getCdpWsUrl failure resets ai_busy back to idle and marks task failed
      vi.spyOn(bmMock, "getChromeStatus").mockRejectedValueOnce(
        new AppHttpException(503, "CHROME_UNAVAILABLE", "CDP down", undefined, true),
      );
      const tCdpFail = await tasks.createTask({
        chromeId: "chr_rec",
        tabStrategy: "active",
        mode: "actions",
        actions: [{ type: "goto", url: "https://example.com" }],
      });
      await expect(
        worker.processJob({
          id: "j_cdp_fail",
          state: "active",
          priority: 95,
          runAt: Date.now(),
          attempts: 1,
          maxAttempts: 3,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          payload: { taskId: tCdpFail.taskId },
        }),
      ).rejects.toThrow("CDP down");
      expect((await chromes.getChrome("chr_rec")).controlMode).toBe("idle");

      // Attempt 3/3 (exhausted) marks task failed instead of staying running
      vi.spyOn(bmMock, "getChromeStatus").mockRejectedValueOnce(
        new AppHttpException(503, "CHROME_UNAVAILABLE", "CDP permanently down", undefined, true),
      );
      await worker.processJob({
        id: "j_cdp_fail_final",
        state: "active",
        priority: 95,
        runAt: Date.now(),
        attempts: 3,
        maxAttempts: 3,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        payload: { taskId: tCdpFail.taskId },
      });
      const cdpFailRes = await tasks.getTaskResult(tCdpFail.taskId);
      expect(cdpFailRes.status).toBe("failed");
      expect(cdpFailRes.error?.code).toBe("CHROME_UNAVAILABLE");
      expect((await chromes.getChrome("chr_rec")).controlMode).toBe("idle");

      // 6. Task cancelled while verifying must remain cancelled instead of being overwritten
      executeMock.mockResolvedValueOnce({
        taskId: "",
        executionStatus: "completed",
        targetId: "T1",
        finalUrl: "https://example.com",
        summary: "Done",
        artifacts: [],
        executionLog: [],
      });
      const tCancelVerify = await tasks.createTask({
        chromeId: "chr_rec",
        tabStrategy: "active",
        mode: "actions",
        actions: [{ type: "goto", url: "https://example.com" }],
      });
      const analyzerInstance = (worker as unknown as { resultAnalyzer: ResultAnalyzerService }).resultAnalyzer;
      vi.spyOn(analyzerInstance, "analyze").mockImplementationOnce(async () => {
        await tasks.cancelTask(tCancelVerify.taskId);
        return {
          finalStatus: "success",
          success: true,
          verification: { mode: "rule", passed: true, confidence: 1, reason: "ok", checks: [] },
          error: null,
        };
      });
      await worker.processJob({
        id: "j_cancel_verify",
        state: "active",
        priority: 95,
        runAt: Date.now(),
        attempts: 1,
        maxAttempts: 3,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        payload: { taskId: tCancelVerify.taskId },
      });
      expect((await tasks.getTaskStatus(tCancelVerify.taskId)).status).toBe("cancelled");
      expect((await chromes.getChrome("chr_rec")).controlMode).toBe("idle");
    } finally {
      await kvdb.onModuleDestroy();
    }
  });
});
