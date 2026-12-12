import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);

function loadLocalEnvFile(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

loadLocalEnvFile(path.resolve(__dirname, "../../.env.e2e.local"));

const API_BASE = process.env.E2E_API_URL ?? "http://127.0.0.1:3001";
const WEB_BASE = process.env.E2E_WEB_URL ?? "http://127.0.0.1:3000";
const API_TOKEN =
  process.env.E2E_API_TOKEN ??
  process.env.API_TOKENS?.split(",")[0]?.trim() ??
  "replace-with-strong-api-token";

const REAL_LLM_API_KEY = process.env.E2E_LLM_API_KEY?.trim() ?? "";
const REAL_LLM_PROVIDER = process.env.E2E_LLM_PROVIDER?.trim() || "nvidia";
const REAL_LLM_BASE_URL =
  process.env.E2E_LLM_BASE_URL?.trim() || "https://integrate.api.nvidia.com/v1";
const REAL_LLM_MODEL =
  process.env.E2E_LLM_MODEL?.trim() || "nvidia/nemotron-3.5-lightning-30b-a3b";
const REAL_LLM_TIMEOUT_MS = Number(process.env.E2E_LLM_TIMEOUT_MS ?? 120_000);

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

async function pollTaskUntil<T extends { status: string; ready?: boolean }>(
  taskId: string,
  predicate: (r: T) => boolean,
  timeoutMs = 180_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastResult: T | null = null;
  while (Date.now() < deadline) {
    const res = await apiRequest<T>(`/api/v1/tasks/${taskId}/result`);
    expect(res.status).toBe(200);
    lastResult = res.data;
    if (predicate(res.data)) {
      return res.data;
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  throw new Error(
    `Timed out waiting for task ${taskId}; last=${JSON.stringify(lastResult)}`,
  );
}

async function performWebSocketUpgrade(
  apiBaseUrl: string,
  wsPath: string,
): Promise<{ statusLine: string; initialBytes: Buffer }> {
  const parsed = new URL(apiBaseUrl);
  const host = parsed.hostname;
  const port = parsed.port ? Number(parsed.port) : 80;
  const wsKey = crypto.randomBytes(16).toString("base64");

  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let headerText = "";
    let headerDone = false;
    const bodyChunks: Buffer[] = [];
    let resolved = false;

    const finish = (err?: Error) => {
      if (resolved) return;
      resolved = true;
      socket.destroy();
      if (err) {
        reject(err);
      } else {
        resolve({
          statusLine: headerText.split("\r\n")[0] ?? "",
          initialBytes: Buffer.concat(bodyChunks),
        });
      }
    };

    const timer = setTimeout(() => {
      if (headerDone) {
        finish();
      } else {
        finish(new Error("Timed out waiting for WebSocket upgrade response"));
      }
    }, 5000);

    socket.on("error", (err) => {
      clearTimeout(timer);
      finish(err);
    });

    socket.on("connect", () => {
      socket.write(
        [
          `GET ${wsPath} HTTP/1.1`,
          `Host: ${host}:${port}`,
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Key: ${wsKey}`,
          "Sec-WebSocket-Version: 13",
          "",
          "",
        ].join("\r\n"),
      );
    });

    socket.on("data", (chunk: Buffer) => {
      if (!headerDone) {
        headerText += chunk.toString("latin1");
        const sepIdx = headerText.indexOf("\r\n\r\n");
        if (sepIdx !== -1) {
          headerDone = true;
          const statusLine = headerText.split("\r\n")[0] ?? "";
          if (!statusLine.includes("101")) {
            clearTimeout(timer);
            finish();
            return;
          }
          const remaining = chunk.subarray(sepIdx + 4);
          if (remaining.length > 0) {
            bodyChunks.push(remaining);
          }
          setTimeout(() => {
            clearTimeout(timer);
            finish();
          }, 400);
        }
      } else {
        bodyChunks.push(chunk);
      }
    });
  });
}

describe.skipIf(!REAL_LLM_API_KEY)(
  "Real-Environment Full E2E Flow (NVIDIA NIM + Shared-Key Multi-Model + Live Browser Use)",
  () => {
    const suffix = Date.now().toString(36);
    const targetContainer = `e2e-real-target-${suffix}`;
    const targetUrl = `http://${targetContainer}:9901/`;

    const profileId = `prof_real_${suffix}`;
    const chromeId1 = `chr_real1_${suffix}`;
    const chromeId2 = `chr_real2_${suffix}`;

    let modelGroup30bId = "";
    let modelGroupAltId = "";
    let chromeContainerName = "";

    beforeAll(async () => {
      const fixtureDir = path.resolve(__dirname, "fixtures");
      const htmlScript =
        "const fs=require('fs'),http=require('http');" +
        "const html=fs.readFileSync('/fixtures/mock-target.html','utf8');" +
        "http.createServer((_,res)=>{res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(html);}).listen(9901,'0.0.0.0');";

      await execFileAsync("docker", [
        "run",
        "-d",
        "--rm",
        "--name",
        targetContainer,
        "--network",
        "ai-browser-browsers",
        "-v",
        `${fixtureDir}:/fixtures:ro`,
        "ai-browser/playwright-worker:dev",
        "node",
        "-e",
        htmlScript,
      ]);
      await new Promise((r) => setTimeout(r, 1000));
    }, 60_000);

    afterAll(async () => {
      await apiRequest(`/api/v1/chromes/${chromeId1}?deleteProfile=true`, {
        method: "DELETE",
      }).catch(() => {});
      await apiRequest(`/api/v1/chromes/${chromeId2}?deleteProfile=true`, {
        method: "DELETE",
      }).catch(() => {});
      await apiRequest(`/api/v1/profiles/${profileId}`, { method: "DELETE" }).catch(() => {});
      if (modelGroupAltId) {
        await apiRequest(`/api/v1/models/${modelGroupAltId}`, { method: "DELETE" }).catch(() => {});
      }
      if (modelGroup30bId) {
        await apiRequest(`/api/v1/models/${modelGroup30bId}`, { method: "DELETE" }).catch(() => {});
      }
      await execFileAsync("docker", ["rm", "-f", targetContainer]).catch(() => {});
    });

    it(
      "manages shared-key model groups, verifies live NVIDIA NIM connectivity, runs real browser-use AI + hybrid verifier + persistence + VNC + Web BFF",
      async () => {
        // 1. Health check
        const healthResp = await fetch(`${API_BASE}/api/v1/health`);
        expect(healthResp.status).toBe(200);
        const health = (await healthResp.json()) as { status: string; kvdb?: { ok: boolean } };
        expect(health.status).toBe("ok");
        expect(health.kvdb?.ok).toBe(true);

        // 2. Create primary AI Key + Model group (30B) and a second group sharing the SAME key via sourceModelId
        const group30bName = `NVIDIA 30B Real ${suffix}`;
        const groupAltName = `NVIDIA Alt Group ${suffix}`;

        const mod1 = await apiRequest<{
          id: string;
          name: string;
          provider: string;
          modelName: string;
          apiKeyMasked: string;
          keyFingerprint?: string | null;
        }>("/api/v1/ai-keys", {
          method: "POST",
          body: JSON.stringify({
            name: group30bName,
            provider: REAL_LLM_PROVIDER,
            modelName: REAL_LLM_MODEL,
            baseUrl: REAL_LLM_BASE_URL,
            apiKey: REAL_LLM_API_KEY,
            isDefault: false,
            timeoutMs: REAL_LLM_TIMEOUT_MS,
            notes: "Real E2E 30B test group",
          }),
        });
        expect(mod1.status).toBe(201);
        expect(mod1.data.modelName).toBe(REAL_LLM_MODEL);
        expect(mod1.data.keyFingerprint).toBeTruthy();
        expect(JSON.stringify(mod1.data)).not.toContain(REAL_LLM_API_KEY);
        modelGroup30bId = mod1.data.id;

        const mod2 = await apiRequest<{
          id: string;
          name: string;
          provider: string;
          modelName: string;
          baseUrl: string | null;
          apiKeyMasked: string;
          keyFingerprint?: string | null;
        }>("/api/v1/ai-keys", {
          method: "POST",
          body: JSON.stringify({
            name: groupAltName,
            provider: REAL_LLM_PROVIDER,
            modelName: "meta/llama-3.3-70b-instruct",
            sourceModelId: modelGroup30bId,
            isDefault: false,
            timeoutMs: REAL_LLM_TIMEOUT_MS,
            notes: "Cloned group sharing same NVIDIA API Key",
          }),
        });
        expect(mod2.status).toBe(201);
        expect(mod2.data.apiKeyMasked).toBe(mod1.data.apiKeyMasked);
        expect(mod2.data.keyFingerprint).toBe(mod1.data.keyFingerprint);
        expect(mod2.data.baseUrl).toBe(REAL_LLM_BASE_URL);
        modelGroupAltId = mod2.data.id;

        // 3. Live connectivity test on the 30B group
        const connRes = await apiRequest<{ ok: boolean; latencyMs: number; message: string }>(
          `/api/v1/models/${modelGroup30bId}/test`,
          { method: "POST" },
        );
        expect([200, 201]).toContain(connRes.status);
        expect(connRes.data.ok).toBe(true);

        // 4. Create Profile bound to 30B group -> Create & Start Chrome
        const profRes = await apiRequest<{ id: string; defaultModelId: string | null }>(
          "/api/v1/profiles",
          {
            method: "POST",
            body: JSON.stringify({
              id: profileId,
              name: `Real E2E Profile ${suffix}`,
              defaultModelId: modelGroup30bId,
            }),
          },
        );
        expect(profRes.status).toBe(201);
        expect(profRes.data.defaultModelId).toBe(modelGroup30bId);

        const chrRes = await apiRequest<{
          id: string;
          status: string;
          containerName: string;
        }>("/api/v1/chromes", {
          method: "POST",
          body: JSON.stringify({
            id: chromeId1,
            name: `Real E2E Chrome ${suffix}`,
            profileMode: "existing",
            profileId,
            autoStart: true,
          }),
        });
        expect(chrRes.status).toBe(201);
        expect(chrRes.data.status).toBe("running");
        chromeContainerName = chrRes.data.containerName;

        const { stdout: pidBefore } = await execFileAsync("docker", [
          "exec",
          chromeContainerName,
          "pgrep",
          "-o",
          "-f",
          "chromium",
        ]);

        // 5. Real AI Task #1: natural language via Profile-bound 30B model + hybrid strict verification
        const aiTask1 = await apiRequest<{ taskId: string; status: string }>("/api/v1/tasks", {
          method: "POST",
          body: JSON.stringify({
            chromeId: chromeId1,
            mode: "natural",
            engine: "browser-use",
            verificationMode: "hybrid",
            strictVerification: true,
            instruction: `Open ${targetUrl}, inspect the Orders Dashboard table, and report the order IDs and dollar amounts you see (including ORD-1001 and ORD-1002).`,
            maxSteps: 15,
            timeoutMs: REAL_LLM_TIMEOUT_MS,
          }),
        });
        expect(aiTask1.status).toBe(202);

        const aiResult1 = await pollTaskUntil<{
          ready: boolean;
          status: string;
          success: boolean;
          model: string | null;
          modelId?: string | null;
          summary: string | null;
          verification: {
            mode: string;
            passed: boolean;
            degraded?: boolean;
            reason: string;
          } | null;
          screenshot: string | null;
          artifacts: Array<{ id: string; type: string; url: string }>;
          executionLog: Array<{ step: number; action: string; status: string; detail?: string }>;
          error: { code: string; message: string } | null;
        }>(aiTask1.data.taskId, (r) => Boolean(r.ready), 180_000);

        expect(aiResult1.error).toBeNull();
        expect(aiResult1.status).toBe("success");
        expect(aiResult1.success).toBe(true);
        expect(aiResult1.model).toBe(REAL_LLM_MODEL);
        expect(aiResult1.modelId).toBe(modelGroup30bId);
        expect(aiResult1.verification?.passed).toBe(true);
        expect(aiResult1.verification?.degraded).not.toBe(true);
        expect(aiResult1.summary ?? "").toMatch(/ORD-1001|249/i);
        expect(aiResult1.executionLog.length).toBeGreaterThan(0);

        // Verify Chrome process remained alive across browser-use run
        const { stdout: pidAfter } = await execFileAsync("docker", [
          "exec",
          chromeContainerName,
          "pgrep",
          "-o",
          "-f",
          "chromium",
        ]);
        expect(pidAfter.trim()).toBe(pidBefore.trim());

        // Download artifact produced by real AI execution if present
        if (aiResult1.artifacts.length > 0) {
          const artResp = await fetch(`${API_BASE}${aiResult1.artifacts[0]!.url}`, {
            headers: { Authorization: `Bearer ${API_TOKEN}` },
          });
          expect(artResp.status).toBe(200);
        }

        // 6. Real AI Task #2: specify Alt Group + override modelName to 30B (same key, explicit routing)
        const aiTask2 = await apiRequest<{ taskId: string }>("/api/v1/tasks", {
          method: "POST",
          body: JSON.stringify({
            chromeId: chromeId1,
            mode: "natural",
            engine: "browser-use",
            model: groupAltName,
            modelName: REAL_LLM_MODEL,
            verificationMode: "rule",
            instruction: `On ${targetUrl}, enter "ORD-1002" into the search input, click the Apply button, and report the updated Filtered status text on the page.`,
            maxSteps: 25,
            timeoutMs: REAL_LLM_TIMEOUT_MS,
          }),
        });
        expect(aiTask2.status).toBe(202);
        const aiResult2 = await pollTaskUntil<{
          ready: boolean;
          status: string;
          success: boolean;
          model: string | null;
          modelId?: string | null;
          summary: string | null;
          error: { code: string; message: string } | null;
        }>(aiTask2.data.taskId, (r) => Boolean(r.ready), 180_000);
        expect(aiResult2.error).toBeNull();
        expect(aiResult2.status).toBe("success");
        expect(aiResult2.model).toBe(REAL_LLM_MODEL);
        expect(aiResult2.modelId).toBe(modelGroupAltId);
        expect(aiResult2.summary ?? "").toMatch(/ORD-1002/i);

        // 7. Playwright Actions + Cookie/localStorage persistence across Chrome container delete & recreate
        const actTask = await apiRequest<{ taskId: string }>("/api/v1/tasks", {
          method: "POST",
          body: JSON.stringify({
            chromeId: chromeId1,
            mode: "actions",
            actions: [
              { type: "goto", url: targetUrl, waitUntil: "load" },
              { type: "click", selector: "#save-probe-btn" },
              { type: "screenshot", fullPage: false },
            ],
          }),
        });
        expect(actTask.status).toBe(202);
        const actDone = await pollTaskUntil<{
          ready: boolean;
          status: string;
          screenshot: string | null;
        }>(actTask.data.taskId, (r) => Boolean(r.ready), 60_000);
        expect(actDone.status).toBe("success");
        expect(actDone.screenshot).toBeTruthy();

        // 8. VNC Ticket + RFB Handshake + Takeover/Release
        const vncRes = await apiRequest<{ ticket: string; wsPath: string }>(
          `/api/v1/chromes/${chromeId1}/vnc-session`,
          { method: "POST" },
        );
        expect([200, 201]).toContain(vncRes.status);
        const vncUpgrade = await performWebSocketUpgrade(API_BASE, vncRes.data.wsPath);
        expect(vncUpgrade.statusLine).toContain("101");
        expect(vncUpgrade.initialBytes.toString("ascii")).toContain("RFB 003.");

        await apiRequest(`/api/v1/chromes/${chromeId1}/takeover`, { method: "POST" });
        await apiRequest(`/api/v1/chromes/${chromeId1}/release`, { method: "POST" });

        // 9. Rebuild Chrome with same Profile and confirm storage persisted
        const delChr1 = await apiRequest<{ deleted: boolean; profilePreserved: boolean }>(
          `/api/v1/chromes/${chromeId1}`,
          { method: "DELETE" },
        );
        expect(delChr1.status).toBe(200);
        expect(delChr1.data.profilePreserved).toBe(true);

        const chr2Res = await apiRequest<{ id: string; status: string }>("/api/v1/chromes", {
          method: "POST",
          body: JSON.stringify({
            id: chromeId2,
            name: `Real E2E Chrome Rebuilt ${suffix}`,
            profileMode: "existing",
            profileId,
            autoStart: true,
          }),
        });
        expect(chr2Res.status).toBe(201);
        expect(chr2Res.data.status).toBe("running");

        const verifyPersist = await apiRequest<{ taskId: string }>("/api/v1/tasks", {
          method: "POST",
          body: JSON.stringify({
            chromeId: chromeId2,
            mode: "actions",
            actions: [
              { type: "goto", url: targetUrl, waitUntil: "load" },
              { type: "extract", selector: "#probe-status", key: "probe" },
              { type: "extract", selector: "#cookie-status", key: "cookie" },
            ],
          }),
        });
        const persistDone = await pollTaskUntil<{
          ready: boolean;
          status: string;
          data?: { probe?: string; cookie?: string };
        }>(verifyPersist.data.taskId, (r) => Boolean(r.ready), 60_000);
        expect(persistDone.status).toBe("success");
        expect(persistDone.data?.probe).toBe("Probe: retained-v1");
        expect(persistDone.data?.cookie).toBe("Cookie: cookie-ok");

        // 10. Web BFF login + /models & /chromes/:id verification
        const authResp = await fetch(`${WEB_BASE}/api/auth`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: API_TOKEN }),
        });
        expect(authResp.status).toBe(200);
        const cookiePair = (authResp.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
        const webModels = await fetch(`${WEB_BASE}/api/backend/models`, {
          headers: { Cookie: cookiePair },
        });
        expect(webModels.status).toBe(200);
        const modelRows = (await webModels.json()) as Array<{ id: string; keyFingerprint?: string }>;
        expect(modelRows.some((m) => m.id === modelGroup30bId)).toBe(true);
        expect(modelRows.some((m) => m.id === modelGroupAltId)).toBe(true);

        for (const pagePath of ["/models", "/profiles", "/templates", `/chromes/${chromeId2}`]) {
          const p = await fetch(`${WEB_BASE}${pagePath}`);
          expect(p.status).toBe(200);
        }
      },
      300_000,
    );
  },
);
