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

  it("auto-closes newly created tabs on completion (Option A), respects closeTabOnComplete, and preserves needs_human", async () => {
    const newPageClose = vi.fn().mockResolvedValue(undefined);
    const existingPageClose = vi.fn().mockResolvedValue(undefined);
    const existingPageGoto = vi.fn().mockResolvedValue({ status: () => 200 });

    const makePage = (targetId: string, closeSpy: ReturnType<typeof vi.fn>, gotoSpy: ReturnType<typeof vi.fn>, pagesRef: unknown[]) => ({
      url: () => "https://example.com",
      title: vi.fn().mockResolvedValue("Example"),
      goto: gotoSpy,
      evaluate: vi.fn().mockResolvedValue("ok"),
      screenshot: vi.fn().mockResolvedValue(Buffer.from("png")),
      bringToFront: vi.fn().mockResolvedValue(undefined),
      close: closeSpy,
      context: () => ({
        pages: () => pagesRef,
        newCDPSession: vi.fn().mockResolvedValue({
          send: vi.fn().mockResolvedValue({ targetInfo: { targetId } }),
          detach: vi.fn().mockResolvedValue(undefined),
        }),
      }),
    });

    const pages: unknown[] = [];
    const existingPage = makePage("T_EXIST", existingPageClose, existingPageGoto, pages);
    const createdPage = makePage("T_NEW", newPageClose, vi.fn().mockResolvedValue({ status: () => 200 }), pages);
    pages.push(existingPage);

    const fakeBrowser = {
      contexts: () => [
        {
          pages: () => pages,
          newPage: vi.fn().mockImplementation(async () => {
            pages.push(createdPage);
            return createdPage;
          }),
        },
      ],
      close: vi.fn().mockResolvedValue(undefined),
    } as unknown as Browser;

    const runner = new CdpTaskRunner({
      connectOverCDP: vi.fn().mockResolvedValue(fakeBrowser),
    });

    // 1. tabStrategy='new' closes createdPage automatically after completion
    const newRes = await runner.run({
      taskId: "tsk_pw_new_close",
      mode: "actions",
      cdpWsUrl: "ws://chrome-1:9222/devtools/browser/abc",
      tabStrategy: "new",
      actions: [{ type: "goto", url: "https://example.com" }],
      limits: { timeoutMs: 30000, maxSteps: 10 },
    });
    expect(newRes.executionStatus).toBe("completed");
    expect(newPageClose).toHaveBeenCalledTimes(1);
    expect(existingPageClose).not.toHaveBeenCalled();

    // 2. closeTabOnComplete=false keeps newly created tab open
    pages.splice(0, pages.length, existingPage);
    const keepRes = await runner.run({
      taskId: "tsk_pw_new_keep",
      mode: "actions",
      cdpWsUrl: "ws://chrome-1:9222/devtools/browser/abc",
      tabStrategy: "new",
      closeTabOnComplete: false,
      actions: [{ type: "goto", url: "https://example.com" }],
      limits: { timeoutMs: 30000, maxSteps: 10 },
    });
    expect(keepRes.executionStatus).toBe("completed");
    expect(newPageClose).toHaveBeenCalledTimes(1);

    // 3. needs_human preserves newly created tab for human takeover
    pages.splice(0, pages.length, existingPage);
    const humanRes = await runner.run({
      taskId: "tsk_pw_new_human",
      mode: "actions",
      cdpWsUrl: "ws://chrome-1:9222/devtools/browser/abc",
      tabStrategy: "new",
      actions: [
        { type: "goto", url: "https://example.com" },
        { type: "click", selector: "#pay", sensitive: true },
      ],
      limits: { timeoutMs: 30000, maxSteps: 10 },
    });
    expect(humanRes.executionStatus).toBe("needs_human");
    expect(newPageClose).toHaveBeenCalledTimes(1);

    // 4. closeTabOnComplete=true with single active tab navigates to about:blank instead of closing last tab
    pages.splice(0, pages.length, existingPage);
    const resetRes = await runner.run({
      taskId: "tsk_pw_single_reset",
      mode: "actions",
      cdpWsUrl: "ws://chrome-1:9222/devtools/browser/abc",
      tabStrategy: "active",
      closeTabOnComplete: true,
      actions: [{ type: "goto", url: "https://example.com" }],
      limits: { timeoutMs: 30000, maxSteps: 10 },
    });
    expect(resetRes.executionStatus).toBe("completed");
    expect(existingPageClose).not.toHaveBeenCalled();
    expect(existingPageGoto).toHaveBeenCalledWith("about:blank", {
      waitUntil: "domcontentloaded",
      timeout: 5000,
    });
  });
});
