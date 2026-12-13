import crypto from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  DEFAULT_PROXY_BYPASS,
  DEFAULT_PROXY_HOST,
  ProxyDtoSchema,
  ProxyTestResultSchema,
  buildLocalProxyUrl,
  maskProxyUrl,
  parseProxyUrlParts,
  type CreateProxyInput,
  type ProxyDto,
  type ProxyProtocol,
  type ProxyTestResult,
  type UpdateProxyInput,
} from "@ai-browser/contracts";
import { BrowserManagerClient } from "../browser-manager/browser-manager.client";
import { CryptoService } from "../common/crypto.service";
import { AppHttpException } from "../common/http-exception.filter";
import { KvdbService } from "../kvdb/kvdb.service";
import type { ProxyRecordKeys, ProxyRecordValue } from "../kvdb/schemas";

export interface ResolvedProxyConfig {
  id: string;
  name: string;
  url: string;
  bypass: string;
}

@Injectable()
export class ProxiesService {
  constructor(
    @Inject(KvdbService) private readonly kvdb: KvdbService,
    @Inject(CryptoService) private readonly cryptoService: CryptoService,
    @Inject(BrowserManagerClient) private readonly browserManager: BrowserManagerClient,
  ) {}

  toDto(rec: ProxyRecordValue): ProxyDto {
    return ProxyDtoSchema.parse({
      id: rec.id,
      name: rec.name,
      mode: rec.mode,
      protocol: rec.protocol,
      host: rec.host,
      port: rec.port,
      urlMasked: rec.urlMasked,
      bypass: rec.bypass,
      notes: rec.notes ?? null,
      lastTestStatus: rec.lastTestStatus,
      lastTestMessage: rec.lastTestMessage,
      lastTestedAt: rec.lastTestedAt,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
    });
  }

  private decryptUrl(rec: ProxyRecordValue): string {
    return this.cryptoService.decryptSecret({
      ciphertext: rec.urlEncrypted,
      iv: rec.urlIv,
      tag: rec.urlTag,
    });
  }

  private async saveRecord(rec: ProxyRecordValue, createdAtMs: number): Promise<void> {
    const keys: ProxyRecordKeys = {
      name: rec.name,
      mode: rec.mode,
      port: rec.port,
      createdAtMs,
    };
    await this.kvdb.proxies.set(rec.id, rec, { keys });
  }

  private buildProxyFields(params: {
    mode: "local_port" | "custom_url";
    protocol: ProxyProtocol;
    host: string;
    port?: number;
    url?: string;
    name?: string;
  }): {
    name: string;
    protocol: ProxyProtocol;
    host: string;
    port: number;
    rawUrl: string;
  } {
    if (params.mode === "local_port") {
      if (!params.port) {
        throw new AppHttpException(400, "VALIDATION_ERROR", "port is required for local_port proxy");
      }
      const cleanHost = params.host.trim() || DEFAULT_PROXY_HOST;
      const rawUrl = buildLocalProxyUrl(params.protocol, params.port, cleanHost);
      const defaultName = `Local ${params.protocol.toUpperCase()} :${params.port}`;
      return {
        name: params.name?.trim() || defaultName,
        protocol: params.protocol,
        host: cleanHost,
        port: params.port,
        rawUrl,
      };
    }

    const rawUrl = (params.url ?? "").trim();
    const parts = parseProxyUrlParts(rawUrl);
    if (!parts) {
      throw new AppHttpException(400, "VALIDATION_ERROR", "Invalid custom proxy URL");
    }
    const defaultName = `${parts.protocol.toUpperCase()} ${parts.host}:${parts.port}`;
    return {
      name: params.name?.trim() || defaultName,
      protocol: parts.protocol,
      host: parts.host,
      port: parts.port,
      rawUrl,
    };
  }

  async listProxies(): Promise<ProxyDto[]> {
    const records = await this.kvdb.proxies.findRecords({
      sort: [{ path: "createdAtMs", direction: "asc" }],
    });
    return records.map((r) => this.toDto(r.value));
  }

