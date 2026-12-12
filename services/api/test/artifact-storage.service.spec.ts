import { describe, expect, it } from "vitest";
import { KvdbService } from "../src/kvdb/kvdb.service";
import { ArtifactStorageService } from "../src/tasks/artifact-storage.service";

describe("ArtifactStorageService (kvdb putBlob/getBlob)", () => {
  it("stores and retrieves binary and JSON artifacts using chunked blobs", async () => {
    const kvdb = new KvdbService(undefined, { driver: "sqlite", url: ":memory:" });
    await kvdb.onModuleInit();

    try {
      const storage = new ArtifactStorageService(kvdb);
      const samplePng = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

      const refs = await storage.saveInlineArtifacts("tsk_art_1", [
        {
          type: "screenshot",
          mimeType: "image/png",
          filename: "final.png",
          contentBase64: samplePng.toString("base64"),
        },
        {
          type: "snapshot",
          mimeType: "application/json",
          filename: "dom.json",
          contentBase64: Buffer.from(JSON.stringify({ ok: true })).toString("base64"),
        },
      ]);

      expect(refs).toHaveLength(2);
      expect(refs[0]?.url).toMatch(/^\/api\/v1\/artifacts\/art_/);

      const loadedPng = await storage.getArtifact(refs[0]!.id);
      expect(loadedPng.meta.mimeType).toBe("image/png");
      expect(loadedPng.buffer.equals(samplePng)).toBe(true);

      const loadedJson = await storage.getArtifact(refs[1]!.id);
      expect(JSON.parse(loadedJson.buffer.toString("utf8"))).toEqual({ ok: true });

      await expect(storage.getArtifact("../escape")).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
      });
    } finally {
      await kvdb.onModuleDestroy();
    }
  });
});
