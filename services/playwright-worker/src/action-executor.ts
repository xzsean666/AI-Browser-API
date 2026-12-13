import type {
  ActionDSL,
  EngineExecuteResponse,
  ErrorCode,
  ExecutionLogEntry,
  InlineArtifact,
} from "@ai-browser/contracts";

export interface PlaywrightPageLike {
  url(): string;
  title(): Promise<string>;
  goto(url: string, options?: { waitUntil?: "load" | "domcontentloaded" | "networkidle"; timeout?: number }): Promise<{ status(): number } | null>;
  click(selector: string, options?: { button?: "left" | "right" | "middle"; clickCount?: number; timeout?: number }): Promise<void>;
  fill(selector: string, value: string, options?: { timeout?: number }): Promise<void>;
  selectOption(selector: string, values: string | string[], options?: { timeout?: number }): Promise<string[]>;
  press(selector: string, key: string, options?: { timeout?: number }): Promise<void>;
  keyboard: { press(key: string): Promise<void> };
  waitForSelector(selector: string, options?: { state?: "attached" | "detached" | "visible" | "hidden"; timeout?: number }): Promise<unknown>;
  waitForTimeout(timeout: number): Promise<void>;
  evaluate<R, Arg = unknown>(fn: (arg: Arg) => R, arg?: Arg): Promise<R>;
  textContent(selector: string, options?: { timeout?: number }): Promise<string | null>;
  getAttribute(selector: string, name: string, options?: { timeout?: number }): Promise<string | null>;
  locator(selector: string): {
    allTextContents(): Promise<string[]>;
    screenshot(options?: { type?: "png" }): Promise<Buffer>;
    scrollIntoViewIfNeeded(): Promise<void>;
  };
  content(): Promise<string>;
  screenshot(options?: { fullPage?: boolean; type?: "png"; timeout?: number }): Promise<Buffer>;
}

export interface ExecuteActionsParams {
  taskId: string;
  page: PlaywrightPageLike;
  targetId: string | null;
  actions: ActionDSL[];
  sensitiveActions?: string[];
  maxSteps: number;
  signal?: AbortSignal;
  onProgress?: (info: {
    step: number;
    maxSteps: number;
    action: string;
    detail?: string;
    logs: ExecutionLogEntry[];
  }) => void;
}

function isActionSensitive(action: ActionDSL, sensitivePolicy: string[]): boolean {
  if ((action.type === "click" || action.type === "fill") && action.sensitive === true) {
    return true;
  }
  if (sensitivePolicy.length === 0) return false;

  const candidateText =
    action.type === "click" || action.type === "fill"
      ? `${action.type} ${action.selector} ${action.description ?? ""}`.toLowerCase()
      : action.type.toLowerCase();

  return sensitivePolicy.some((rule) => candidateText.includes(rule.toLowerCase()));
}

class TaskAbortedError extends Error {
  constructor(message = "Task execution cancelled") {
    super(message);
    this.name = "TaskAbortedError";
  }
}

