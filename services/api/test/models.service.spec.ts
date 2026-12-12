import { describe, expect, it } from "vitest";
import { CryptoService } from "../src/common/crypto.service";
import { KvdbService } from "../src/kvdb/kvdb.service";
import { ModelsService } from "../src/models/models.service";

describe("ModelsService", () => {
  const hexKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  it("creates, masks, updates without losing secret, and atomically switches defaults", async () => {
    const kvdb = new KvdbService(undefined, { driver: "sqlite", url: ":memory:" });
    await kvdb.onModuleInit();

    try {
      const crypto = new CryptoService(undefined, hexKey);
      const service = new ModelsService(kvdb, crypto);

      const m1 = await service.createModel({
        name: "deepseek-main",
        provider: "deepseek",
        modelName: "deepseek-chat",
        apiKey: "sk-deepseek-1234567890",
        isDefault: true,
        timeoutMs: 45000,
      });

      expect(m1.apiKeyMasked).toBe("sk-d****7890");
      expect(m1.isDefault).toBe(true);
      expect((m1 as Record<string, unknown>).apiKey).toBeUndefined();
      expect((m1 as Record<string, unknown>).apiKeyEncrypted).toBeUndefined();

      const m2 = await service.createModel({
        name: "openai-backup",
        provider: "openai",
        modelName: "gpt-4o",
        apiKey: "sk-openai-abcdefghij",
        isDefault: true,
        timeoutMs: 60000,
      });

      expect(m2.isDefault).toBe(true);
      const list = await service.listModels();
      expect(list.filter((m) => m.isDefault)).toHaveLength(1);
      expect(list.find((m) => m.id === m1.id)?.isDefault).toBe(false);

      // Update m1 without apiKey keeps encrypted key intact
      await service.updateModel(m1.id, { timeoutMs: 30000 });
      const rawM1 = await service.getRawModelRecord(m1.id);
      expect(rawM1).not.toBeNull();
      expect(service.decryptApiKey(rawM1!)).toBe("sk-deepseek-1234567890");

      // Switch default back to m1 atomically
      const switched = await service.setDefaultModel(m1.id);
      expect(switched.isDefault).toBe(true);
      const afterSwitch = await service.listModels();
      expect(afterSwitch.filter((m) => m.isDefault).map((m) => m.id)).toEqual([m1.id]);

      await service.deleteModel(m2.id);
      expect(await service.listModels()).toHaveLength(1);

      // Supports official NVIDIA NIM provider + clears bound profile references on delete
      const nv = await service.createModel({
        name: "nvidia-nemotron",
        provider: "nvidia",
        modelName: "nvidia/llama-3.1-nemotron-70b-instruct",
        apiKey: "nvapi-test-1234567890",
        notes: "Official NVIDIA NIM key",
        isDefault: false,
        timeoutMs: 60000,
      });
      expect(nv.provider).toBe("nvidia");
      expect(nv.notes).toBe("Official NVIDIA NIM key");

      await kvdb.profiles.set(
        "prof_nv",
        {
          id: "prof_nv",
          name: "NV Profile",
          volumeName: "./data/browsers/chrome/profiles/prof_nv",
          boundChromeId: null,
          defaultModelId: nv.id,
          status: "ready",
          notes: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          keys: {
            name: "NV Profile",
            volumeName: "./data/browsers/chrome/profiles/prof_nv",
            boundChromeId: null,
            status: "ready",
            createdAtMs: Date.now(),
          },
        },
      );

      await service.deleteModel(nv.id);
      const profAfter = await kvdb.profiles.get("prof_nv");
      expect(profAfter?.defaultModelId).toBeNull();
    } finally {
      await kvdb.onModuleDestroy();
    }
  });
});
