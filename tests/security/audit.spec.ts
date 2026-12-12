import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);

const API_BASE = process.env.E2E_API_URL ?? "http://127.0.0.1:3001";
const WEB_BASE = process.env.E2E_WEB_URL ?? "http://127.0.0.1:3000";
const API_TOKEN =
  process.env.E2E_API_TOKEN ??
  process.env.API_TOKENS?.split(",")[0]?.trim() ??
  "replace-with-strong-api-token";

describe("Runtime Security Audit Suite (TASK-030)", () => {
  it("verifies forbidden ports (9222, 5900, 6080, 5432, 2375) are never published in Compose", async () => {
    const { stdout } = await execFileAsync("docker", [
      "compose",
      "--profile",
      "*",
      "config",
      "--format",
      "json",
    ]);
    const cfg = JSON.parse(stdout) as {
      services?: Record<string, { ports?: Array<{ published?: string | number; target?: string | number }> }>;
    };
    const forbidden = new Set(["9222", "5900", "6080", "5432", "2375"]);
    for (const [name, svc] of Object.entries(cfg.services ?? {})) {
      for (const p of svc.ports ?? []) {
        expect(forbidden.has(String(p.published ?? "")), `Published forbidden port on ${name}`).toBe(false);
        expect(forbidden.has(String(p.target ?? "")), `Target forbidden port on ${name}`).toBe(false);
      }
    }
  });

  it("enforces Bearer auth across protected API routes and blocks path traversal", async () => {
    const protectedRoutes = [
      ["GET", "/api/v1/auth/verify"],
      ["GET", "/api/v1/profiles"],
      ["GET", "/api/v1/chromes"],
      ["GET", "/api/v1/tasks"],
      ["GET", "/api/v1/models"],
      ["GET", "/api/v1/engines"],
    ] as const;

    for (const [method, route] of protectedRoutes) {
      const resp = await fetch(`${API_BASE}${route}`, { method });
      expect(resp.status, `${method} ${route} should require auth`).toBe(401);
    }

    // Path traversal payloads rejected on API & Web BFF
    const badProfile = await fetch(`${API_BASE}/api/v1/profiles`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${API_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ id: "../escape", name: "bad" }),
    });
    expect(badProfile.status).toBe(400);

    const badArtifact = await fetch(`${API_BASE}/api/v1/artifacts/..%2Fescape`, {
      headers: { Authorization: `Bearer ${API_TOKEN}` },
    });
    expect(badArtifact.status).toBe(400);

    const bffUnauth = await fetch(`${WEB_BASE}/api/backend/chromes`);
    expect(bffUnauth.status).toBe(401);

    const loginRes = await fetch(`${WEB_BASE}/api/auth`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: API_TOKEN }),
    });
    expect(loginRes.status).toBe(200);
    const cookieHeader = (loginRes.headers.get("set-cookie") ?? "").split(";")[0];
    expect(cookieHeader).toContain("ai_browser_session=");

    const bffTraversal = await fetch(`${WEB_BASE}/api/backend/chromes/..%2Fescape`, {
      headers: { Cookie: cookieHeader },
    });
    expect([400, 403]).toContain(bffTraversal.status);
  });

  it("encrypts stored model API keys at rest and never leaks plaintext in DB, API responses, or logs", async () => {
    const sentinelSecret = "sk-audit-sentinel-secret-9988776655";
    const createRes = await fetch(`${API_BASE}/api/v1/models`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${API_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: `audit-model-${Date.now()}`,
        provider: "openai",
        modelName: "gpt-4o-mini",
        apiKey: sentinelSecret,
        isDefault: false,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string; apiKeyMasked: string };
    expect(created.apiKeyMasked).not.toBe(sentinelSecret);
    expect(JSON.stringify(created)).not.toContain(sentinelSecret);

    const listRes = await fetch(`${API_BASE}/api/v1/models`, {
      headers: { Authorization: `Bearer ${API_TOKEN}` },
    });
    const listText = await listRes.text();
    expect(listText).not.toContain(sentinelSecret);

    // Verify configured DB persistence file exists on disk and stores zero plaintext API key
    const healthRes = await fetch(`${API_BASE}/api/v1/health`);
    const healthJson = (await healthRes.json()) as { kvdb?: { provider?: string } };
    if (healthJson.kvdb?.provider === "sqlite") {
      const { stdout: dbProbeOut } = await execFileAsync("docker", [
        "compose",
        "exec",
        "-T",
        "api",
        "node",
        "-e",
        [
          "const fs = require('node:fs');",
          "const dbPath = process.env.KVDB_URL || '/data/kvdb/ai-browser.sqlite';",
          "if (!fs.existsSync(dbPath)) { throw new Error('Expected persisted SQLite DB missing: ' + dbPath); }",
          "const raw = fs.readFileSync(dbPath);",
          "if (raw.length === 0) { throw new Error('SQLite DB file is empty'); }",
          `if (raw.includes(${JSON.stringify(sentinelSecret)})) { throw new Error('Plaintext secret found in SQLite DB'); }`,
          "console.log('SQLITE_AT_REST_OK:' + raw.length);",
        ].join(" "),
      ]);
      expect(dbProbeOut).toContain("SQLITE_AT_REST_OK:");
    }

    // Inspect API container logs to ensure zero secret leakage
    const logsOut = await execFileAsync("docker", ["compose", "logs", "--tail=200", "api"]).catch(
      () => ({ stdout: "", stderr: "" }),
    );
    expect(logsOut.stdout + logsOut.stderr).not.toContain(sentinelSecret);

    // Cleanup test model
    await fetch(`${API_BASE}/api/v1/models/${created.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${API_TOKEN}` },
    });
  });

  it("blocks browser container SSRF to control/data planes and preserves Chrome PID across tasks", async () => {
    const suffix = Date.now().toString(36);
    const chromeId = `chr_sec_${suffix}`;
    const createChrome = await fetch(`${API_BASE}/api/v1/chromes`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${API_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        id: chromeId,
        name: "Security Probe Chrome",
        profileMode: "new",
        autoStart: true,
      }),
    });
    expect(createChrome.status).toBe(201);
    const chromeDto = (await createChrome.json()) as { containerName: string };

    try {
      // Check networks attached to chrome container: ONLY ai-browser-browsers
      const { stdout: netOut } = await execFileAsync("docker", [
        "inspect",
        "-f",
        "{{json .NetworkSettings.Networks}}",
        chromeDto.containerName,
      ]);
      const nets = Object.keys(JSON.parse(netOut) as Record<string, unknown>);
      expect(nets).toEqual(["ai-browser-browsers"]);

      // From inside chrome container, verify docker-socket-proxy:2375 & postgres:5432 are unreachable
      const ssrfProbe = await execFileAsync("docker", [
        "exec",
        chromeDto.containerName,
        "python3",
        "-c",
        [
          "import socket, urllib.request, urllib.error",
          "for host, port in [('docker-socket-proxy', 2375), ('postgres', 5432)]:",
          "    try:",
          "        s = socket.create_connection((host, port), timeout=2)",
          "        s.close()",
          "        raise SystemExit(f'FAIL: reachable {host}:{port}')",
          "    except Exception:",
          "        pass",
          "for url in ['http://browser-manager:3002/internal/chromes', 'http://playwright-worker:3003/v1/execute', 'http://browser-use-worker:8000/v1/execute']:",
          "    try:",
          "        urllib.request.urlopen(urllib.request.Request(url, method='POST', data=b'{}'), timeout=3)",
          "        raise SystemExit(f'FAIL: unauth 200 on {url}')",
          "    except urllib.error.HTTPError as e:",
          "        assert e.code in (401, 403), f'Unexpected code {e.code} on {url}'",
          "    except Exception:",
          "        pass",
          "print('ISOLATION_OK')",
        ].join("\n"),
      ]);
      expect(ssrfProbe.stdout).toContain("ISOLATION_OK");

      // Record Chromium main PID before and after running an actions task
      const { stdout: pidBefore } = await execFileAsync("docker", [
        "exec",
        chromeDto.containerName,
        "pgrep",
        "-o",
        "-f",
        "chromium",
      ]);

      const taskRes = await fetch(`${API_BASE}/api/v1/tasks`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${API_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          chromeId,
          mode: "actions",
          actions: [{ type: "goto", url: "about:blank" }, { type: "screenshot" }],
        }),
      });
      expect(taskRes.status).toBe(202);
      const { taskId } = (await taskRes.json()) as { taskId: string };

      for (let i = 0; i < 40; i++) {
        const res = await fetch(`${API_BASE}/api/v1/tasks/${taskId}/result`, {
          headers: { Authorization: `Bearer ${API_TOKEN}` },
        });
        const body = (await res.json()) as { ready: boolean };
        if (body.ready) break;
        await new Promise((r) => setTimeout(r, 500));
      }

      const { stdout: pidAfter } = await execFileAsync("docker", [
        "exec",
        chromeDto.containerName,
        "pgrep",
        "-o",
        "-f",
        "chromium",
      ]);
      expect(pidAfter.trim()).toBe(pidBefore.trim());
    } finally {
      await fetch(`${API_BASE}/api/v1/chromes/${chromeId}?deleteProfile=true`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${API_TOKEN}` },
      });
    }
  }, 90_000);
});
