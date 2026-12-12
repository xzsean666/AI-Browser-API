import crypto from "node:crypto";
import { Inject, Injectable, Optional } from "@nestjs/common";
import { SafeIdentifierSchema, type InlineArtifact, type TaskArtifactRef } from "@ai-browser/contracts";
import type { ApiConfig } from "../app.module";
import { AppHttpException } from "../common/http-exception.filter";
import { KvdbService } from "../kvdb/kvdb.service";
import type { ArtifactMetaValue } from "../kvdb/schemas";

export const MAX_SINGLE_ARTIFACT_BYTES = 25 * 1024 * 1024; // 25 MB

@Injectable()
export class ArtifactStorageService {
  private readonly defaultTtlMs: number;

  constructor(
    @Inject(KvdbService) private readonly kvdb: KvdbService,
    @Optional() @Inject(Symbol.for("API_CONFIG")) apiConfig?: ApiConfig,
  ) {
    this.defaultTtlMs = apiConfig?.ARTIFACT_TTL_MS ?? 7 * 24 * 60 * 60 * 1000;
  }

  async saveInlineArtifacts(
    taskId: string,
    artifacts: InlineArtifact[],
    ttlMs = this.defaultTtlMs,
  ): Promise<TaskArtifactRef[]> {
    const refs: TaskArtifactRef[] = [];

    for (const item of artifacts) {
      if (!item.contentBase64) continue;
      const buffer = Buffer.from(item.contentBase64, "base64");
      if (buffer.length > MAX_SINGLE_ARTIFACT_BYTES) {
        throw new AppHttpException(
          413,
          "VALIDATION_ERROR",
          `Artifact '${item.filename}' exceeds maximum allowed size of ${MAX_SINGLE_ARTIFACT_BYTES} bytes`,
        );
      }

      const id = `art_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
      const blobKey = `artifact:${taskId}:${id}`;
      const now = new Date().toISOString();

      await this.kvdb.artifacts.putBlob(blobKey, buffer, {
        contentType: item.mimeType,
        ttlMs,
        maxBlobSize: MAX_SINGLE_ARTIFACT_BYTES,
      });

      const meta: ArtifactMetaValue = {
        id,
        taskId,
        type: item.type,
        mimeType: item.mimeType,
        filename: item.filename,
        sizeBytes: buffer.length,
        blobKey,
        createdAt: now,
      };

      await this.kvdb.artifactMeta.set(id, meta, {
        keys: {
          taskId,
          type: item.type,
          createdAtMs: Date.now(),
        },
        ttlMs,
      });

      refs.push({
        id,
        type: item.type,
        mimeType: item.mimeType,
        filename: item.filename,
        url: `/api/v1/artifacts/${id}`,
        sizeBytes: buffer.length,
      });
    }

    return refs;
  }

  async getArtifact(id: string): Promise<{ meta: ArtifactMetaValue; buffer: Buffer }> {
    if (!SafeIdentifierSchema.safeParse(id).success) {
      throw new AppHttpException(400, "VALIDATION_ERROR", "Invalid artifact ID");
    }
    const meta = await this.kvdb.artifactMeta.get(id);
    if (!meta) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Artifact '${id}' not found`);
    }
    const buffer = await this.kvdb.artifacts.getBlob(meta.blobKey);
    if (!buffer) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Artifact blob '${id}' expired or missing`);
    }
    return { meta, buffer };
  }
}
