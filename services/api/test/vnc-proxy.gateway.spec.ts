import { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { describe, expect, it } from "vitest";
import { VncProxyGateway } from "../src/vnc/vnc-proxy.gateway";
import type { VncTicketService } from "../src/vnc/vnc-ticket.service";

class MockDuplex extends EventEmitter {
  written: Buffer[] = [];
  destroyed = false;
  ended = false;
  noDelayValues: boolean[] = [];

  setNoDelay(noDelay = true): this {
    this.noDelayValues.push(noDelay);
    return this;
  }

  write(chunk: string | Uint8Array): boolean {
    this.written.push(typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk));
    return true;
  }

  end(): this {
    this.ended = true;
    this.emit("close");
    return this;
  }

  destroy(): this {
    this.destroyed = true;
    this.emit("close");
    return this;
  }

  pipe(dest: MockDuplex): MockDuplex {
    this.on("data", (chunk: Buffer) => dest.write(chunk));
    return dest;
  }
}

describe("VncProxyGateway", () => {
  it("rejects unmatched paths with 404, invalid tickets with 401, and strips Cookie/Authorization headers upstream", async () => {
    const ticketServiceMock = {
      consumeTicket: async (chromeId: string, ticket: string) => {
        if (chromeId === "chr_1" && ticket === "good-ticket") {
          return {
            ticket,
            chromeId,
            containerName: "ai-browser-chrome-chr_1",
            vncPort: 6080,
            consumed: true,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            createdAt: new Date().toISOString(),
          };
        }
        return null;
      },
    } as unknown as VncTicketService;

    const upstreamSockets: MockDuplex[] = [];
    const gateway = new VncProxyGateway(ticketServiceMock, undefined, () => {
      const sock = new MockDuplex();
      upstreamSockets.push(sock);
      return sock as unknown as Duplex;
    });

    // 1. Unmatched upgrade path must return 404 and destroy socket
    const badPathSock = new MockDuplex();
    await gateway.handleUpgrade(
      { url: "/ws/other/chr_1", headers: {} } as IncomingMessage,
      badPathSock as unknown as Duplex,
      Buffer.alloc(0),
    );
    expect(Buffer.concat(badPathSock.written).toString("utf8")).toContain("404 Not Found");
    expect(badPathSock.destroyed).toBe(true);

    // 2. Invalid ticket must return 401 Unauthorized
    const badTicketSock = new MockDuplex();
    await gateway.handleUpgrade(
      { url: "/ws/vnc/chr_1?ticket=bad", headers: {} } as IncomingMessage,
      badTicketSock as unknown as Duplex,
      Buffer.alloc(0),
    );
    expect(Buffer.concat(badTicketSock.written).toString("utf8")).toContain("401 Unauthorized");
    expect(badTicketSock.destroyed).toBe(true);

    // 3. Valid upgrade strips Cookie & Authorization while forwarding safe WebSocket headers
    const clientSock = new MockDuplex();
    await gateway.handleUpgrade(
      {
        url: "/ws/vnc/chr_1?ticket=good-ticket",
        headers: {
          host: "console.example.com",
          upgrade: "websocket",
          connection: "Upgrade",
          "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
          "sec-websocket-version": "13",
          cookie: "ai_browser_session=super-secret-session-cookie",
          authorization: "Bearer secret-api-token",
        },
      } as unknown as IncomingMessage,
      clientSock as unknown as Duplex,
      Buffer.alloc(0),
    );

    const upstream = upstreamSockets[0]!;
    upstream.emit("connect");

    expect(clientSock.noDelayValues).toEqual([true]);
    expect(upstream.noDelayValues).toEqual([true]);

    const forwarded = Buffer.concat(upstream.written).toString("utf8");
    expect(forwarded).toContain("GET /websockify HTTP/1.1");
    expect(forwarded).toContain("Host: ai-browser-chrome-chr_1:6080");
    expect(forwarded).toContain("sec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==");
    expect(forwarded.toLowerCase()).not.toContain("cookie:");
    expect(forwarded.toLowerCase()).not.toContain("authorization:");
    expect(forwarded).not.toContain("super-secret-session-cookie");
    expect(forwarded).not.toContain("secret-api-token");

    // 4. Upstream error before connect returns 502 Bad Gateway
    const errClientSock = new MockDuplex();
    await gateway.handleUpgrade(
      {
        url: "/ws/vnc/chr_1?ticket=good-ticket",
        headers: { upgrade: "websocket", connection: "Upgrade" },
      } as unknown as IncomingMessage,
      errClientSock as unknown as Duplex,
      Buffer.alloc(0),
    );
    upstreamSockets[1]!.emit("error", new Error("ECONNREFUSED"));
    expect(Buffer.concat(errClientSock.written).toString("utf8")).toContain("502 Bad Gateway");
    expect(errClientSock.destroyed).toBe(true);
  });
});