  async getProxy(id: string): Promise<ProxyDto> {
    const rec = await this.kvdb.proxies.get(id);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Proxy '${id}' not found`);
    }
    return this.toDto(rec);
  }

  async resolveProxyConfig(proxyId?: string | null): Promise<ResolvedProxyConfig | null> {
    if (!proxyId) {
      return null;
    }
    const rec = await this.kvdb.proxies.get(proxyId);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Proxy '${proxyId}' not found`);
    }
    return {
      id: rec.id,
      name: rec.name,
      url: this.decryptUrl(rec),
      bypass: rec.bypass || DEFAULT_PROXY_BYPASS,
    };
  }

  async createProxy(input: CreateProxyInput, actor = "admin"): Promise<ProxyDto> {
    const id = input.id ?? `prx_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const existing = await this.kvdb.proxies.get(id);
    if (existing) {
      throw new AppHttpException(409, "VALIDATION_ERROR", `Proxy '${id}' already exists`);
    }

    const mode = input.mode ?? "local_port";
    const resolved = this.buildProxyFields({
      mode,
      protocol: input.protocol ?? "http",
      host: input.host ?? DEFAULT_PROXY_HOST,
      port: input.port,
      url: input.url,
      name: input.name,
    });

    const dupName = await this.kvdb.proxies.getBy("name", resolved.name);
    if (dupName) {
      throw new AppHttpException(409, "VALIDATION_ERROR", `Proxy name '${resolved.name}' already exists`);
    }

    const encrypted = this.cryptoService.encryptSecret(resolved.rawUrl);
    const now = new Date().toISOString();
    const record: ProxyRecordValue = {
      id,
      name: resolved.name,
      mode,
      protocol: resolved.protocol,
      host: resolved.host,
      port: resolved.port,
      urlEncrypted: encrypted.ciphertext,
      urlIv: encrypted.iv,
      urlTag: encrypted.tag,
      urlMasked: maskProxyUrl(resolved.rawUrl),
      bypass: (input.bypass ?? DEFAULT_PROXY_BYPASS).trim() || DEFAULT_PROXY_BYPASS,
      notes: input.notes ?? null,
      lastTestStatus: null,
      lastTestMessage: null,
      lastTestedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    await this.saveRecord(record, Date.now());
    await this.kvdb.recordAuditLog(actor, "proxy.create", id, {
      name: record.name,
      mode: record.mode,
      urlMasked: record.urlMasked,
    });
    return this.toDto(record);
  }

  async updateProxy(id: string, input: UpdateProxyInput, actor = "admin"): Promise<ProxyDto> {
    const rec = await this.kvdb.proxies.getRecord(id);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Proxy '${id}' not found`);
    }

    const prev = rec.value;
    if (input.name && input.name !== prev.name) {
      const dup = await this.kvdb.proxies.getBy("name", input.name);
      if (dup && dup.value.id !== id) {
        throw new AppHttpException(409, "VALIDATION_ERROR", `Proxy name '${input.name}' already exists`);
      }
    }

    const prevRawUrl = this.decryptUrl(prev);
    const resolved = this.buildProxyFields({
      mode: prev.mode,
      protocol: input.protocol ?? prev.protocol,
      host: input.host ?? prev.host,
      port: input.port ?? prev.port,
      url: input.url !== undefined && input.url.length > 0 ? input.url : prevRawUrl,
      name: input.name ?? prev.name,
    });

    const encrypted = this.cryptoService.encryptSecret(resolved.rawUrl);
    const updated: ProxyRecordValue = {
      ...prev,
      name: resolved.name,
      protocol: resolved.protocol,
      host: resolved.host,
      port: resolved.port,
      urlEncrypted: encrypted.ciphertext,
      urlIv: encrypted.iv,
      urlTag: encrypted.tag,
      urlMasked: maskProxyUrl(resolved.rawUrl),
      bypass: input.bypass !== undefined ? input.bypass.trim() || DEFAULT_PROXY_BYPASS : prev.bypass,
      notes: input.notes !== undefined ? input.notes : prev.notes,
      updatedAt: new Date().toISOString(),
    };

    await this.saveRecord(updated, Number(rec.columns.createdAtMs ?? Date.now()));
    await this.kvdb.recordAuditLog(actor, "proxy.update", id, {
      name: updated.name,
      urlMasked: updated.urlMasked,
    });
    return this.toDto(updated);
  }

  async deleteProxy(id: string, actor = "admin"): Promise<{ deleted: true; id: string }> {
    const rec = await this.kvdb.proxies.get(id);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Proxy '${id}' not found`);
    }

    const chromes = await this.kvdb.chromes.findRecords();
    const usingChromes = chromes.filter((c) => c.value.proxyId === id).map((c) => c.value.id);
    if (usingChromes.length > 0) {
      throw new AppHttpException(
        409,
        "VALIDATION_ERROR",
        `Proxy '${id}' is currently assigned to Chrome(s): ${usingChromes.join(", ")}. Switch them to Direct or another proxy first.`,
      );
    }

    await this.kvdb.proxies.delete(id);
    await this.kvdb.recordAuditLog(actor, "proxy.delete", id, { name: rec.name });
    return { deleted: true, id };
  }

  async testProxy(id: string): Promise<ProxyTestResult> {
    const rec = await this.kvdb.proxies.getRecord(id);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Proxy '${id}' not found`);
    }

    const probe = await this.browserManager.testProxyConnectivity(
      rec.value.host,
      rec.value.port,
      3_000,
    );

    const updated: ProxyRecordValue = {
      ...rec.value,
      lastTestStatus: probe.ok ? "ok" : "error",
      lastTestMessage: probe.message,
      lastTestedAt: probe.testedAt,
      updatedAt: probe.testedAt,
    };
    await this.saveRecord(updated, Number(rec.columns.createdAtMs ?? Date.now()));

    return ProxyTestResultSchema.parse({
      ...probe,
      proxyId: id,
    });
  }
}
