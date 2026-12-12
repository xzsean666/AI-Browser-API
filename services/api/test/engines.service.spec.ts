import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AppHttpException } from "../src/common/http-exception.filter";
import { EngineDispatcherClient } from "../src/engines/engine-dispatcher.client";
import { EnginesService, parseEnginesYaml } from "../src/engines/engines.service";
import { KvdbService } from "../src/kvdb/kvdb.service";

describe("EnginesService", () => {
  it("parses config/engines.yml and preserves admin default selections on resync", async () => {
    const configPath = path.resolve(__dirname, "../../../config/engines.yml");
    const yamlContent = fs.readFileSync(configPath, "utf8");
    const parsed = parseEnginesYaml(yamlContent);
    expect(parsed.map((e) => e.id)).toEqual(["playwright", "browser-use"]);

    const kvdb = new KvdbService(undefined, { driver: "sqlite", url: ":memory:" });
    await kvdb.onModuleInit();

    try {
      const dispatcher = {
        checkHealth: vi.fn().mockResolvedValue({
          engineId: "playwright",
          version: "0.1.0",
          status: "ok",
          modes: ["actions"],
          activeTasks: 0,
          maxConcurrency: 4,
        }),
      } as unknown as EngineDispatcherClient;

      const service = new EnginesService(kvdb, dispatcher, undefined, {
        configPath,
        enableHealthWorker: false,
      });

      await service.syncFromConfigFile();
      await service.syncSeedEngines([
        ...parsed,
        {
          id: "skyvern",
          name: "Skyvern",
          url: "http://skyvern:8010",
          modes: ["natural"],
          defaultForModes: [],
          maxConcurrency: 2,
          enabled: true,
        },
      ]);

      // Admin switches default natural engine to skyvern
      const updated = await service.setDefaultEngine("skyvern", "natural");
      expect(updated.isDefaultForModes).toContain("natural");

      // Re-sync from config/engines.yml must NOT override admin default
      await service.syncSeedEngines([
        ...parsed,
        {
          id: "skyvern",
          name: "Skyvern",
          url: "http://skyvern:8010",
          modes: ["natural"],
          defaultForModes: [],
          maxConcurrency: 2,
          enabled: true,
        },
      ]);
      const skyvernAfter = await service.getEngineById("skyvern");
      const buAfter = await service.getEngineById("browser-use");
      expect(skyvernAfter.isDefaultForModes).toEqual(["natural"]);
      expect(buAfter.isDefaultForModes).toEqual([]);

      // Setting default for unsupported mode must throw 400
      await expect(service.setDefaultEngine("playwright", "natural")).rejects.toThrowError(
        AppHttpException,
      );

      // Failover: when default natural engine (skyvern) becomes unhealthy, resolveEngineForTask picks healthy browser-use
      const skyRec = await kvdb.engines.getRecord("skyvern");
      const buRec = await kvdb.engines.getRecord("browser-use");
      await kvdb.engines.set("skyvern", { ...skyRec!.value, status: "unhealthy" }, { keys: { ...skyRec!.columns, status: "unhealthy" } });
      await kvdb.engines.set("browser-use", { ...buRec!.value, status: "healthy" }, { keys: { ...buRec!.columns, status: "healthy" } });
      const resolved = await service.resolveEngineForTask("natural");
      expect(resolved.id).toBe("browser-use");
    } finally {
      await kvdb.onModuleDestroy();
    }
  });
});
