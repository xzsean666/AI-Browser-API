import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CdpClient } from "../src/cdp-client";
import { ManagedDockerClient, type DockerLike } from "../src/docker-client";
import { buildBrowserManagerServer } from "../src/server";

describe("Browser Manager HTTP Routes & Lifecycle Security", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("enforces X-Internal-Token, binds ./data/browsers/chrome directories, and preserves profile directory on delete", async () => {
    const tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "bm-routes-test-"));
    tempDirs.push(tmpRoot);
    const dataDir = path.join(tmpRoot, "data");

    const createContainerSpy = vi.fn().mockResolvedValue({
      inspect: vi.fn().mockResolvedValue({
        Id: "cid_1",
        Name: "/ai-browser-chrome-chr_1",
        State: { Running: false, Status: "created" },
        Config: {
          Labels: {
            "ai-browser.managed": "true",
            "ai-browser.profileId": "prof_1",
            "ai-browser.browserType": "chrome",
          },
        },
      }),
    });
    const removeContainerSpy = vi.fn().mockResolvedValue(undefined);
    const startSpy = vi.fn().mockResolvedValue(undefined);

    let createdContainerExists = false;
    let containerRunning = false;
    const expectedHostProfile = path.join(dataDir, "browsers", "chrome", "profiles", "prof_1");
    const expectedHostDownloads = path.join(dataDir, "browsers", "chrome", "downloads", "chr_1");

    const dockerMock: DockerLike = {
      ping: vi.fn().mockResolvedValue(true),
      listContainers: vi.fn().mockImplementation(async () => {
        if (!createdContainerExists) return [];
        return [
          {
            Id: "cid_1",
            Names: ["/ai-browser-chrome-chr_1"],
            State: containerRunning ? "running" : "created",
            Status: containerRunning ? "Up" : "Created",
            Labels: {
              "ai-browser.managed": "true",
              "ai-browser.profileId": "prof_1",
              "ai-browser.browserType": "chrome",
            },
            Mounts: [
              { Type: "bind", Source: expectedHostProfile, Destination: "/data/profile" },
              { Type: "bind", Source: expectedHostDownloads, Destination: "/data/downloads" },
            ],
          },
        ];
      }),
      createContainer: vi.fn().mockImplementation(async (opts) => {
        createdContainerExists = true;
        return createContainerSpy(opts);
      }),
      getContainer: vi.fn().mockImplementation(() => ({
        inspect: vi.fn().mockImplementation(async () => {
          if (!createdContainerExists) {
            const err = new Error("Not found") as Error & { statusCode?: number };
            err.statusCode = 404;
            throw err;
          }
          return {
            Id: "cid_1",
            Name: "/ai-browser-chrome-chr_1",
            State: { Running: containerRunning, Status: containerRunning ? "running" : "created" },
            Config: {
              Labels: {
                "ai-browser.managed": "true",
                "ai-browser.profileId": "prof_1",
                "ai-browser.browserType": "chrome",
              },
            },
            Mounts: [
              { Type: "bind", Source: expectedHostProfile, Destination: "/data/profile" },
              { Type: "bind", Source: expectedHostDownloads, Destination: "/data/downloads" },
            ],
            NetworkSettings: { Networks: { "ai-browser-browsers": {} } },
          };
        }),
        start: vi.fn().mockImplementation(async () => {
          containerRunning = true;
          return startSpy();
        }),
        stop: vi.fn().mockImplementation(async () => {
          containerRunning = false;
        }),
        restart: vi.fn(),
        remove: vi.fn().mockImplementation(async () => {
          createdContainerExists = false;
          containerRunning = false;
          return removeContainerSpy();
        }),
      })),
      listVolumes: vi.fn().mockResolvedValue({ Volumes: [] }),
      createVolume: vi.fn(),
      getVolume: vi.fn().mockImplementation(() => ({
        inspect: vi.fn().mockRejectedValue(Object.assign(new Error("Not found"), { statusCode: 404 })),
        remove: vi.fn(),
      })),
    };

    const cdpMock: Partial<CdpClient> = {
      waitForReady: vi.fn().mockResolvedValue({
        webSocketDebuggerUrl: "ws://ai-browser-chrome-chr_1:9222/devtools/browser/1",
      }),
      getVersion: vi.fn().mockResolvedValue({
        webSocketDebuggerUrl: "ws://ai-browser-chrome-chr_1:9222/devtools/browser/1",
      }),
      listTabs: vi.fn().mockResolvedValue([
        { id: "T1", targetId: "T1", title: "New Tab", url: "about:blank", type: "page" },
      ]),
      setWindowState: vi.fn().mockResolvedValue({
        windowId: 1001,
        windowState: "maximized",
      }),
      gracefulCloseBrowser: vi.fn().mockResolvedValue(undefined),
    };

    const app = buildBrowserManagerServer({
      internalToken: "mgr-secret",
      dockerClient: new ManagedDockerClient(dockerMock),
      cdpClient: cdpMock as CdpClient,
      dataDir,
      hostDataDir: dataDir,
      chromeProxy: "http://host.docker.internal:1080",
      chromeProxyBypass: "localhost,127.0.0.1",
    });

    const health = await app.inject({ method: "GET", url: "/health" });
    expect(health.statusCode).toBe(200);

    const unauth = await app.inject({
      method: "POST",
      url: "/internal/chromes",
      payload: { chromeId: "chr_1", profileId: "prof_1" },
    });
    expect(unauth.statusCode).toBe(401);

    const createRes = await app.inject({
      method: "POST",
      url: "/internal/chromes",
      headers: { "x-internal-token": "mgr-secret" },
      payload: { chromeId: "chr_1", profileId: "prof_1", autoStart: true },
    });
    expect(createRes.statusCode).toBe(201);
    const body = createRes.json();
    expect(body.status).toBe("running");
    expect(body.browserType).toBe("chrome");

    const createOpts = createContainerSpy.mock.calls[0]?.[0] as {
      Env?: string[];
      HostConfig: {
        Binds: string[];
        NetworkMode: string;
        PortBindings?: unknown;
        ShmSize: number;
        ExtraHosts?: string[];
      };
    };
    expect(createOpts.Env).toEqual([
      "CHROME_PROXY=http://host.docker.internal:1080",
      "CHROME_PROXY_BYPASS=localhost,127.0.0.1",
    ]);
    expect(createOpts.HostConfig.ExtraHosts).toEqual(["host.docker.internal:host-gateway"]);
    expect(createOpts.HostConfig.NetworkMode).toBe("ai-browser-browsers");
    expect(createOpts.HostConfig.PortBindings).toBeUndefined();
    expect(createOpts.HostConfig.ShmSize).toBe(2 * 1024 * 1024 * 1024);
    expect(createOpts.HostConfig.Binds).toEqual([
      `${expectedHostProfile}:/data/profile`,
      `${expectedHostDownloads}:/data/downloads`,
    ]);
    expect(fs.existsSync(expectedHostProfile)).toBe(true);
    expect(fs.existsSync(expectedHostDownloads)).toBe(true);

    // Verify Downloads HTTP endpoints
    await fs.promises.writeFile(path.join(expectedHostDownloads, "export.csv"), "a,b\n1,2\n", "utf8");
    const dlListRes = await app.inject({
      method: "GET",
      url: "/internal/chromes/chr_1/downloads",
      headers: { "x-internal-token": "mgr-secret" },
    });
    expect(dlListRes.statusCode).toBe(200);
    expect(dlListRes.json()).toHaveLength(1);
    expect(dlListRes.json()[0].filename).toBe("export.csv");

    const dlFileRes = await app.inject({
      method: "GET",
      url: "/internal/chromes/chr_1/downloads/export.csv",
      headers: { "x-internal-token": "mgr-secret" },
    });
    expect(dlFileRes.statusCode).toBe(200);
    expect(dlFileRes.body).toBe("a,b\n1,2\n");

    const dlDelRes = await app.inject({
      method: "DELETE",
      url: "/internal/chromes/chr_1/downloads/export.csv",
      headers: { "x-internal-token": "mgr-secret" },
    });
    expect(dlDelRes.statusCode).toBe(200);

    const winRes = await app.inject({
      method: "POST",
      url: "/internal/chromes/chr_1/window",
      headers: { "x-internal-token": "mgr-secret" },
      payload: { action: "maximize" },
    });
    expect(winRes.statusCode).toBe(200);
    expect(winRes.json()).toEqual({ windowId: 1001, windowState: "maximized" });
    expect(cdpMock.setWindowState).toHaveBeenCalledWith("ai-browser-chrome-chr_1", 9222, "maximize");

    // Delete Chrome must NOT remove profile directory; empty downloads dir is cleaned up
    const delRes = await app.inject({
      method: "DELETE",
      url: "/internal/chromes/chr_1",
      headers: { "x-internal-token": "mgr-secret" },
    });
    expect(delRes.statusCode).toBe(200);
    expect(cdpMock.gracefulCloseBrowser).toHaveBeenCalledWith("ai-browser-chrome-chr_1", 9222);
    expect(removeContainerSpy).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(expectedHostProfile)).toBe(true);
    expect(fs.existsSync(expectedHostDownloads)).toBe(false);

    // Explicit proxyUrl=null forces Direct (no CHROME_PROXY env even when server default is set),
    // and /recreate swaps proxy cleanly while preserving profile
    const directRes = await app.inject({
      method: "POST",
      url: "/internal/chromes",
      headers: { "x-internal-token": "mgr-secret" },
      payload: { chromeId: "chr_1", profileId: "prof_1", autoStart: true, proxyUrl: null },
    });
    expect(directRes.statusCode).toBe(201);
    const directOpts = createContainerSpy.mock.calls[1]?.[0] as {
      Env?: string[];
      HostConfig: { ExtraHosts?: string[] };
    };
    expect(directOpts.Env).toBeUndefined();
    expect(directOpts.HostConfig.ExtraHosts).toBeUndefined();

    const recreateRes = await app.inject({
      method: "POST",
      url: "/internal/chromes/chr_1/recreate",
      headers: { "x-internal-token": "mgr-secret" },
      payload: { proxyUrl: "http://host.docker.internal:1081", proxyBypass: "localhost" },
    });
    expect(recreateRes.statusCode).toBe(200);
    expect(recreateRes.json().status).toBe("running");
    const recreateOpts = createContainerSpy.mock.calls[2]?.[0] as {
      Env?: string[];
      HostConfig: { ExtraHosts?: string[] };
    };
    expect(recreateOpts.Env).toEqual([
      "CHROME_PROXY=http://host.docker.internal:1081",
      "CHROME_PROXY_BYPASS=localhost",
    ]);
    expect(recreateOpts.HostConfig.ExtraHosts).toEqual(["host.docker.internal:host-gateway"]);
    expect(fs.existsSync(expectedHostProfile)).toBe(true);

    // TCP proxy connectivity test
    const tcpServer = net.createServer();
    await new Promise<void>((resolve) => tcpServer.listen(0, "127.0.0.1", resolve));
    const addr = tcpServer.address() as net.AddressInfo;
    try {
      const okProbe = await app.inject({
        method: "POST",
        url: "/internal/proxies/test",
        headers: { "x-internal-token": "mgr-secret" },
        payload: { host: "127.0.0.1", port: addr.port, timeoutMs: 1000 },
      });
      expect(okProbe.statusCode).toBe(200);
      expect(okProbe.json().ok).toBe(true);
    } finally {
      await new Promise<void>((resolve) => tcpServer.close(() => resolve()));
    }

    const failProbe = await app.inject({
      method: "POST",
      url: "/internal/proxies/test",
      headers: { "x-internal-token": "mgr-secret" },
      payload: { host: "127.0.0.1", port: addr.port, timeoutMs: 500 },
    });
    expect(failProbe.statusCode).toBe(200);
    expect(failProbe.json().ok).toBe(false);
  });
});
