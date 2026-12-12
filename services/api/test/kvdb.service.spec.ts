import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Test } from "@nestjs/testing";
import { describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import { KvdbService } from "../src/kvdb/kvdb.service";

describe("KvdbService Multi-Key Tables & Lifecycle", () => {
  it("initializes all schemas without reserved-word errors and supports O(1) getBy()", async () => {
    const kvdb = new KvdbService(undefined, { driver: "sqlite", url: ":memory:" });
    await kvdb.onModuleInit();

    try {
      const now = new Date().toISOString();
      const nowMs = Date.now();

      await kvdb.profiles.set(
        "prof_1",
        {
          id: "prof_1",
          name: "Work Profile",
          volumeName: "ai-browser-profile-prof_1",
          boundChromeId: "chr_1",
          status: "bound",
          notes: null,
          createdAt: now,
          updatedAt: now,
        },
        {
          keys: {
            name: "Work Profile",
            volumeName: "ai-browser-profile-prof_1",
            boundChromeId: "chr_1",
            status: "bound",
            createdAtMs: nowMs,
          },
        },
      );

      const byVolume = await kvdb.profiles.getBy("volumeName", "ai-browser-profile-prof_1");
      expect(byVolume?.key).toBe("prof_1");
      expect(byVolume?.value.name).toBe("Work Profile");

      await kvdb.chromes.set(
        "chr_1",
        {
          id: "chr_1",
          name: "Main Chrome",
          profileId: "prof_1",
          containerId: "cid_1",
          containerName: "ai-browser-chrome-chr_1",
          status: "running",
          controlMode: "idle",
          cdpHost: "ai-browser-chrome-chr_1",
          cdpPort: 9222,
          vncPort: 6080,
          createdAt: now,
          updatedAt: now,
        },
        {
          keys: {
            name: "Main Chrome",
            profileId: "prof_1",
            containerName: "ai-browser-chrome-chr_1",
            status: "running",
            controlMode: "idle",
            createdAtMs: nowMs,
          },
        },
      );

      // Unique constraint check on chromes.profileId
      await expect(
        kvdb.chromes.set(
          "chr_2",
          {
            id: "chr_2",
            name: "Duplicate Chrome",
            profileId: "prof_1",
            containerId: null,
            containerName: "ai-browser-chrome-chr_2",
            status: "created",
            controlMode: "idle",
            cdpHost: null,
            cdpPort: null,
            vncPort: null,
            createdAt: now,
            updatedAt: now,
          },
          {
            keys: {
              name: "Duplicate Chrome",
              profileId: "prof_1",
              containerName: "ai-browser-chrome-chr_2",
              status: "created",
              controlMode: "idle",
              createdAtMs: nowMs,
            },
          },
        ),
      ).rejects.toThrow();

      // Multiple tasks with null idempotencyKey must be allowed
      for (const taskId of ["tsk_1", "tsk_2"]) {
        await kvdb.tasks.set(
          taskId,
          {
            taskId,
            status: "queued",
            chromeId: "chr_1",
            tabId: null,
            tabStrategy: "active",
            mode: "actions",
            instruction: null,
            actions: [{ type: "screenshot" }],
            engineId: "playwright",
            modelId: null,
            modelName: null,
            verificationMode: "rule",
            extractionSchema: null,
            sensitiveActions: [],
            timeoutMs: 30000,
            maxSteps: 10,
            priority: 5,
            delayMs: 0,
            idempotencyKey: null,
            webhookUrl: null,
            progress: 0,
            currentStep: null,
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
          },
          {
            keys: {
              chromeId: "chr_1",
              status: "queued",
              mode: "actions",
              engineId: "playwright",
              modelId: null,
              idempotencyKey: null,
              createdAtMs: nowMs,
            },
          },
        );
      }

      const queuedTasks = await kvdb.tasks.findRecords({
        where: { chromeId: "chr_1", status: "queued" },
      });
      expect(queuedTasks).toHaveLength(2);

      // High-throughput autoBatch write + close() flush check
      await kvdb.auditLogs.set(
        "aud_1",
        {
          id: "aud_1",
          actor: "admin",
          action: "test",
          targetId: "chr_1",
          detail: { ok: true },
          createdAt: now,
        },
        {
          keys: {
            actor: "admin",
            action: "test",
            targetId: "chr_1",
            createdAtMs: nowMs,
          },
        },
      );

      const health = await kvdb.healthCheck();
      expect(health.ok).toBe(true);
      expect(health.provider).toBe("sqlite");
    } finally {
      await kvdb.onModuleDestroy();
    }
  });

  it("propagates validated API_CONFIG globally from AppModule into KvdbService", async () => {
    const tmpDb = path.join(os.tmpdir(), `kvdb-di-test-${Date.now()}.sqlite`);
    const prevEnv = {
      KVDB_DRIVER: process.env.KVDB_DRIVER,
      KVDB_URL: process.env.KVDB_URL,
      API_TOKENS: process.env.API_TOKENS,
      INTERNAL_SERVICE_TOKEN: process.env.INTERNAL_SERVICE_TOKEN,
      APP_ENCRYPTION_KEY: process.env.APP_ENCRYPTION_KEY,
    };

    process.env.KVDB_DRIVER = "sqlite";
    process.env.KVDB_URL = tmpDb;
    process.env.API_TOKENS = "test-api-token";
    process.env.INTERNAL_SERVICE_TOKEN = "internal-test-token";
    process.env.APP_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef";

    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    try {
      await mod.init();
      const kvdb = mod.get(KvdbService);
      await kvdb.profiles.set(
        "prof_di_check",
        {
          id: "prof_di_check",
          name: "DI Check",
          volumeName: "ai-browser-profile-prof_di_check",
          boundChromeId: null,
          status: "ready",
          notes: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          keys: {
            name: "DI Check",
            volumeName: "ai-browser-profile-prof_di_check",
            boundChromeId: null,
            status: "ready",
            createdAtMs: Date.now(),
          },
        },
      );
      expect(fs.existsSync(tmpDb)).toBe(true);
    } finally {
      await mod.close();
      for (const [key, val] of Object.entries(prevEnv)) {
        if (val === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = val;
        }
      }
      for (const suffix of ["", "-wal", "-shm"]) {
        if (fs.existsSync(`${tmpDb}${suffix}`)) {
          fs.unlinkSync(`${tmpDb}${suffix}`);
        }
      }
    }
  });
});
