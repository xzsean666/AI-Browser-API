import { describe, expect, it, vi } from "vitest";
import type { BrowserManagerClient } from "../src/browser-manager/browser-manager.client";
import { ChromesService } from "../src/chromes/chromes.service";
import { CryptoService } from "../src/common/crypto.service";
import type { EngineDispatcherClient } from "../src/engines/engine-dispatcher.client";
import { EnginesService } from "../src/engines/engines.service";
import { KvdbService } from "../src/kvdb/kvdb.service";
import { ModelsService } from "../src/models/models.service";
import { ProfilesService } from "../src/profiles/profiles.service";
import { SchedulesService } from "../src/schedules/schedules.service";
import { TasksService } from "../src/tasks/tasks.service";

describe("SchedulesService (Profile + AI Recurring Automation)", () => {
  const hexKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  it("creates cron/interval schedules targeting a Profile + AI and triggers async tasks", async () => {
    const kvdb = new KvdbService(undefined, { driver: "sqlite", url: ":memory:" });
    await kvdb.onModuleInit();

    try {
      const bmMock = {
        ensureProfileVolume: vi.fn().mockResolvedValue({ profileId: "p1", volumeName: "v1" }),
        createChrome: vi.fn().mockResolvedValue({
          chromeId: "chr_s1",
          profileId: "p1",
          containerId: "cid_s1",
          containerName: "ai-browser-chrome-chr_s1",
          status: "running",
          cdpHost: "ai-browser-chrome-chr_s1",
          cdpPort: 9222,
          vncPort: 6080,
          webSocketDebuggerUrl: "ws://ai-browser-chrome-chr_s1:9222/devtools/browser/1",
        }),
        startChrome: vi.fn().mockResolvedValue({
          chromeId: "chr_s1",
          status: "running",
        }),
        stopChrome: vi.fn().mockResolvedValue({
          chromeId: "chr_s1",
          status: "stopped",
        }),
      } as unknown as BrowserManagerClient;

      const dispatcherMock = {
        cancel: vi.fn().mockResolvedValue({ cancelled: true }),
      } as unknown as EngineDispatcherClient;

      const profiles = new ProfilesService(kvdb, bmMock);
      const chromes = new ChromesService(kvdb, bmMock, profiles);
      const models = new ModelsService(kvdb, new CryptoService(undefined, hexKey));
      const engines = new EnginesService(kvdb, dispatcherMock, undefined, {
        enableHealthWorker: false,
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

      const ai1 = await models.createModel({
        name: "AI1",
        provider: "openai",
        modelName: "gpt-4o",
        apiKey: "sk-key1-123456",
      });
      const ai2 = await models.createModel({
        name: "AI2",
        provider: "openai",
        modelName: "gpt-4o-mini",
        sourceModelId: ai1.id,
      });
      expect(ai2.keyFingerprint).toBe(ai1.keyFingerprint);

      const chr = await chromes.createChrome({
        id: "chr_s1",
        name: "Schedule Chrome",
        profileMode: "new",
        autoStart: true,
      });

      const tasks = new TasksService(kvdb, chromes, models, engines, dispatcherMock);
      const schedules = new SchedulesService(
        kvdb,
        profiles,
        chromes,
        models,
        engines,
        tasks,
        { enableWorker: false },
      );

      const created = await schedules.createSchedule({
        name: "Hourly Account Check",
        profileId: chr.profileId,
        modelId: ai2.id,
        mode: "natural",
        instruction: "Check dashboard status",
        scheduleType: "cron",
        cron: "0 * * * *",
        enabled: true,
        autoStartChrome: true,
      });
      expect(created.profileId).toBe(chr.profileId);
      expect(created.modelId).toBe(ai2.id);
      expect(created.nextRunAt).toBeTruthy();

      const listed = await schedules.listSchedules();
      expect(listed).toHaveLength(1);

      // Manual run triggers a queued task with AI2 on bound Chrome
      const runRes = await schedules.triggerSchedule(created.id, { manual: true });
      expect(runRes.triggered).toBe(true);
      expect(runRes.task?.status).toBe("queued");

      const taskRec = await kvdb.tasks.get(runRes.task!.taskId);
      expect(taskRec?.chromeId).toBe(chr.id);
      expect(taskRec?.modelId).toBe(ai2.id);

      const updatedSched = await schedules.getSchedule(created.id);
      expect(updatedSched.runCount).toBe(1);
      expect(updatedSched.lastTaskId).toBe(runRes.task!.taskId);

      // Disable schedule -> automatic trigger skips cleanly
      const disabled = await schedules.updateSchedule(created.id, { enabled: false });
      expect(disabled.enabled).toBe(false);
      expect(disabled.nextRunAt).toBeNull();

      const skipped = await schedules.triggerSchedule(created.id, { manual: false });
      expect(skipped.triggered).toBe(false);

      // Re-enable and auto-start stopped Chrome when triggered
      await schedules.updateSchedule(created.id, {
        enabled: true,
        scheduleType: "interval",
        everyMinutes: 15,
      });
      await chromes.stopChrome(chr.id);
      const autoStartedRun = await schedules.triggerSchedule(created.id, { manual: false });
      expect(autoStartedRun.triggered).toBe(true);
      expect(bmMock.startChrome).toHaveBeenCalledWith(chr.id);

      // Delete removes schedule cleanly
      const del = await schedules.deleteSchedule(created.id);
      expect(del).toEqual({ deleted: true, id: created.id });
      expect(await schedules.listSchedules()).toHaveLength(0);
    } finally {
      await kvdb.onModuleDestroy();
    }
  });
});