async function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    throw new TaskAbortedError();
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new TaskAbortedError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener("abort", onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

function classifyPlaywrightError(err: unknown): { code: ErrorCode; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (lower.includes("timeout")) {
    if (lower.includes("waiting for selector") || lower.includes("locator")) {
      return { code: "ELEMENT_NOT_FOUND", message: msg };
    }
    return { code: "TASK_TIMEOUT", message: msg };
  }
  if (lower.includes("net::err_") || lower.includes("econnrefused") || lower.includes("enotfound")) {
    return { code: "NETWORK_ERROR", message: msg };
  }
  if (lower.includes("waiting for selector") || lower.includes("no node found")) {
    return { code: "ELEMENT_NOT_FOUND", message: msg };
  }
  return { code: "ACTION_FAILED", message: msg };
}

export async function executeActionSequence(
  params: ExecuteActionsParams,
): Promise<EngineExecuteResponse> {
  const { taskId, page, targetId, actions, sensitiveActions = [], maxSteps, signal, onProgress } = params;
  const executionLog: ExecutionLogEntry[] = [];
  const artifacts: InlineArtifact[] = [];
  const extractedData: Record<string, unknown> = {};
  let lastHttpStatus: number | null = null;
  let lastTextSnippet: string | null = null;

  const limit = Math.min(actions.length, maxSteps);

  for (let i = 0; i < limit; i++) {
    const action = actions[i]!;
    const step = i + 1;
    const started = Date.now();
    onProgress?.({
      step,
      maxSteps: limit,
      action: action.type,
      detail: `Executing step ${step}/${limit}: ${action.type}`,
      logs: [...executionLog],
    });

    if (signal?.aborted) {
      executionLog.push({
        step,
        timestamp: new Date().toISOString(),
        action: action.type,
        status: "skipped",
        detail: "Task cancelled before step",
      });
      return {
        taskId,
        executionStatus: "cancelled",
        errorCode: "TASK_CANCELLED",
        errorMessage: "Task execution cancelled",
        targetId,
        finalUrl: page.url(),
        pageTitle: await page.title().catch(() => null),
        httpStatus: lastHttpStatus,
        pageTextSnippet: lastTextSnippet,
        data: Object.keys(extractedData).length > 0 ? extractedData : null,
        artifacts,
        executionLog,
      };
    }

    if (isActionSensitive(action, sensitiveActions)) {
      executionLog.push({
        step,
        timestamp: new Date().toISOString(),
        action: action.type,
        status: "paused",
        detail: `Sensitive action paused before execution: ${action.type}`,
      });
      // Capture pre-action screenshot for human review
      try {
        const buf = await page.screenshot({ fullPage: false, type: "png", timeout: 5_000 });
        artifacts.push({
          type: "screenshot",
          mimeType: "image/png",
          filename: `step-${step}-sensitive.png`,
          contentBase64: buf.toString("base64"),
        });
      } catch {
        // Ignore screenshot capture failure during pause
      }
      return {
        taskId,
        executionStatus: "needs_human",
        humanReason: "sensitive_action",
        targetId,
        finalUrl: page.url(),
        pageTitle: await page.title().catch(() => null),
        httpStatus: lastHttpStatus,
        pageTextSnippet: lastTextSnippet,
        summary: `Paused before sensitive ${action.type} action for human confirmation`,
        data: Object.keys(extractedData).length > 0 ? extractedData : null,
        artifacts,
        executionLog,
      };
    }

    try {
      await raceWithAbort(
        (async () => {
          switch (action.type) {
            case "goto": {
              const resp = await page.goto(action.url, {
                waitUntil: action.waitUntil ?? "load",
                timeout: action.timeoutMs ?? 30_000,
              });
              lastHttpStatus = resp ? resp.status() : null;
              break;
            }
            case "click": {
              await page.click(action.selector, {
                button: action.button,
                clickCount: action.clickCount,
                timeout: action.timeoutMs ?? 15_000,
              });
              break;
            }
            case "fill": {
              if (action.clear) {
                await page.fill(action.selector, "", { timeout: action.timeoutMs ?? 15_000 });
              }
              await page.fill(action.selector, action.value, {
                timeout: action.timeoutMs ?? 15_000,
              });
              break;
            }
            case "select": {
              await page.selectOption(action.selector, action.values, {
                timeout: action.timeoutMs ?? 15_000,
              });
              break;
            }
            case "press": {
              if (action.selector) {
                await page.press(action.selector, action.key, {
                  timeout: action.timeoutMs ?? 15_000,
                });
              } else {
                await page.keyboard.press(action.key);
              }
              break;
            }
            case "waitFor": {
              if (action.selector) {
                await page.waitForSelector(action.selector, {
                  state: action.state ?? "visible",
                  timeout: action.timeoutMs ?? 15_000,
                });
              }
              if (action.durationMs !== undefined) {
                await page.waitForTimeout(action.durationMs);
              }
              break;
            }
            case "scroll": {
              if (action.selector) {
                await page.locator(action.selector).scrollIntoViewIfNeeded();
              } else {
                const amount = action.amount ?? 500;
                const dx =
                  action.x ?? (action.direction === "right" ? amount : action.direction === "left" ? -amount : 0);
                const dy =
                  action.y ?? (action.direction === "down" ? amount : action.direction === "up" ? -amount : 0);
                await page.evaluate(
                  ({ sx, sy }) => {
                    (globalThis as unknown as { scrollBy(x: number, y: number): void }).scrollBy(sx, sy);
                  },
                  { sx: dx, sy: dy },
                );
              }
              break;
            }
            case "extract": {
              const outKey = action.key ?? `extract_${step}`;
              if (action.selector) {
                if (action.multiple) {
                  extractedData[outKey] = await page.locator(action.selector).allTextContents();
                } else if (action.attribute) {
                  extractedData[outKey] = await page.getAttribute(action.selector, action.attribute);
                } else {
                  extractedData[outKey] = await page.textContent(action.selector);
                }
              } else {
                extractedData[outKey] = await page.evaluate(() => {
                  const doc = (globalThis as unknown as { document?: { body?: { innerText?: string } } }).document;
                  return doc?.body?.innerText ?? "";
                });
              }
              break;
            }
            case "snapshot": {
              const textContent = await page.evaluate(() => {
                const doc = (globalThis as unknown as { document?: { body?: { innerText?: string } } }).document;
                return doc?.body?.innerText ?? "";
              });
              lastTextSnippet = textContent.slice(0, 4000);
              const payload: Record<string, unknown> = {
                url: page.url(),
                title: await page.title().catch(() => ""),
              };
              if (action.includeText !== false) {
                payload.text = textContent;
              }
              if (action.includeHtml) {
                payload.html = await page.content();
              }
              artifacts.push({
                type: "snapshot",
                mimeType: "application/json",
                filename: action.filename ?? `snapshot-${step}.json`,
                contentBase64: Buffer.from(JSON.stringify(payload, null, 2), "utf8").toString("base64"),
              });
              break;
            }
            case "screenshot": {
              const buf = action.selector
                ? await page.locator(action.selector).screenshot({ type: "png" })
                : await page.screenshot({ fullPage: action.fullPage ?? false, type: "png" });
              artifacts.push({
                type: "screenshot",
                mimeType: "image/png",
                filename: action.filename ?? `screenshot-${step}.png`,
                contentBase64: buf.toString("base64"),
              });
              break;
            }
          }
        })(),
        signal,
      );

      executionLog.push({
        step,
        timestamp: new Date().toISOString(),
        action: action.type,
        status: "ok",
        durationMs: Date.now() - started,
      });
      onProgress?.({
        step,
        maxSteps: limit,
        action: action.type,
        detail: `Completed step ${step}/${limit}: ${action.type}`,
        logs: [...executionLog],
      });
    } catch (err) {
      if (err instanceof TaskAbortedError || signal?.aborted) {
        executionLog.push({
          step,
          timestamp: new Date().toISOString(),
          action: action.type,
          status: "skipped",
          detail: "Task cancelled during step",
          durationMs: Date.now() - started,
        });
        return {
          taskId,
          executionStatus: "cancelled",
          errorCode: "TASK_CANCELLED",
          errorMessage: "Task execution cancelled",
          targetId,
          finalUrl: page.url(),
          pageTitle: await page.title().catch(() => null),
          httpStatus: lastHttpStatus,
          pageTextSnippet: lastTextSnippet,
          data: Object.keys(extractedData).length > 0 ? extractedData : null,
          artifacts,
          executionLog,
        };
      }
      const classified = classifyPlaywrightError(err);
      executionLog.push({
        step,
        timestamp: new Date().toISOString(),
        action: action.type,
        status: "error",
        detail: classified.message,
        durationMs: Date.now() - started,
      });
      return {
        taskId,
        executionStatus: classified.code === "TASK_TIMEOUT" ? "timeout" : "failed",
        errorCode: classified.code,
        errorMessage: classified.message,
        targetId,
        finalUrl: page.url(),
        pageTitle: await page.title().catch(() => null),
        httpStatus: lastHttpStatus,
        pageTextSnippet: lastTextSnippet,
        data: Object.keys(extractedData).length > 0 ? extractedData : null,
        artifacts,
        executionLog,
      };
    }
  }

  // Always ensure at least one lightweight final page snippet & screenshot if none captured
  if (!lastTextSnippet) {
    lastTextSnippet = await page
      .evaluate(() => {
        const doc = (globalThis as unknown as { document?: { body?: { innerText?: string } } }).document;
        return (doc?.body?.innerText ?? "").slice(0, 4000);
      })
      .catch(() => null);
  }
  if (!artifacts.some((a) => a.type === "screenshot")) {
    try {
      const buf = await page.screenshot({ fullPage: false, type: "png", timeout: 5000 });
      artifacts.push({
        type: "screenshot",
        mimeType: "image/png",
        filename: "final.png",
        contentBase64: buf.toString("base64"),
      });
    } catch {
      // Ignore best-effort final screenshot error
    }
  }

  return {
    taskId,
    executionStatus: "completed",
    targetId,
    finalUrl: page.url(),
    pageTitle: await page.title().catch(() => null),
    httpStatus: lastHttpStatus,
    pageTextSnippet: lastTextSnippet,
    summary: `Executed ${limit} action(s) successfully`,
    data: Object.keys(extractedData).length > 0 ? extractedData : null,
    artifacts,
    executionLog,
  };
}
