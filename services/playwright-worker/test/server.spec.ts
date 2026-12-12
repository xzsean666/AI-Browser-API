import type { Browser } from "playwright-core";
import { describe, expect, it, vi } from "vitest";
import { CdpTaskRunner } from "../src/cdp-runner";
import { buildPlaywrightWorkerServer } from "../src/server";

describe("Playwright Worker Server & CDP Detach Safety", () => {
  it("detaches task CDP transport cleanly without tearing down shared Playwright RPC connection", async () => {
    const closeSpy = vi.fn().mockResolvedValue(undefined);
    const connCloseSpy = vi.fn();

    const fakePage = {
      url: () => "https://example.com",
      title: vi.fn().mockResolvedValue("Example"),
      goto: vi.fn().mockResolvedValue({ status: () => 200 }),
      evaluate: vi.fn().mockResolvedValue("Example text"),
      screenshot: vi.fn().mockResolvedValue(Buffer.from("png")),
      bringToFront: vi.fn().mockResolvedValue(undefined),
      context: () => ({
        newCDPSession: vi.fn().mockResolvedValue({
          send: vi.fn().mockResolvedValue({ targetInfo: { targetId: "T1" } }),
          detach: vi.fn().mockResolvedValue(undefined),
        }),
      }),
    };

    const fakeBrowser = {
      contexts: () => [{ pages: () => [fakePage], newPage: vi.fn() }],
      close: closeSpy,
      removeAllListeners: vi.fn(),
      _connection: { close: connCloseSpy },
    } as unknown as Browser;

    const runner = new CdpTaskRunner({
      connectOverCDP: vi.fn().mockResolvedValue(fakeBrowser),
    });

    const app = buildPlaywrightWorkerServer({
      internalToken: "pw-secret",
      runner,
    });

    const health = await app.inject({ method: "GET", url: "/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json().modes).toEqual(["actions"]);

    const unauth = await app.inject({
      method: "POST",
      url: "/v1/execute",
      payload: {},
    });
    expect(unauth.statusCode).toBe(401);

    const exec = await app.inject({
      method: "POST",
      url: "/v1/execute",
      headers: { "x-internal-token": "pw-secret" },
      payload: {
        taskId: "tsk_pw_1",
        mode: "actions",
        cdpWsUrl: "ws://chrome-1:9222/devtools/browser/abc",
        tabStrategy: "active",
        actions: [{ type: "goto", url: "https://example.com" }],
        limits: { timeoutMs: 30000, maxSteps: 10 },
      },
    });

    expect(exec.statusCode).toBe(200);
    expect(exec.json().executionStatus).toBe("completed");
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(connCloseSpy).not.toHaveBeenCalled();

    const approvedExec = await app.inject({
      method: "POST",
      url: "/v1/execute",
      headers: { "x-internal-token": "pw-secret" },
      payload: {
        taskId: "tsk_pw_approved",
        mode: "actions",
        cdpWsUrl: "ws://chrome-1:9222/devtools/browser/abc",
        tabStrategy: "active",
        actions: [{ type: "goto", url: "https://example.com" }],
        sensitiveActions: ["goto"],
        resumeContext: { approved: true, humanNote: "Approved" },
        limits: { timeoutMs: 30000, maxSteps: 10 },
      },
    });
    expect(approvedExec.statusCode).toBe(200);
    expect(approvedExec.json().executionStatus).toBe("completed");
  });

  it("reports TASK_CANCELLED if cancelled while connecting over CDP", async () => {
    let resolveConnect!: (b: Browser) => void;
    const runner = new CdpTaskRunner({
      connectOverCDP: vi.fn(
        () =>
          new Promise<Browser>((resolve) => {
            resolveConnect = resolve;
          }),
      ),
    });

    const runPromise = runner.run({
      taskId: "tsk_pw_abort_connect",
      mode: "actions",
      cdpWsUrl: "ws://chrome-1:9222/devtools/browser/abc",
      tabStrategy: "active",
      actions: [{ type: "goto", url: "https://example.com" }],
      limits: { timeoutMs: 30000, maxSteps: 10 },
    });

    expect(runner.cancel("tsk_pw_abort_connect")).toBe(true);
    resolveConnect({
      contexts: () => [],
      close: vi.fn().mockResolvedValue(undefined),
    } as unknown as Browser);

    const result = await runPromise;
    expect(result.executionStatus).toBe("cancelled");
    expect(result.errorCode).toBe("TASK_CANCELLED");

    const app = buildPlaywrightWorkerServer({
      internalToken: "pw-secret",
      runner,
    });
    const progRes = await app.inject({
      method: "GET",
      url: "/v1/tasks/tsk_pw_abort_connect/progress",
      headers: { "x-internal-token": "pw-secret" },
    });
    expect(progRes.statusCode).toBe(200);
    expect(progRes.json().running).toBe(false);
  });
});
