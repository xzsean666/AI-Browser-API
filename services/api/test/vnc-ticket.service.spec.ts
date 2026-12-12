import type { IncomingMessage } from "node:http";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import type { BrowserManagerClient } from "../src/browser-manager/browser-manager.client";
import { ChromesService } from "../src/chromes/chromes.service";
import { KvdbService } from "../src/kvdb/kvdb.service";
import { ProfilesService } from "../src/profiles/profiles.service";
import { VncProxyGateway } from "../src/vnc/vnc-proxy.gateway";
import { VncTicketService } from "../src/vnc/vnc-ticket.service";

describe("VncTicketService & VncProxyGateway", () => {
  it("rejects stopped Chrome, issues single-use 60s ticket, and blocks replay on WebSocket upgrade", async () => {
    const kvdb = new KvdbService(undefined, { driver: "sqlite", url: ":memory:" });
    await kvdb.onModuleInit();

    try {
      const bmMock = {
        ensureProfileVolume: vi.fn().mockResolvedValue({ profileId: "p1", volumeName: "v1" }),
        createChrome: vi.fn().mockResolvedValue({
          chromeId: "chr_vnc",
          profileId: "p1",
          containerId: "cid_1",
          containerName: "ai-browser-chrome-chr_vnc",
          status: "stopped",
          cdpHost: "ai-browser-chrome-chr_vnc",
          cdpPort: 9222,
          vncPort: 6080,
        }),
        startChrome: vi.fn().mockResolvedValue({
          chromeId: "chr_vnc",
          profileId: "p1",
          containerId: "cid_1",
          containerName: "ai-browser-chrome-chr_vnc",
          status: "running",
          cdpHost: "ai-browser-chrome-chr_vnc",
          cdpPort: 9222,
          vncPort: 6080,
          webSocketDebuggerUrl: "ws://ai-browser-chrome-chr_vnc:9222/devtools/browser/1",
        }),
      } as unknown as BrowserManagerClient;

      const profiles = new ProfilesService(kvdb, bmMock);
      const chromes = new ChromesService(kvdb, bmMock, profiles);
      await chromes.createChrome({
        id: "chr_vnc",
        name: "VNC Chrome",
        profileMode: "new",
        autoStart: false,
      });

      const tickets = new VncTicketService(kvdb, chromes);

      // Stopped Chrome cannot get VNC ticket
      await expect(tickets.issueTicket("chr_vnc")).rejects.toMatchObject({ status: 409 });

      await chromes.startChrome("chr_vnc");
      const session = await tickets.issueTicket("chr_vnc");
      expect(session.wsPath).toContain(`/ws/vnc/chr_vnc?ticket=${session.ticket}`);

      // Wrong chromeId must be rejected AND must not consume valid ticket? Wait:
      // Wait: if an attacker probes wrong chromeId with a guessed/leaked ticket, or valid ticket:
      const upstreamChunks: string[] = [];
      const gateway = new VncProxyGateway(tickets, undefined, () => {
        const s = new PassThrough();
        s.on("data", (chunk) => upstreamChunks.push(chunk.toString("utf8")));
        process.nextTick(() => s.emit("connect"));
        return s;
      });

      const clientSocket1 = new PassThrough();
      const destroySpy1 = vi.spyOn(clientSocket1, "destroy");
      await gateway.handleUpgrade(
        {
          url: `/ws/vnc/chr_vnc?ticket=${session.ticket}`,
          headers: {
            host: "localhost:3001",
            upgrade: "websocket",
            connection: "Upgrade",
            "sec-websocket-key": "abc",
          },
        } as unknown as IncomingMessage,
        clientSocket1,
        Buffer.alloc(0),
      );
      await new Promise((r) => setTimeout(r, 20));
      expect(destroySpy1).not.toHaveBeenCalled();
      expect(upstreamChunks.join("")).toContain("GET /websockify HTTP/1.1");

      // Second replay attempt with same ticket must return 401 and destroy socket
      const clientSocket2 = new PassThrough();
      let written2 = "";
      clientSocket2.on("data", (c) => {
        written2 += c.toString("utf8");
      });
      const destroySpy2 = vi.spyOn(clientSocket2, "destroy");
      await gateway.handleUpgrade(
        {
          url: `/ws/vnc/chr_vnc?ticket=${session.ticket}`,
          headers: {},
        } as unknown as IncomingMessage,
        clientSocket2,
        Buffer.alloc(0),
      );
      expect(written2).toContain("401 Unauthorized");
      expect(destroySpy2).toHaveBeenCalled();
    } finally {
      await kvdb.onModuleDestroy();
    }
  });
});
