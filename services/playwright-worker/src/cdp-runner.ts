import { chromium, type Browser, type Page } from "playwright-core";
import type {
  EngineExecuteRequest,
  EngineExecuteResponse,
  EngineProgressResponse,
  TabStrategy,
} from "@ai-browser/contracts";
import { executeActionSequence, type PlaywrightPageLike } from "./action-executor";

export interface CdpConnectionOps {
  connectOverCDP(cdpWsUrl: string): Promise<Browser>;
}

/**
 * Resolves a Chrome CDP targetId for a Playwright Page via CDP Target.getTargetInfo.
 */
async function getPageTargetId(page: Page): Promise<string | null> {
  try {
    const context = page.context();
    const session = await context.newCDPSession(page);
    try {
      const info = (await session.send("Target.getTargetInfo")) as {
        targetInfo?: { targetId?: string };
      };
      return info.targetInfo?.targetId ?? null;
    } finally {
      await session.detach().catch(() => {});
    }
  } catch {
    return null;
  }
}

async function resolveTargetPage(
  browser: Browser,
  strategy: TabStrategy,
  targetId?: string | null,
): Promise<{ page: Page; targetId: string | null; createdTempPage: boolean }> {
  const contexts = browser.contexts();
  const defaultContext = contexts[0];
  if (!defaultContext) {
    throw new Error("No browser context found on connected Chrome");
  }

  if (strategy === "new") {
    const page = await defaultContext.newPage();
    await page.bringToFront().catch(() => {});
    const resolvedId = await getPageTargetId(page);
    return { page, targetId: resolvedId, createdTempPage: true };
  }

  const pages = defaultContext.pages();
  if (targetId) {
    for (const p of pages) {
      const pid = await getPageTargetId(p);
      if (pid === targetId) {
        await p.bringToFront().catch(() => {});
        return { page: p, targetId: pid, createdTempPage: false };
      }
    }
    throw new Error(`TAB_NOT_FOUND:${targetId}`);
  }

  const lastActive = pages[pages.length - 1];
  if (lastActive) {
    await lastActive.bringToFront().catch(() => {});
    return { page: lastActive, targetId: await getPageTargetId(lastActive), createdTempPage: false };
  }

  const created = await defaultContext.newPage();
  await created.bringToFront().catch(() => {});
  return { page: created, targetId: await getPageTargetId(created), createdTempPage: true };
}

async function cleanupTaskPage(page: Page, forceResetLastTab: boolean): Promise<void> {
  const context = typeof page.context === "function" ? page.context() : null;
  const pages = context && typeof context.pages === "function" ? context.pages() : [];
  if (pages.length > 1) {
    if (typeof page.close === "function") {
      await page.close();
    }
    return;
  }
  if (forceResetLastTab && typeof page.goto === "function") {
    await page.goto("about:blank", { waitUntil: "domcontentloaded", timeout: 5_000 });
  }
}

/**
 * Disconnects the task-level Playwright CDP WebSocket transport returned by `connectOverCDP`.
 * In playwright-core (`_connectOverCDPImpl`), `browser.close()` invokes `chromeTransport.closeAndWait()`
 * without sending CDP `Browser.close` to the remote Chrome process and without closing Playwright's
 * shared internal RPC `_connection` singleton.
 */
export async function detachCdpClient(browser: Browser): Promise<void> {
  if (typeof browser.close === "function") {
    await browser.close();
  }
}

export class CdpTaskRunner {
  private readonly activeTasks = new Map<string, AbortController>();
  private readonly taskProgress = new Map<string, EngineProgressResponse>();

  constructor(private readonly connector: CdpConnectionOps = chromium) {}

  get activeCount(): number {
    return this.activeTasks.size;
  }

  getProgress(taskId: string): EngineProgressResponse | null {
    return this.taskProgress.get(taskId) ?? null;
  }

