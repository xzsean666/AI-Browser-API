import { describe, expect, it, vi } from "vitest";
import type { BrowserManagerClient } from "../src/browser-manager/browser-manager.client";
import { ChromesService } from "../src/chromes/chromes.service";
import { CryptoService } from "../src/common/crypto.service";
import { KvdbService } from "../src/kvdb/kvdb.service";
import { ProfilesService } from "../src/profiles/profiles.service";
import { ProxiesService } from "../src/proxies/proxies.service";

describe("ChromesService", () => {
  it("preserves Profile on Chrome delete, blocks duplicate binding with 409, and handles takeover/release", async () => {
    const kvdb = new KvdbService(undefined, { driver: "sqlite", url: ":memory:" });
    await kvdb.onModuleInit();

    try {
      const bmMock = {
        ensureProfileVolume: vi.fn().mockResolvedValue({
          profileId: "p1",
          volumeName: "ai-browser-profile-p1",
        }),
        deleteProfileVolume: vi.fn().mockResolvedValue({ deleted: true }),
        createChrome: vi.fn().mockImplementation(async (input: { chromeId: string; profileId: string }) => ({
          chromeId: input.chromeId,
          profileId: input.profileId,
          containerId: `cid_${input.chromeId}`,
          containerName: `ai-browser-chrome-${input.chromeId}`,
          status: "running",
          cdpHost: `ai-browser-chrome-${input.chromeId}`,
          cdpPort: 9222,
          vncPort: 6080,
          webSocketDebuggerUrl: `ws://ai-browser-chrome-${input.chromeId}:9222/devtools/browser/1`,
        })),
        deleteChrome: vi.fn().mockResolvedValue({
          deleted: true,
          chromeId: "chr_1",
          preservedProfileId: "p1",
        }),
        startChrome: vi.fn().mockImplementation(async (id: string) => ({
          chromeId: id,
          containerId: `cid_${id}`,
          status: "running",
          cdpHost: `ai-browser-chrome-${id}`,
          cdpPort: 9222,
          vncPort: 6080,
        })),
        stopChrome: vi.fn().mockImplementation(async (id: string) => ({
          chromeId: id,
          status: "stopped",
        })),
        restartChrome: vi.fn().mockImplementation(async (id: string) => ({
          chromeId: id,
          status: "running",
        })),
        listDownloads: vi.fn().mockResolvedValue([
          {
            filename: "orders.csv",
            sizeBytes: 128,
            modifiedAt: "2026-12-12T00:00:00.000Z",
            downloadUrl: "/api/v1/chromes/chr_3/downloads/orders.csv",
          },
        ]),
        fetchDownloadFile: vi.fn().mockResolvedValue({
          filename: "orders.csv",
          buffer: Buffer.from("id,amount\n1,100\n"),
        }),
        deleteDownloadFile: vi.fn().mockResolvedValue({ deleted: true, filename: "orders.csv" }),
        setChromeWindowState: vi.fn().mockResolvedValue({ windowId: 1001, windowState: "maximized" }),
        recreateChrome: vi.fn().mockImplementation(async (input: { chromeId: string; profileId?: string; autoStart?: boolean }) => ({
          chromeId: input.chromeId,
          profileId: input.profileId ?? "prof_1",
          containerId: `cid_${input.chromeId}_new`,
          containerName: `ai-browser-chrome-${input.chromeId}`,
          status: input.autoStart ? "running" : "stopped",
          cdpHost: `ai-browser-chrome-${input.chromeId}`,
          cdpPort: 9222,
          vncPort: 6080,
          webSocketDebuggerUrl: `ws://ai-browser-chrome-${input.chromeId}:9222/devtools/browser/2`,
        })),
      } as unknown as BrowserManagerClient;

      const hexKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
      const profiles = new ProfilesService(kvdb, bmMock);
      const proxies = new ProxiesService(kvdb, new CryptoService(undefined, hexKey), bmMock);
      const chromes = new ChromesService(kvdb, bmMock, profiles, proxies);

      const c1 = await chromes.createChrome({
        id: "chr_1",
        name: "Chrome One",
        profileMode: "new",
        profileName: "Shared Profile",
        autoStart: true,
      });
      expect(c1.status).toBe("running");

      // Binding already bound profileId to second Chrome must return 409 Conflict
      await expect(
        chromes.createChrome({
          id: "chr_2",
          name: "Chrome Two",
          profileMode: "existing",
          profileId: c1.profileId,
          autoStart: true,
        }),
      ).rejects.toMatchObject({ status: 409 });

      // Takeover & Release
      const taken = await chromes.takeoverChrome("chr_1");
      expect(taken.controlMode).toBe("human_takeover");
      const released = await chromes.releaseChrome("chr_1");
      expect(released.controlMode).toBe("idle");

      // Delete Chrome preserves Profile and allows rebinding to new Chrome
      const deleted = await chromes.deleteChrome("chr_1", false);
      expect(deleted.profilePreserved).toBe(true);

      const profileAfter = await profiles.getProfile(c1.profileId);
      expect(profileAfter.boundChromeId).toBeNull();
      expect(profileAfter.status).toBe("ready");

      const c3 = await chromes.createChrome({
        id: "chr_3",
        name: "Chrome Three",
        profileMode: "existing",
        profileId: c1.profileId,
        autoStart: true,
      });
      expect(c3.profileId).toBe(c1.profileId);

      // Mismatched browserType binding must return 409 Conflict
      const ffProf = await profiles.createProfile({
        id: "prof_ff_1",
        name: "Firefox Profile",
        browserType: "firefox",
      });
      await expect(
        chromes.createChrome({
          id: "chr_4",
          name: "Chrome Four",
          browserType: "chrome",
          profileMode: "existing",
          profileId: ffProf.id,
          autoStart: true,
        }),
      ).rejects.toMatchObject({ status: 409 });

      // Downloads proxy + path traversal protection
      const dlFiles = await chromes.listDownloads("chr_3");
      expect(dlFiles).toHaveLength(1);
      await expect(chromes.getDownloadFile("chr_3", "../secret")).rejects.toMatchObject({ status: 400 });
      const fetched = await chromes.getDownloadFile("chr_3", "orders.csv");
      expect(fetched.buffer.toString("utf8")).toContain("id,amount");
      await expect(chromes.deleteDownloadFile("chr_3", "orders.csv")).resolves.toEqual({
        deleted: true,
        filename: "orders.csv",
      });

      // Window state control works when running and rejects 409 when stopped
      await expect(chromes.setWindowState("chr_3", "maximize", "admin")).resolves.toEqual({
        windowId: 1001,
        windowState: "maximized",
      });
      expect(bmMock.setChromeWindowState).toHaveBeenCalledWith("chr_3", "maximize");

      // stopChrome and restartChrome reset ai_busy to idle while preserving human_takeover
      await chromes.setControlMode("chr_3", "ai_busy");
      const stoppedChr = await chromes.stopChrome("chr_3");
      expect(stoppedChr.controlMode).toBe("idle");
      await expect(chromes.setWindowState("chr_3", "maximize", "admin")).rejects.toMatchObject({
        status: 409,
      });

      await chromes.setControlMode("chr_3", "ai_busy");
      const restartedChr = await chromes.restartChrome("chr_3");
      expect(restartedChr.controlMode).toBe("idle");

      await chromes.takeoverChrome("chr_3");
      const stoppedTakeover = await chromes.stopChrome("chr_3");
      expect(stoppedTakeover.controlMode).toBe("human_takeover");

      // updateChrome updates autoRestartOnIdle and name while recording audit log
      expect(c3.autoRestartOnIdle).toBe(false);
      const updatedChr = await chromes.updateChrome("chr_3", {
        name: "Chrome Three Updated",
        autoRestartOnIdle: true,
      });
      expect(updatedChr.name).toBe("Chrome Three Updated");
      expect(updatedChr.autoRestartOnIdle).toBe(true);
      const fetchedChr = await chromes.getChrome("chr_3");
      expect(fetchedChr.autoRestartOnIdle).toBe(true);
      expect(fetchedChr.proxyId).toBeNull();
      expect(bmMock.createChrome).toHaveBeenCalledWith(
        expect.objectContaining({ chromeId: "chr_1", proxyUrl: null }),
      );

      // Switching proxy on Chrome triggers recreateChrome and updates proxyId/proxyLabel
      const p1080 = await proxies.createProxy({ port: 1080 });
      await chromes.startChrome("chr_3");
      const switchedToProxy = await chromes.updateChrome("chr_3", { proxyId: p1080.id });
      expect(switchedToProxy.proxyId).toBe(p1080.id);
      expect(switchedToProxy.proxyLabel).toBe("Local HTTP :1080");
      expect(bmMock.recreateChrome).toHaveBeenCalledWith(
        expect.objectContaining({
          chromeId: "chr_3",
          autoStart: true,
          proxyUrl: "http://host.docker.internal:1080",
        }),
      );

      // Cannot switch proxy while ai_busy
      await chromes.setControlMode("chr_3", "ai_busy");
      await expect(chromes.updateChrome("chr_3", { proxyId: null })).rejects.toMatchObject({
        status: 409,
      });

      // Switch back to Direct
      await chromes.setControlMode("chr_3", "idle");
      const switchedDirect = await chromes.updateChrome("chr_3", { proxyId: null });
      expect(switchedDirect.proxyId).toBeNull();
      expect(switchedDirect.proxyLabel).toBeNull();
      expect(bmMock.recreateChrome).toHaveBeenLastCalledWith(
        expect.objectContaining({ chromeId: "chr_3", proxyUrl: null }),
      );

      // reconcileChromeStatuses marks missing containers (404) as error and clears ai_busy, while ignoring transient 503
      const { AppHttpException } = await import("../src/common/http-exception.filter");
      await chromes.setControlMode("chr_3", "ai_busy");
      (bmMock as unknown as { getChromeStatus: ReturnType<typeof vi.fn> }).getChromeStatus = vi
        .fn()
        .mockRejectedValueOnce(new AppHttpException(503, "CHROME_UNAVAILABLE", "BM restarting", undefined, true));
      expect(await chromes.reconcileChromeStatuses()).toBe(0);
      expect((await chromes.getChrome("chr_3")).status).toBe("running");

      (bmMock as unknown as { getChromeStatus: ReturnType<typeof vi.fn> }).getChromeStatus = vi
        .fn()
        .mockRejectedValueOnce(new AppHttpException(404, "CHROME_UNAVAILABLE", "Container not found"));
      expect(await chromes.reconcileChromeStatuses()).toBe(1);
      const healed = await chromes.getChrome("chr_3");
      expect(healed.status).toBe("error");
      expect(healed.controlMode).toBe("idle");
    } finally {
      await kvdb.onModuleDestroy();
    }
  });
});
