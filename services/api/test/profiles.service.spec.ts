import { describe, expect, it, vi } from "vitest";
import type { BrowserManagerClient } from "../src/browser-manager/browser-manager.client";
import { AppHttpException } from "../src/common/http-exception.filter";
import { CryptoService } from "../src/common/crypto.service";
import { KvdbService } from "../src/kvdb/kvdb.service";
import { ModelsService } from "../src/models/models.service";
import { ProfilesService } from "../src/profiles/profiles.service";

describe("ProfilesService", () => {
  const hexKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  it("rolls back DB record when browser-manager fails, binds/updates AI keys, and blocks deletion of bound profiles", async () => {
    const kvdb = new KvdbService(undefined, { driver: "sqlite", url: ":memory:" });
    await kvdb.onModuleInit();

    try {
      const models = new ModelsService(kvdb, new CryptoService(undefined, hexKey));
      const key1 = await models.createModel({
        name: "nvidia-key",
        provider: "nvidia",
        modelName: "meta/llama-3.3-70b-instruct",
        apiKey: "nvapi-key-123456",
        isDefault: false,
      });

      const bmMock = {
        ensureProfileVolume: vi
          .fn()
          .mockRejectedValueOnce(new AppHttpException(502, "CHROME_UNAVAILABLE", "Docker down"))
          .mockResolvedValue({
            profileId: "prof_ok",
            browserType: "chrome",
            volumeName: "./data/browsers/chrome/profiles/prof_ok",
            storagePath: "./data/browsers/chrome/profiles/prof_ok",
          }),
        deleteProfileVolume: vi.fn().mockResolvedValue({
          deleted: true,
          volumeName: "./data/browsers/chrome/profiles/prof_ok",
          storagePath: "./data/browsers/chrome/profiles/prof_ok",
        }),
      } as unknown as BrowserManagerClient;

      const service = new ProfilesService(kvdb, bmMock, models);

      await expect(
        service.createProfile({ id: "prof_fail", name: "Fail Profile" }),
      ).rejects.toThrowError(AppHttpException);
      expect(await service.listProfiles()).toHaveLength(0);

      const created = await service.createProfile({
        id: "prof_ok",
        name: "Good Profile",
        defaultModelId: key1.id,
      });
      expect(created.browserType).toBe("chrome");
      expect(created.volumeName).toBe("./data/browsers/chrome/profiles/prof_ok");
      expect(created.storagePath).toBe("./data/browsers/chrome/profiles/prof_ok");
      expect(created.defaultModelId).toBe(key1.id);

      // Updating with unknown model fails with 400 MODEL_ERROR; null unbinds
      await expect(service.updateProfile("prof_ok", { defaultModelId: "nonexistent" })).rejects.toMatchObject({
        status: 400,
      });
      const unbound = await service.updateProfile("prof_ok", { defaultModelId: null, name: "Updated Good" });
      expect(unbound.defaultModelId).toBeNull();
      expect(unbound.name).toBe("Updated Good");

      const ffCreated = await service.createProfile({
        id: "prof_ff",
        name: "Firefox Profile",
        browserType: "firefox",
      });
      expect(ffCreated.browserType).toBe("firefox");
      expect(ffCreated.storagePath).toBe("./data/browsers/firefox/profiles/prof_ff");
      expect(bmMock.ensureProfileVolume).toHaveBeenCalledWith("prof_ff", "firefox");

      await service.bindChrome("prof_ok", "chr_1");
      await expect(service.deleteProfile("prof_ok")).rejects.toMatchObject({
        status: 409,
      });

      await service.unbindChrome("prof_ok");
      const del = await service.deleteProfile("prof_ok");
      expect(del.deleted).toBe(true);
      expect(bmMock.deleteProfileVolume).toHaveBeenCalledWith("prof_ok", "chrome");
      expect(await service.listProfiles()).toHaveLength(1);
    } finally {
      await kvdb.onModuleDestroy();
    }
  });
});