  cancel(taskId: string): boolean {
    const controller = this.activeTasks.get(taskId);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  async run(request: EngineExecuteRequest): Promise<EngineExecuteResponse> {
    if (request.mode !== "actions" || !request.actions || request.actions.length === 0) {
      return {
        taskId: request.taskId,
        executionStatus: "failed",
        errorCode: "VALIDATION_ERROR",
        errorMessage: "playwright-worker requires mode='actions' with non-empty actions array",
        artifacts: [],
        executionLog: [],
      };
    }

    const controller = new AbortController();
    const timeoutTimer = setTimeout(() => controller.abort(), request.limits.timeoutMs);
    this.activeTasks.set(request.taskId, controller);
    this.taskProgress.set(request.taskId, {
      taskId: request.taskId,
      running: true,
      step: 0,
      maxSteps: Math.min(request.actions.length, request.limits.maxSteps),
      action: "connect",
      detail: "Connecting to Chrome CDP",
      logs: [],
      updatedAt: new Date().toISOString(),
    });

    let browser: Browser | null = null;
    let targetPage: Page | null = null;
    let createdTempPage = false;
    let executionStatus: EngineExecuteResponse["executionStatus"] = "failed";
    try {
      browser = await this.connector.connectOverCDP(request.cdpWsUrl);
      const resolved = await resolveTargetPage(
        browser,
        request.tabStrategy,
        request.targetId,
      );
      targetPage = resolved.page;
      createdTempPage = resolved.createdTempPage;
      const targetId = resolved.targetId;

      const effectiveActions =
        request.resumeContext?.approved === true
          ? request.actions.map((action, idx) =>
              idx === 0 && (action.type === "click" || action.type === "fill") && action.sensitive
                ? { ...action, sensitive: false }
                : action,
            )
          : request.actions;

      const response = await executeActionSequence({
        taskId: request.taskId,
        page: targetPage as unknown as PlaywrightPageLike,
        targetId,
        actions: effectiveActions,
        sensitiveActions:
          request.resumeContext?.approved === true ? [] : request.sensitiveActions,
        maxSteps: request.limits.maxSteps,
        signal: controller.signal,
        onProgress: (info) => {
          this.taskProgress.set(request.taskId, {
            taskId: request.taskId,
            running: true,
            step: info.step,
            maxSteps: info.maxSteps,
            action: info.action,
            detail: info.detail ?? null,
            logs: info.logs,
            updatedAt: new Date().toISOString(),
          });
        },
      });
      executionStatus = response.executionStatus;
      return response;
    } catch (err) {
      if (controller.signal.aborted) {
        executionStatus = "cancelled";
        return {
          taskId: request.taskId,
          executionStatus: "cancelled",
          errorCode: "TASK_CANCELLED",
          errorMessage: "Task execution cancelled",
          artifacts: [],
          executionLog: [],
        };
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith("TAB_NOT_FOUND:")) {
        return {
          taskId: request.taskId,
          executionStatus: "failed",
          errorCode: "ELEMENT_NOT_FOUND",
          errorMessage: `Requested tab '${msg.slice("TAB_NOT_FOUND:".length)}' not found`,
          artifacts: [],
          executionLog: [],
        };
      }
      return {
        taskId: request.taskId,
        executionStatus: "failed",
        errorCode: "CHROME_UNAVAILABLE",
        errorMessage: msg,
        artifacts: [],
        executionLog: [],
      };
    } finally {
      clearTimeout(timeoutTimer);
      this.activeTasks.delete(request.taskId);
      this.taskProgress.delete(request.taskId);
      const shouldCloseTab =
        targetPage !== null &&
        executionStatus !== "needs_human" &&
        (request.closeTabOnComplete === true ||
          (request.closeTabOnComplete !== false && createdTempPage));
      if (shouldCloseTab && targetPage) {
        await cleanupTaskPage(targetPage, request.closeTabOnComplete === true).catch(() => {});
      }
      if (browser) {
        await detachCdpClient(browser).catch(() => {});
      }
    }
  }
}
