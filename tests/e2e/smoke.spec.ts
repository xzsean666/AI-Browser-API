import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);

const API_BASE = process.env.E2E_API_URL ?? "http://127.0.0.1:3001";
const API_TOKEN =
  process.env.E2E_API_TOKEN ??
  process.env.API_TOKENS?.split(",")[0]?.trim() ??
  "replace-with-strong-api-token";

async function apiRequest<T>(
  urlPath: string,
  init: RequestInit = {},
): Promise<{ status: number; data: T }> {
  const headers = new Headers(init.headers);
  if (!headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${API_TOKEN}`);
  }
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const resp = await fetch(`${API_BASE}${urlPath}`, { ...init, headers });
  const text = await resp.text();
  const data = text ? (JSON.parse(text) as T) : (null as T);
  return { status: resp.status, data };
}

describe("E2E Async Smoke Flow", () => {
  let targetUrl = "";
  let containerName: string | null = null;
  let fixtureServer: http.Server | null = null;

  beforeAll(async () => {
    const fixtureDir = path.resolve(__dirname, "fixtures");
    const explicitHost = process.env.E2E_FIXTURE_HOST?.trim();

    if (explicitHost) {
      const html = fs.readFileSync(path.join(fixtureDir, "mock-target.html"), "utf8");
      fixtureServer = http.createServer((_req, res) => {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
      });
      const port = await new Promise<number>((resolve) => {
        fixtureServer!.listen(0, "0.0.0.0", () => {
          const addr = fixtureServer!.address();
          resolve(typeof addr === "object" && addr ? addr.port : 0);
        });
      });
      targetUrl = `http://${explicitHost}:${port}/`;
      return;
    }

    // Run isolated fixture server on ai-browser-browsers so Chrome never accesses host loopback
    containerName = `e2e-smoke-target-${Date.now().toString(36)}`;
    const htmlScript =
      "const fs=require('fs'),http=require('http');" +
      "const html=fs.readFileSync('/fixtures/mock-target.html','utf8');" +
      "http.createServer((_,res)=>{res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(html);}).listen(9901,'0.0.0.0');";

    await execFileAsync("docker", [
      "run",
      "-d",
      "--rm",
      "--name",
      containerName,
      "--network",
      "ai-browser-browsers",
      "-v",
      `${fixtureDir}:/fixtures:ro`,
      "ai-browser/playwright-worker:dev",
      "node",
      "-e",
      htmlScript,
    ]);
    await new Promise((r) => setTimeout(r, 800));
    targetUrl = `http://${containerName}:9901/`;
  });

  afterAll(async () => {
    if (containerName) {
      await execFileAsync("docker", ["rm", "-f", containerName]).catch(() => {});
    }
    if (fixtureServer) {
      await new Promise<void>((resolve) => fixtureServer!.close(() => resolve()));
    }
  });

  it("completes Profile -> Chrome -> Tabs -> 202 Async Task -> Blob Artifact -> Chrome Rebuild persistence", async () => {
    // 1. Health check
    const healthResp = await fetch(`${API_BASE}/api/v1/health`);
    expect(healthResp.status).toBe(200);
    const health = (await healthResp.json()) as { status: string; kvdb?: { ok: boolean } };
    expect(health.status).toBe("ok");
    expect(health.kvdb?.ok).toBe(true);

    const suffix = Date.now().toString(36);
    const profileId = `prof_smoke_${suffix}`;
    const chromeId1 = `chr_smoke1_${suffix}`;
    const chromeId2 = `chr_smoke2_${suffix}`;

    // 2. Create blank Profile -> Create & Start Chrome -> List/Open Tabs
    const profRes = await apiRequest<{ id: string }>("/api/v1/profiles", {
      method: "POST",
      body: JSON.stringify({ id: profileId, name: "Smoke Profile" }),
    });
    expect(profRes.status).toBe(201);

    const chrRes = await apiRequest<{ id: string; status: string }>("/api/v1/chromes", {
      method: "POST",
      body: JSON.stringify({
        id: chromeId1,
        name: "Smoke Chrome 1",
        profileMode: "existing",
        profileId,
        autoStart: true,
      }),
    });
    expect(chrRes.status).toBe(201);
    expect(chrRes.data.status).toBe("running");

    const tabsBefore = await apiRequest<Array<{ targetId: string }>>(
      `/api/v1/chromes/${chromeId1}/tabs`,
    );
    expect(tabsBefore.status).toBe(200);
    expect(tabsBefore.data.length).toBeGreaterThanOrEqual(1);

    const newTab = await apiRequest<{ targetId: string }>(`/api/v1/chromes/${chromeId1}/tabs`, {
      method: "POST",
      body: JSON.stringify({ url: targetUrl }),
    });
    expect(newTab.status).toBe(201);

    // 3. Submit actions task -> MUST return 202 Accepted immediately (< 1500ms)
    const submitStart = Date.now();
    const taskRes = await apiRequest<{ taskId: string; status: string }>("/api/v1/tasks", {
      method: "POST",
      body: JSON.stringify({
        chromeId: chromeId1,
        tabId: newTab.data.targetId,
        mode: "actions",
        actions: [
          { type: "goto", url: targetUrl, waitUntil: "load" },
          { type: "click", selector: "#save-probe-btn" },
          { type: "fill", selector: "#search-input", value: "ORD-1001" },
          { type: "click", selector: "#apply-btn" },
          { type: "extract", selector: ".order-amount", key: "firstAmount" },
          { type: "extract", selector: "#probe-status", key: "probeSaved" },
          { type: "extract", selector: "#cookie-status", key: "cookieSaved" },
          { type: "screenshot", fullPage: false },
        ],
      }),
    });
    const submitDuration = Date.now() - submitStart;
    expect(taskRes.status).toBe(202);
    expect(taskRes.data.status).toBe("queued");
    expect(submitDuration).toBeLessThan(1500);

    // 4. Poll until ready: true
    let result: {
      ready: boolean;
      status: string;
      success: boolean;
      data: Record<string, unknown> | null;
      screenshot: string | null;
      artifacts: Array<{ id: string; url: string }>;
    } | null = null;

    for (let i = 0; i < 60; i++) {
      const poll = await apiRequest<typeof result>(`/api/v1/tasks/${taskRes.data.taskId}/result`);
      expect(poll.status).toBe(200);
      if (poll.data?.ready) {
        result = poll.data;
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }

    expect(result).not.toBeNull();
    expect(result!.status).toBe("success");
    expect(result!.success).toBe(true);
    expect(result!.data).toMatchObject({
      firstAmount: "$249.00",
      probeSaved: "Probe: retained-v1",
      cookieSaved: "Cookie: cookie-ok",
    });
    expect(result!.screenshot).toBeTruthy();

    // 5. Download kvdb Blob artifact
    const artResp = await fetch(`${API_BASE}${result!.screenshot!}`, {
      headers: { Authorization: `Bearer ${API_TOKEN}` },
    });
    expect(artResp.status).toBe(200);
    const pngBytes = Buffer.from(await artResp.arrayBuffer());
    expect(pngBytes.subarray(0, 4).toString("hex")).toBe("89504e47");

    // 6. Delete Chrome container -> Profile retained -> Rebind to new Chrome -> verify persisted storage
    const delChr = await apiRequest<{ deleted: boolean; profilePreserved: boolean }>(
      `/api/v1/chromes/${chromeId1}`,
      { method: "DELETE" },
    );
    expect(delChr.status).toBe(200);
    expect(delChr.data.profilePreserved).toBe(true);

    const chr2Res = await apiRequest<{ id: string; status: string }>("/api/v1/chromes", {
      method: "POST",
      body: JSON.stringify({
        id: chromeId2,
        name: "Smoke Chrome 2",
        profileMode: "existing",
        profileId,
        autoStart: true,
      }),
    });
    expect(chr2Res.status).toBe(201);
    expect(chr2Res.data.status).toBe("running");

    // Verify localStorage AND persistent cookie set during Chrome 1 survived into Chrome 2 via ./data/browsers/chrome/profiles/<profileId>
    const hostProfileDir = path.resolve(__dirname, "../../data/browsers/chrome/profiles", profileId);
    expect(fs.existsSync(hostProfileDir)).toBe(true);

    const persistTask = await apiRequest<{ taskId: string }>("/api/v1/tasks", {
      method: "POST",
      body: JSON.stringify({
        chromeId: chromeId2,
        mode: "actions",
        actions: [
          { type: "goto", url: targetUrl, waitUntil: "load" },
          {
            type: "extract",
            selector: "#probe-status",
            key: "persisted",
          },
          {
            type: "extract",
            selector: "#cookie-status",
            key: "persistedCookie",
          },
        ],
      }),
    });
    expect(persistTask.status).toBe(202);
    let persistedValue: unknown = null;
    let persistedCookieValue: unknown = null;
    for (let i = 0; i < 40; i++) {
      const p = await apiRequest<{
        ready: boolean;
        status: string;
        data?: { persisted?: unknown; persistedCookie?: unknown };
      }>(`/api/v1/tasks/${persistTask.data.taskId}/result`);
      if (p.data?.ready) {
        expect(p.data.status).toBe("success");
        persistedValue = p.data.data?.persisted;
        persistedCookieValue = p.data.data?.persistedCookie;
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    expect(persistedValue).toBe("Probe: retained-v1");
    expect(persistedCookieValue).toBe("Cookie: cookie-ok");

    // Cleanup test Chrome & Profile (must also remove host ./data/browsers/chrome/profiles/<profileId>)
    const delAll = await apiRequest<{ deleted: boolean }>(`/api/v1/chromes/${chromeId2}?deleteProfile=true`, {
      method: "DELETE",
    });
    expect(delAll.status).toBe(200);
    expect(fs.existsSync(hostProfileDir)).toBe(false);
  }, 120_000);
});
