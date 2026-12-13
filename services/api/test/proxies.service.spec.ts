import { describe, expect, it, vi } from "vitest";
import type { BrowserManagerClient } from "../src/browser-manager/browser-manager.client";
import { CryptoService } from "../src/common/crypto.service";
import { KvdbService } from "../src/kvdb/kvdb.service";
import { ProxiesService } from "../src/proxies/proxies.service";

describe("ProxiesService", () => {
  const hexKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  it("creates local-port proxies, encrypts custom URLs, tests connectivity, and prevents deleting bound proxies", async () => {
    const kvdb = new KvdbService(undefined, { driver: "sqlite", url: ":memory:" });
    await kvdb.onModuleInit();

    try {
      const bmMock = {
        testProxyConnectivity: vi.fn().mockResolvedValue({
          ok: true,
          host: "host.docker.internal",
          port: 1080,
          latencyMs: 3,
          message: "TCP reachable at host.docker.internal:1080",
          testedAt: "2026-12-12T12:00:00.000Z",
        }),
      } as unknown as BrowserManagerClient;

      const proxies = new ProxiesService(kvdb, new CryptoService(undefined, hexKey), bmMock);

      // 1. Minimal local_port creation (only port provided)
      const p1080 = await proxies.createProxy({ port: 1080 });
      expect(p1080.name).toBe("Local HTTP :1080");
      expect(p1080.host).toBe("host.docker.internal");
      expect(p1080.port).toBe(1080);
      expect(p1080.urlMasked).toBe("http://host.docker.internal:1080");

      const resolved1080 = await proxies.resolveProxyConfig(p1080.id);
      expect(resolved1080?.url).toBe("http://host.docker.internal:1080");
      expect(await proxies.resolveProxyConfig(null)).toBeNull();

      // 2. Custom URL with credentials is encrypted in KVDB and masked in DTO
      const pCustom = await proxies.createProxy({
        name: "HK Exit",
        mode: "custom_url",
        url: "socks5://alice:super-secret@proxy.example.com:1081",
      });
      expect(pCustom.protocol).toBe("socks5");
      expect(pCustom.port).toBe(1081);
      expect(pCustom.urlMasked).toBe("socks5://al**:****@proxy.example.com:1081");

      const rawRec = await kvdb.proxies.get(pCustom.id);
      expect(JSON.stringify(rawRec)).not.toContain("super-secret");
      expect((await proxies.resolveProxyConfig(pCustom.id))?.url).toBe(
        "socks5://alice:super-secret@proxy.example.com:1081",
      );

      // 3. Test connectivity updates lastTestStatus
      const testRes = await proxies.testProxy(p1080.id);
      expect(testRes.ok).toBe(true);
      expect((await proxies.getProxy(p1080.id)).lastTestStatus).toBe("ok");

      // 4. Update port cleanly
      const updated = await proxies.updateProxy(p1080.id, { port: 1082, name: "Local :1082" });
      expect(updated.port).toBe(1082);
      expect(updated.urlMasked).toBe("http://host.docker.internal:1082");

      // 5. Reject deleting proxy if referenced by a Chrome
      await kvdb.chromes.set(
        "chr_bound_p",
        {
          id: "chr_bound_p",
          name: "Bound Chrome",
          profileId: "prof_1",
          containerId: "cid",
          containerName: "ai-browser-chrome-chr_bound_p",
          status: "running",
          controlMode: "idle",
          proxyId: p1080.id,
          cdpHost: "ai-browser-chrome-chr_bound_p",
          cdpPort: 9222,
          vncPort: 6080,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          keys: {
            name: "Bound Chrome",
            profileId: "prof_1",
            containerName: "ai-browser-chrome-chr_bound_p",
            status: "running",
            controlMode: "idle",
            createdAtMs: Date.now(),
          },
        },
      );
      await expect(proxies.deleteProxy(p1080.id)).rejects.toMatchObject({ status: 409 });

      // Unbound proxy deletes cleanly
      await expect(proxies.deleteProxy(pCustom.id)).resolves.toEqual({
        deleted: true,
        id: pCustom.id,
      });
    } finally {
      await kvdb.onModuleDestroy();
    }
  });
});
