import type { IncomingMessage, Server } from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import {
  Inject,
  Injectable,
  Optional,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { VncTicketService } from "./vnc-ticket.service";

export type UpstreamSocketConnector = (host: string, port: number) => Duplex;

@Injectable()
export class VncProxyGateway implements OnApplicationBootstrap, OnModuleDestroy {
  private attachedServer: Server | null = null;
  private readonly upgradeHandler = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    void this.handleUpgrade(req, socket, head);
  };

  constructor(
    @Inject(VncTicketService) private readonly vncTicketService: VncTicketService,
    @Optional() @Inject(HttpAdapterHost) private readonly httpAdapterHost?: HttpAdapterHost,
    @Optional() private readonly connectUpstream: UpstreamSocketConnector = (host, port) =>
      net.createConnection({ host, port }),
  ) {}

  onApplicationBootstrap(): void {
    const server = this.httpAdapterHost?.httpAdapter?.getHttpServer?.() as Server | undefined;
    if (server && typeof server.on === "function") {
      this.attachToServer(server);
    }
  }

  onModuleDestroy(): void {
    if (this.attachedServer) {
      this.attachedServer.removeListener("upgrade", this.upgradeHandler);
      this.attachedServer = null;
    }
  }

  attachToServer(server: Server): void {
    if (this.attachedServer === server) return;
    if (this.attachedServer) {
      this.attachedServer.removeListener("upgrade", this.upgradeHandler);
    }
    this.attachedServer = server;
    server.on("upgrade", this.upgradeHandler);
  }

  async handleUpgrade(req: IncomingMessage, clientSocket: Duplex, head: Buffer): Promise<void> {
    const rawUrl = req.url ?? "";
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl, "http://localhost");
    } catch {
      this.rejectUpgrade(clientSocket, 400, "Bad Request");
      return;
    }

    const match = /^\/ws\/vnc\/([^/]+)$/.exec(parsedUrl.pathname);
    if (!match) {
      this.rejectUpgrade(clientSocket, 404, "Not Found");
      return;
    }

    const chromeId = decodeURIComponent(match[1] ?? "");
    const ticket = parsedUrl.searchParams.get("ticket") ?? "";

    const validTicket = await this.vncTicketService.consumeTicket(chromeId, ticket).catch(() => null);
    if (!validTicket) {
      this.rejectUpgrade(clientSocket, 401, "Unauthorized");
      return;
    }

    const upstream = this.connectUpstream(validTicket.containerName, validTicket.vncPort);
    let connected = false;

    const ALLOWED_WS_HEADERS = new Set([
      "upgrade",
      "connection",
      "sec-websocket-key",
      "sec-websocket-version",
      "sec-websocket-protocol",
      "sec-websocket-extensions",
      "origin",
    ]);

    const forwardLines: string[] = [
      "GET /websockify HTTP/1.1",
      `Host: ${validTicket.containerName}:${validTicket.vncPort}`,
    ];
    for (const [key, val] of Object.entries(req.headers)) {
      if (!val || !ALLOWED_WS_HEADERS.has(key.toLowerCase())) continue;
      if (Array.isArray(val)) {
        for (const item of val) forwardLines.push(`${key}: ${item}`);
      } else {
        forwardLines.push(`${key}: ${val}`);
      }
    }
    forwardLines.push("", "");

    const connectTimer = setTimeout(() => {
      if (!connected) {
        if (!clientSocket.destroyed) {
          this.rejectUpgrade(clientSocket, 504, "Gateway Timeout");
        }
        if (!upstream.destroyed) upstream.destroy();
      }
    }, 5_000);

    const cleanup = () => {
      clearTimeout(connectTimer);
      if (!clientSocket.destroyed) clientSocket.destroy();
      if (!upstream.destroyed) upstream.destroy();
    };

    upstream.on("error", () => {
      clearTimeout(connectTimer);
      if (!connected && !clientSocket.destroyed) {
        this.rejectUpgrade(clientSocket, 502, "Bad Gateway");
      } else if (!clientSocket.destroyed) {
        clientSocket.destroy();
      }
      if (!upstream.destroyed) upstream.destroy();
    });
    clientSocket.on("error", cleanup);
    upstream.on("close", () => {
      clearTimeout(connectTimer);
      if (!clientSocket.destroyed) clientSocket.end();
    });
    clientSocket.on("close", () => {
      clearTimeout(connectTimer);
      if (!upstream.destroyed) upstream.end();
    });

    upstream.on("connect", () => {
      connected = true;
      clearTimeout(connectTimer);
      if (clientSocket.destroyed) {
        upstream.destroy();
        return;
      }
      // Disable Nagle's algorithm on both sockets for low-latency VNC input and frame streaming
      const clientTcp = clientSocket as Duplex & { setNoDelay?: (noDelay?: boolean) => void };
      const upstreamTcp = upstream as Duplex & { setNoDelay?: (noDelay?: boolean) => void };
      clientTcp.setNoDelay?.(true);
      upstreamTcp.setNoDelay?.(true);
      upstream.write(forwardLines.join("\r\n"));
      if (head.length > 0) {
        upstream.write(head);
      }
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
  }

  private rejectUpgrade(socket: Duplex, statusCode: number, reason: string): void {
    try {
      socket.write(`HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\n\r\n`);
    } finally {
      socket.destroy();
    }
  }
}
