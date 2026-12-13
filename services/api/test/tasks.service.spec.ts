import { describe, expect, it, vi } from "vitest";
import type { BrowserManagerClient } from "../src/browser-manager/browser-manager.client";
import { ChromesService } from "../src/chromes/chromes.service";
import { CryptoService } from "../src/common/crypto.service";
import type { EngineDispatcherClient } from "../src/engines/engine-dispatcher.client";
import { EnginesService } from "../src/engines/engines.service";
import { KvdbService } from "../src/kvdb/kvdb.service";
import { ModelsService } from "../src/models/models.service";
import { ProfilesService } from "../src/profiles/profiles.service";
import { TasksService } from "../src/tasks/tasks.service";

describe("TasksService (Full Async, Idempotency & Cancel)", () => {
  const hexKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  it("enqueues tasks immediately with idempotency deduplication and supports queued cancel", async () => {
    const kvdb = new KvdbService(undefined, { driver: "sqlite", url: ":memory:" });
    await kvdb.onModuleInit();

    try {
      const bmMock = {
        ensureProfileVolume: vi.fn().mockResolvedValue({ profileId: "p1", volumeName: "v1" }),
        createChrome: vi.fn().mockResolvedValue({
          chromeId: "chr_1",
          profileId: "p1",
          containerId: "cid_1",
          containerName: "ai-browser-chrome-chr_1",
          status: "running",
          cdpHost: "ai-browser-chrome-chr_1",
          cdpPort: 9222,
          vncPort: 6080,
          webSocketDebuggerUrl: "ws://ai-browser-chrome-chr_1:9222/devtools/browser/1",
        }),
        listTabs: vi.fn().mockResolvedValue([
          { id: "TAB1", targetId: "TAB1", title: "Home", url: "https://example.com", type: "page" },
        ]),
      } as unknown as BrowserManagerClient;

      const dispatcherMock = {
        cancel: vi.fn().mockResolvedValue({ cancelled: true }),
      } as unknown as EngineDispatcherClient;

      const profiles = new ProfilesService(kvdb, bmMock);
      const chromes = new ChromesService(kvdb, bmMock, profiles);
      await chromes.createChrome({ id: "chr_1", name: "Chrome 1", profileMode: "new", autoStart: true });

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

      const first = await tasks.createTask({
        chromeId: "chr_1",
        tabStrategy: "active",
        mode: "actions",
        actions: [{ type: "goto", url: "https://example.com" }],
        idempotencyKey: "idem-001",
        timeoutMs: 30000,
        maxSteps: 10,
        priority: 8,
        delayMs: 0,
      });

      const second = await tasks.createTask({
        chromeId: "chr_1",
        tabStrategy: "active",
        mode: "actions",
        actions: [{ type: "goto", url: "https://example.com" }],
        idempotencyKey: "idem-001",
        timeoutMs: 30000,
        maxSteps: 10,
        priority: 8,
        delayMs: 0,
      });

      expect(first.status).toBe("queued");
      expect(second.taskId).toBe(first.taskId);

      const stats = await tasks.getQueueStats();
      expect(stats.waiting).toBe(1);

      const pendingResult = await tasks.getTaskResult(first.taskId);
      expect(pendingResult.ready).toBe(false);
      expect(pendingResult.status).toBe("queued");

      const cancelled = await tasks.cancelTask(first.taskId);
      expect(cancelled.status).toBe("cancelled");

      const doneResult = await tasks.getTaskResult(first.taskId);
      expect(doneResult.ready).toBe(true);
      expect(doneResult.error?.code).toBe("TASK_CANCELLED");

      // Test AI Key routing precedence: explicit task model > profile defaultModelId > global default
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
      const globalKey = await models.createModel({
        name: "global-deepseek",
        provider: "deepseek",
        modelName: "deepseek-chat",
        apiKey: "sk-global-123456",
        isDefault: true,
      });
      const profileKey = await models.createModel({
        name: "profile-nvidia",
        provider: "nvidia",
        modelName: "meta/llama-3.3-70b-instruct",
        apiKey: "nvapi-profile-123456",
        isDefault: false,
      });
      const taskKey = await models.createModel({
        name: "task-custom",
        provider: "openai_compatible",
        modelName: "custom-model",
        baseUrl: "https://custom.example.com/v1",
        apiKey: "sk-custom-123456",
        isDefault: false,
      });

      const chrRec = await chromes.getChromeRecord("chr_1");
      // 1) Without profile binding, falls back to global default
      const tGlobal = await tasks.createTask({
        chromeId: "chr_1",
        tabStrategy: "active",
        mode: "natural",
        instruction: "Check global key",
      });
      expect((await tasks.getTaskStatus(tGlobal.taskId)).model).toBe(globalKey.modelName);

      // 2) With profile binding, uses profile's defaultModelId instead of global default
      await profiles.updateProfile(chrRec.profileId, { defaultModelId: profileKey.id });
      const tProfile = await tasks.createTask({
        chromeId: "chr_1",
        tabStrategy: "active",
        mode: "natural",
        instruction: "Check profile key",
      });
      const tProfileRecord = await kvdb.tasks.get(tProfile.taskId);
      expect(tProfileRecord?.modelId).toBe(profileKey.id);

      // 3) Explicit task override beats profile binding
      const tExplicit = await tasks.createTask({
        chromeId: "chr_1",
        tabStrategy: "active",
        mode: "natural",
        instruction: "Check explicit task key",
        modelId: taskKey.id,
      });
      const tExplicitRecord = await kvdb.tasks.get(tExplicit.taskId);
      expect(tExplicitRecord?.modelId).toBe(taskKey.id);

      // 4) Per-task modelName override keeps the bound key group but switches modelName
      const tModelOverride = await tasks.createTask({
        chromeId: "chr_1",
        tabStrategy: "active",
        mode: "natural",
        instruction: "Check per-task modelName override",
        modelName: "nvidia/nemotron-3.5-lightning-30b-a3b",
      });
      const tOverrideRecord = await kvdb.tasks.get(tModelOverride.taskId);
      expect(tOverrideRecord?.modelId).toBe(profileKey.id);
      expect(tOverrideRecord?.modelName).toBe("nvidia/nemotron-3.5-lightning-30b-a3b");

      // 5) listTasks respects limit and retryTask clones configuration into a fresh 202 queued task
      const limited = await tasks.listTasks({ limit: 2 });
      expect(limited).toHaveLength(2);

      const retried = await tasks.retryTask(tModelOverride.taskId);
      expect(retried.status).toBe("queued");
      expect(retried.taskId).not.toBe(tModelOverride.taskId);
      const retriedRecord = await kvdb.tasks.get(retried.taskId);
      expect(retriedRecord?.instruction).toBe("Check per-task modelName override");
      expect(retriedRecord?.modelId).toBe(profileKey.id);
      expect(retriedRecord?.modelName).toBe("nvidia/nemotron-3.5-lightning-30b-a3b");

      // 6) getTaskHistory, listAuditLogs, deleteTask, and cleanupTasks
      const history = await tasks.getTaskHistory(first.taskId);
      expect(history.map((e) => e.eventType)).toEqual(["task.queued", "task.cancelled"]);

      const audits = await tasks.listAuditLogs({ limit: 10 });
      expect(audits.some((a) => a.action === "task.retry" && a.targetId === retried.taskId)).toBe(true);
      expect(audits.some((a) => a.action === "task.cancel" && a.targetId === first.taskId)).toBe(true);

      // Non-terminal task cannot be deleted
      await expect(tasks.deleteTask(retried.taskId)).rejects.toMatchObject({ status: 409 });

      // Terminal task can be deleted along with its events
      const delRes = await tasks.deleteTask(first.taskId);
      expect(delRes).toEqual({ deleted: true, taskId: first.taskId });
      await expect(tasks.getTaskStatus(first.taskId)).rejects.toMatchObject({ status: 404 });

      // Cleanup terminal tasks with olderThanDays: 0
      await tasks.cancelTask(tGlobal.taskId);
      const cleanupRes = await tasks.cleanupTasks(0);
      expect(cleanupRes.deletedCount).toBeGreaterThanOrEqual(1);

      // Programmatic dispatch by profileId + AI alias name
      const byProfile = await tasks.createTask({
        profileId: chrRec.profileId,
        tabStrategy: "active",
        mode: "natural",
        instruction: "Run via profileId and AI alias",
        model: "task-custom",
        closeTabOnComplete: true,
      });
      const byProfileRec = await kvdb.tasks.get(byProfile.taskId);
      expect(byProfileRec?.chromeId).toBe("chr_1");
      expect(byProfileRec?.modelId).toBe(taskKey.id);
      expect(byProfileRec?.closeTabOnComplete).toBe(true);

      const retriedClose = await tasks.retryTask(byProfile.taskId);
      const retriedCloseRec = await kvdb.tasks.get(retriedClose.taskId);
      expect(retriedCloseRec?.closeTabOnComplete).toBe(true);
    } finally {
      await kvdb.onModuleDestroy();
    }
  });
});
