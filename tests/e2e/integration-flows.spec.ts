import { execFile } from "node:child_process";
import crypto from "node:crypto";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);

const API_BASE = process.env.E2E_API_URL ?? "http://127.0.0.1:3001";
const WEB_BASE = process.env.E2E_WEB_URL ?? "http://127.0.0.1:3000";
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

async function pollTaskUntil<T extends { status: string; ready?: boolean }>(
  taskId: string,
  predicate: (r: T) => boolean,
  timeoutMs = 60_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await apiRequest<T>(`/api/v1/tasks/${taskId}/result`);
    expect(res.status).toBe(200);
    if (predicate(res.data)) {
      return res.data;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for task ${taskId}`);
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
      const reqLines = [
        `GET ${wsPath} HTTP/1.1`,
        `Host: ${host}:${port}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Key: ${wsKey}`,
        "Sec-WebSocket-Version: 13",
        "",
        "",
      ];
      socket.write(reqLines.join("\r\n"));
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
          const headerByteLen = sepIdx + 4;
          const remaining = chunk.subarray(headerByteLen);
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

describe("E2E Integration Flows (TASK-028)", () => {
  const suffix = Date.now().toString(36);
  const targetContainer = `e2e-int-target-${suffix}`;
  const llmContainer = `e2e-int-llm-${suffix}`;
  const targetUrl = `http://${targetContainer}:9901/`;
  const llmBaseUrl = `http://${llmContainer}:9900/v1`;

  const chromeId = `chr_int_${suffix}`;
  let chromeContainerName = "";
  let modelId = "";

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

    await execFileAsync("docker", [
      "run",
      "-d",
      "--rm",
      "--name",
      llmContainer,
      "--network",
      "ai-browser-control",
      "-v",
      `${fixtureDir}:/fixtures:ro`,
      "-e",
      "MOCK_LLM_PORT=9900",
      "ai-browser/playwright-worker:dev",
      "node",
      "/fixtures/mock-llm-server.mjs",
    ]);

    await new Promise((r) => setTimeout(r, 1000));

    const chr = await apiRequest<{ id: string; containerName: string; status: string }>(
      "/api/v1/chromes",
      {
        method: "POST",
        body: JSON.stringify({
          id: chromeId,
          name: "Integration Chrome",
          profileMode: "new",
          autoStart: true,
        }),
      },
    );
    expect(chr.status).toBe(201);
    expect(chr.data.status).toBe("running");
    chromeContainerName = chr.data.containerName;

    const mod = await apiRequest<{ id: string }>("/api/v1/models", {
      method: "POST",
      body: JSON.stringify({
        name: `Mock LLM ${suffix}`,
        provider: "openai_compatible",
        modelName: "mock-model",
        baseUrl: llmBaseUrl,
        apiKey: "sk-e2e-mock-secret-key",
        isDefault: false,
      }),
    });
    expect(mod.status).toBe(201);
    modelId = mod.data.id;
  }, 60_000);

  afterAll(async () => {
    await apiRequest(`/api/v1/chromes/${chromeId}?deleteProfile=true`, { method: "DELETE" }).catch(
      () => {},
    );
    if (modelId) {
      await apiRequest(`/api/v1/models/${modelId}`, { method: "DELETE" }).catch(() => {});
    }
    await execFileAsync("docker", ["rm", "-f", targetContainer]).catch(() => {});
    await execFileAsync("docker", ["rm", "-f", llmContainer]).catch(() => {});
  });

  it("executes natural task with browser-use-worker + Mock LLM + ResultAnalyzer while keeping Chrome PID alive", async () => {
    const modelTest = await apiRequest<{ ok: boolean; modelId: string }>(
      `/api/v1/models/${modelId}/test`,
      { method: "POST" },
    );
    expect([200, 201]).toContain(modelTest.status);
    expect(modelTest.data.ok).toBe(true);

    const { stdout: pidBefore } = await execFileAsync("docker", [
      "exec",
      chromeContainerName,
      "pgrep",
      "-o",
      "-f",
      "chromium",
    ]);

    const taskRes = await apiRequest<{ taskId: string; status: string }>("/api/v1/tasks", {
      method: "POST",
      body: JSON.stringify({
        chromeId,
        mode: "natural",
        engine: "browser-use",
        model: modelId,
        verificationMode: "hybrid",
        instruction: `Open ${targetUrl} and summarize the Orders Dashboard`,
        maxSteps: 6,
      }),
    });
    expect(taskRes.status).toBe(202);

    const result = await pollTaskUntil<{
      ready: boolean;
      status: string;
      success: boolean;
      verification: { passed: boolean; mode: string } | null;
      summary: string | null;
    }>(taskRes.data.taskId, (r) => Boolean(r.ready), 90_000);

    expect(result.status).toBe("success");
    expect(result.success).toBe(true);
    expect(result.verification?.passed).toBe(true);

    const { stdout: pidAfter } = await execFileAsync("docker", [
      "exec",
      chromeContainerName,
      "pgrep",
      "-o",
      "-f",
      "chromium",
    ]);
    expect(pidAfter.trim()).toBe(pidBefore.trim());
  }, 120_000);

  it("enforces idempotencyKey, takeover lock, and sensitive action approve/reject lifecycle", async () => {
    // 1. Idempotency key deduplication
    const idemKey = `idem-int-${suffix}`;
    const body = JSON.stringify({
      chromeId,
      mode: "actions",
      idempotencyKey: idemKey,
      actions: [{ type: "goto", url: targetUrl, waitUntil: "load" }],
    });
    const r1 = await apiRequest<{ taskId: string }>("/api/v1/tasks", { method: "POST", body });
    const r2 = await apiRequest<{ taskId: string }>("/api/v1/tasks", { method: "POST", body });
    expect(r1.status).toBe(202);
    expect(r2.status).toBe(202);
    expect(r2.data.taskId).toBe(r1.data.taskId);
    await pollTaskUntil<{ status: string; ready: boolean }>(
      r1.data.taskId,
      (r) => Boolean(r.ready),
    );

    // 1b. Retry endpoint clones existing task into a fresh 202 queued task
    const retryRes = await apiRequest<{ taskId: string; status: string }>(
      `/api/v1/tasks/${r1.data.taskId}/retry`,
      { method: "POST" },
    );
    expect(retryRes.status).toBe(202);
    expect(retryRes.data.taskId).not.toBe(r1.data.taskId);
    const retryDone = await pollTaskUntil<{ status: string; ready: boolean }>(
      retryRes.data.taskId,
      (r) => Boolean(r.ready),
    );
    expect(retryDone.status).toBe("success");

    // 2. Human takeover lock blocks queued tasks until released
    const takeoverRes = await apiRequest<{ controlMode: string }>(
      `/api/v1/chromes/${chromeId}/takeover`,
      { method: "POST" },
    );
    expect([200, 201]).toContain(takeoverRes.status);
    expect(takeoverRes.data.controlMode).toBe("human_takeover");

    const lockedTask = await apiRequest<{ taskId: string }>("/api/v1/tasks", {
      method: "POST",
      body: JSON.stringify({
        chromeId,
        mode: "actions",
        actions: [{ type: "goto", url: targetUrl, waitUntil: "load" }],
      }),
    });
    expect(lockedTask.status).toBe(202);
    await new Promise((r) => setTimeout(r, 1500));
    const duringTakeover = await apiRequest<{ status: string; ready: boolean }>(
      `/api/v1/tasks/${lockedTask.data.taskId}/result`,
    );
    expect(duringTakeover.data.ready).toBe(false);
    expect(duringTakeover.data.status).toBe("queued");

    const releaseRes = await apiRequest<{ controlMode: string }>(
      `/api/v1/chromes/${chromeId}/release`,
      { method: "POST" },
    );
    expect([200, 201]).toContain(releaseRes.status);
    expect(releaseRes.data.controlMode).toBe("idle");

    const releasedResult = await pollTaskUntil<{ status: string; ready: boolean }>(
      lockedTask.data.taskId,
      (r) => Boolean(r.ready),
    );
    expect(releasedResult.status).toBe("success");

    // 3. Sensitive action -> waiting_human -> approve -> completes
    const approveTask = await apiRequest<{ taskId: string }>("/api/v1/tasks", {
      method: "POST",
      body: JSON.stringify({
        chromeId,
        mode: "actions",
        actions: [
          { type: "goto", url: targetUrl, waitUntil: "load" },
          { type: "click", selector: "#pay-btn", sensitive: true },
          { type: "extract", selector: "#payment-status", key: "paymentStatus" },
        ],
      }),
    });
    expect(approveTask.status).toBe(202);

    await pollTaskUntil<{
      status: string;
    }>(approveTask.data.taskId, (r) => r.status === "waiting_human");
    const pausedStatus = await apiRequest<{ status: string; humanReason: string | null }>(
      `/api/v1/tasks/${approveTask.data.taskId}`,
    );
    expect(pausedStatus.status).toBe(200);
    expect(pausedStatus.data.humanReason).toBe("sensitive_action");

    const approveAction = await apiRequest<{ status: string }>(
      `/api/v1/tasks/${approveTask.data.taskId}/approve`,
      {
        method: "POST",
        body: JSON.stringify({ note: "Approved in E2E test" }),
      },
    );
    expect([200, 201]).toContain(approveAction.status);

    const approvedDone = await pollTaskUntil<{
      ready: boolean;
      status: string;
      data?: { paymentStatus?: string };
    }>(approveTask.data.taskId, (r) => Boolean(r.ready));
    expect(approvedDone.status).toBe("success");
    expect(approvedDone.data?.paymentStatus).toBe("Payment Executed");

    // 4. Sensitive action -> waiting_human -> reject -> HUMAN_REJECTED
    const rejectTask = await apiRequest<{ taskId: string }>("/api/v1/tasks", {
      method: "POST",
      body: JSON.stringify({
        chromeId,
        mode: "actions",
        actions: [
          { type: "goto", url: targetUrl, waitUntil: "load" },
          { type: "click", selector: "#pay-btn", sensitive: true },
        ],
      }),
    });
    await pollTaskUntil<{ status: string }>(
      rejectTask.data.taskId,
      (r) => r.status === "waiting_human",
    );

    const rejectAction = await apiRequest<{ status: string }>(
      `/api/v1/tasks/${rejectTask.data.taskId}/reject`,
      {
        method: "POST",
        body: JSON.stringify({ note: "Rejected in E2E test" }),
      },
    );
    expect([200, 201]).toContain(rejectAction.status);

    const rejectedDone = await pollTaskUntil<{
      ready: boolean;
      status: string;
      error?: { code?: string };
    }>(rejectTask.data.taskId, (r) => Boolean(r.ready));
    expect(rejectedDone.status).toBe("failed");
    expect(rejectedDone.error?.code).toBe("HUMAN_REJECTED");
  }, 120_000);

  it("issues single-use noVNC ticket, completes RFB WS proxy handshake, and rejects replay", async () => {
    const vncRes = await apiRequest<{ ticket: string; wsPath: string; expiresAt: string }>(
      `/api/v1/chromes/${chromeId}/vnc-session`,
      { method: "POST" },
    );
    expect([200, 201]).toContain(vncRes.status);
    expect(vncRes.data.wsPath).toContain(vncRes.data.ticket);

    const firstUpgrade = await performWebSocketUpgrade(API_BASE, vncRes.data.wsPath);
    expect(firstUpgrade.statusLine).toContain("101");
    expect(firstUpgrade.initialBytes.toString("ascii")).toContain("RFB 003.");

    // Replaying the same single-use ticket must be rejected with 401
    const replayUpgrade = await performWebSocketUpgrade(API_BASE, vncRes.data.wsPath);
    expect(replayUpgrade.statusLine).toContain("401");
  }, 30_000);

  it("verifies Web UI BFF login httpOnly session cookie and backend proxy", async () => {
    const loginPage = await fetch(`${WEB_BASE}/login`);
    expect(loginPage.status).toBe(200);

    const unauthProxy = await fetch(`${WEB_BASE}/api/backend/chromes`);
    expect(unauthProxy.status).toBe(401);

    const authResp = await fetch(`${WEB_BASE}/api/auth`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: API_TOKEN }),
    });
    expect(authResp.status).toBe(200);

    const setCookie = authResp.headers.get("set-cookie") ?? "";
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie).not.toContain(API_TOKEN);

    const cookiePair = setCookie.split(";")[0] ?? "";
    const authedProxy = await fetch(`${WEB_BASE}/api/backend/chromes`, {
      headers: { Cookie: cookiePair },
    });
    expect(authedProxy.status).toBe(200);
    const list = (await authedProxy.json()) as Array<{ id: string }>;
    expect(list.some((c) => c.id === chromeId)).toBe(true);

    // Verify GUI pages render (Chrome GUI operator console, AI Keys / Models, Profiles, Templates)
    for (const pagePath of ["/models", "/ai-keys", "/profiles", "/templates", `/chromes/${chromeId}`]) {
      const pageResp = await fetch(`${WEB_BASE}${pagePath}`);
      expect(pageResp.status, `Page ${pagePath} should return 200`).toBe(200);
    }

    // Verify Prompt Quick Templates CRUD + render
    const tplList = await apiRequest<Array<{ id: string; builtin: boolean }>>("/api/v1/templates");
    expect(tplList.status).toBe(200);
    expect(tplList.data.some((t) => t.id === "tpl_extract_page" && t.builtin)).toBe(true);

    const createdTpl = await apiRequest<{ id: string; variables: string[] }>("/api/v1/templates", {
      method: "POST",
      body: JSON.stringify({
        name: `E2E Template ${suffix}`,
        category: "e2e",
        mode: "natural",
        instruction: "Open {{url}} and summarize {{section}}",
        defaultVariables: { section: "Orders" },
      }),
    });
    expect(createdTpl.status).toBe(201);
    expect(createdTpl.data.variables).toEqual(["url", "section"]);

    const renderedTpl = await apiRequest<{ instruction: string; unresolvedVariables: string[] }>(
      `/api/v1/templates/${createdTpl.data.id}/render`,
      {
        method: "POST",
        body: JSON.stringify({ variables: { url: targetUrl } }),
      },
    );
    expect([200, 201]).toContain(renderedTpl.status);
    expect(renderedTpl.data.instruction).toBe(`Open ${targetUrl} and summarize Orders`);
    expect(renderedTpl.data.unresolvedVariables).toEqual([]);

    await apiRequest(`/api/v1/templates/${createdTpl.data.id}`, { method: "DELETE" });

    // Verify Chrome Downloads endpoint, container download policy & Metrics endpoint
    const dlList = await apiRequest<unknown[]>(`/api/v1/chromes/${chromeId}/downloads`);
    expect(dlList.status).toBe(200);
    expect(Array.isArray(dlList.data)).toBe(true);

    const { stdout: dlPolicyOut } = await execFileAsync("docker", [
      "exec",
      chromeContainerName,
      "sh",
      "-c",
      "cat /etc/chromium/policies/managed/ai-browser.json && readlink /home/chrome/Downloads",
    ]);
    expect(dlPolicyOut).toContain('"/data/downloads"');
    expect(dlPolicyOut).toContain("/data/downloads");

    const metricsRes = await fetch(`${API_BASE}/api/v1/metrics`, {
      headers: { Authorization: `Bearer ${API_TOKEN}` },
    });
    expect(metricsRes.status).toBe(200);
    const metricsBody = await metricsRes.text();
    expect(metricsBody).toContain("ai_browser_up 1");
    expect(metricsBody).toContain("ai_browser_task_queue_jobs");

    // Verify /api/v1/ai-keys + Profile defaultModelId binding + task auto-resolution without task.model
    const keyDetail = await apiRequest<{ id: string; provider: string }>(`/api/v1/ai-keys/${modelId}`);
    expect(keyDetail.status).toBe(200);
    expect(keyDetail.data.id).toBe(modelId);

    const chrDetail = await apiRequest<{ profileId: string }>(`/api/v1/chromes/${chromeId}`);
    expect(chrDetail.status).toBe(200);
    const profId = chrDetail.data.profileId;

    const bindRes = await apiRequest<{ defaultModelId: string | null }>(`/api/v1/profiles/${profId}`, {
      method: "PUT",
      body: JSON.stringify({ defaultModelId: modelId }),
    });
    expect(bindRes.status).toBe(200);
    expect(bindRes.data.defaultModelId).toBe(modelId);

    const profileBoundTask = await apiRequest<{ taskId: string }>("/api/v1/tasks", {
      method: "POST",
      body: JSON.stringify({
        chromeId,
        mode: "natural",
        engine: "browser-use",
        verificationMode: "rule",
        instruction: `Open ${targetUrl} and summarize the page`,
        maxSteps: 5,
      }),
    });
    expect(profileBoundTask.status).toBe(202);
    const boundResult = await pollTaskUntil<{ ready: boolean; status: string; model: string | null }>(
      profileBoundTask.data.taskId,
      (r) => Boolean(r.ready),
      90_000,
    );
    expect(boundResult.status).toBe("success");
    expect(boundResult.model).toBe("mock-model");
  }, 120_000);
});
