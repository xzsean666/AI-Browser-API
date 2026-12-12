import crypto from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { VncSessionResponseSchema, type VncSessionResponse } from "@ai-browser/contracts";
import { ChromesService } from "../chromes/chromes.service";
import { AppHttpException } from "../common/http-exception.filter";
import { KvdbService } from "../kvdb/kvdb.service";
import type { VncTicketValue } from "../kvdb/schemas";

export const VNC_TICKET_TTL_MS = 60_000;

@Injectable()
export class VncTicketService {
  constructor(
    @Inject(KvdbService) private readonly kvdb: KvdbService,
    @Inject(ChromesService) private readonly chromesService: ChromesService,
  ) {}

  async issueTicket(chromeId: string, ttlMs = VNC_TICKET_TTL_MS): Promise<VncSessionResponse> {
    const chrome = await this.chromesService.getChromeRecord(chromeId);
    if (chrome.status !== "running") {
      throw new AppHttpException(
        409,
        "CHROME_UNAVAILABLE",
        `Chrome '${chromeId}' must be running to issue a VNC session`,
      );
    }

    const ticket = crypto.randomBytes(24).toString("base64url");
    const nowMs = Date.now();
    const expiresAtMs = nowMs + ttlMs;
    const expiresAt = new Date(expiresAtMs).toISOString();

    const value: VncTicketValue = {
      ticket,
      chromeId,
      containerName: chrome.containerName,
      vncPort: chrome.vncPort ?? 6080,
      consumed: false,
      expiresAt,
      createdAt: new Date(nowMs).toISOString(),
    };

    await this.kvdb.vncTickets.set(ticket, value, {
      keys: {
        chromeId,
        consumed: false,
        expiresAtMs,
      },
      ttlMs,
    });

    return VncSessionResponseSchema.parse({
      ticket,
      wsPath: `/ws/vnc/${encodeURIComponent(chromeId)}?ticket=${encodeURIComponent(ticket)}`,
      expiresAt,
    });
  }

  async consumeTicket(chromeId: string, ticket: string): Promise<VncTicketValue | null> {
    if (!chromeId || !ticket) return null;

    return this.kvdb.db.transaction(async () => {
      const record = await this.kvdb.vncTickets.get(ticket);
      if (!record) return null;
      if (record.chromeId !== chromeId) return null;

      // Immediately delete to prevent replay on matching chromeId
      await this.kvdb.vncTickets.delete(ticket);

      if (record.consumed) return null;
      if (Date.parse(record.expiresAt) <= Date.now()) return null;

      return { ...record, consumed: true };
    });
  }
}
