import { describe, expect, it } from "vitest";
import {
  ChromeDownloadFileSchema,
  ChromeDtoSchema,
  CreateChromeSchema,
  CreateModelSchema,
  CreatePromptTemplateSchema,
  CreateProxySchema,
  CreateScheduledTaskSchema,
  CreateTaskSchema,
  EngineExecuteRequestSchema,
  EngineExecuteResponseSchema,
  EngineProgressResponseSchema,
  ErrorCodeSchema,
  ErrorCodeValues,
  ProxyDtoSchema,
  SafeIdentifierSchema,
  TaskAcceptedResponseSchema,
  UnifiedTaskResultSchema,
  UpdateChromeSchema,
  UpdateProxySchema,
  buildLocalProxyUrl,
  extractTemplateVariables,
  maskProxyUrl,
  parseSafeDownloadFilename,
  renderPromptTemplate,
} from "../src/index";

describe("Canonical Error Codes and Async Contracts", () => {
  it("contains all 20 canonical error codes specified in ARCHITECTURE.md 4.7", () => {
    const expected = [
      "LOGIN_EXPIRED",
      "LOGIN_REQUIRED",
      "PERMISSION_DENIED",
      "CAPTCHA_REQUIRED",
      "MFA_REQUIRED",
      "SENSITIVE_ACTION_BLOCKED",
      "HUMAN_REJECTED",
      "NETWORK_ERROR",
      "PAGE_LOAD_FAILED",
      "ELEMENT_NOT_FOUND",
      "ACTION_FAILED",
      "SITE_ERROR",
      "TASK_TIMEOUT",
      "TASK_CANCELLED",
      "TASK_GOAL_NOT_MET",
      "CHROME_UNAVAILABLE",
      "ENGINE_ERROR",
      "MODEL_ERROR",
      "VALIDATION_ERROR",
      "UNKNOWN_ERROR",
    ];

    expect(ErrorCodeValues).toHaveLength(20);
    for (const code of expected) {
      expect(ErrorCodeSchema.parse(code)).toBe(code);
    }
  });

  it("validates natural vs actions CreateTaskSchema and async options", () => {
    const validNatural = CreateTaskSchema.parse({
      chromeId: "chr_01",
      mode: "natural",
      instruction: "Fetch recent 10 orders",
      idempotencyKey: "req-123",
      priority: 10,
      delayMs: 1000,
      webhookUrl: "https://example.com/hook",
    });
    expect(validNatural.tabStrategy).toBe("active");
    expect(validNatural.priority).toBe(10);

    expect(() =>
      CreateTaskSchema.parse({
        chromeId: "chr_01",
        mode: "natural",
        instruction: "   ",
      }),
    ).toThrow();

    expect(() =>
      CreateTaskSchema.parse({
        chromeId: "chr_01",
        mode: "actions",
        actions: [],
      }),
    ).toThrow();

    const validActions = CreateTaskSchema.parse({
      chromeId: "chr_01",
      mode: "actions",
      actions: [{ type: "goto", url: "https://example.com" }],
    });
    expect(validActions.actions).toHaveLength(1);
  });

  it("validates TaskAcceptedResponse, UnifiedTaskResult, and stateless EngineExecuteResponse", () => {
    const accepted = TaskAcceptedResponseSchema.parse({
      taskId: "tsk_01",
      status: "queued",
      statusUrl: "/api/v1/tasks/tsk_01",
      resultUrl: "/api/v1/tasks/tsk_01/result",
      eventsUrl: "/api/v1/tasks/tsk_01/events",
      createdAt: "2026-12-11T14:00:00.000Z",
    });
    expect(accepted.status).toBe("queued");

    const pending = UnifiedTaskResultSchema.parse({
      taskId: "tsk_01",
      ready: false,
      status: "running",
      success: false,
      chromeId: "chr_01",
      tabId: null,
      mode: "natural",
      model: "deepseek-chat",
      engine: "browser-use",
      summary: null,
      data: null,
      verification: null,
      error: null,
      screenshot: null,
      artifacts: [],
      executionLog: [],
      createdAt: "2026-12-11T14:00:00.000Z",
      startedAt: "2026-12-11T14:00:01.000Z",
      completedAt: null,
    });
    expect(pending.ready).toBe(false);

    const engineResp = EngineExecuteResponseSchema.parse({
      taskId: "tsk_01",
      executionStatus: "completed",
      targetId: "TAB1",
      finalUrl: "https://example.com/orders",
      summary: "Done",
      artifacts: [
        {
          type: "screenshot",
          mimeType: "image/png",
          filename: "final.png",
          contentBase64: "iVBORw0KGgo=",
        },
      ],
      executionLog: [
        {
          step: 1,
          timestamp: "2026-12-11T14:00:02.000Z",
          action: "goto",
          status: "ok",
        },
      ],
    });
    expect(engineResp.artifacts[0]?.contentBase64).toBe("iVBORw0KGgo=");
  });

  it("rejects unsafe identifiers and invalid CreateChromeSchema combinations", () => {
    expect(() => SafeIdentifierSchema.parse("../escape")).toThrow();
    expect(() => SafeIdentifierSchema.parse("a")).toThrow();
    expect(SafeIdentifierSchema.parse("prof_01-dev")).toBe("prof_01-dev");

    expect(() =>
      CreateChromeSchema.parse({
        name: "My Chrome",
        profileMode: "existing",
      }),
    ).toThrow();
  });

  it("validates resumeContext, prompt template helpers, and download DTOs", () => {
    const req = EngineExecuteRequestSchema.parse({
      taskId: "tsk_resume",
      mode: "natural",
      cdpWsUrl: "ws://chrome:9222/devtools/browser/1",
      instruction: "Continue checkout",
      resumeContext: {
        humanNote: "Logged in with OTP",
        approved: true,
        pausedAtStep: 3,
        finalUrl: "https://example.com/checkout",
      },
      limits: { timeoutMs: 60000, maxSteps: 20 },
    });
    expect(req.resumeContext?.approved).toBe(true);

    const tpl = CreatePromptTemplateSchema.parse({
      name: "Order Lookup",
      mode: "natural",
      instruction: "Open {{url}} and inspect order {{order_id}}",
      defaultVariables: { url: "https://shop.example.com" },
    });
    expect(tpl.category).toBe("general");

    const vars = extractTemplateVariables([tpl.instruction]);
    expect(vars).toEqual(["url", "order_id"]);
    expect(
      renderPromptTemplate(tpl.instruction!, { order_id: "ORD-99" }, tpl.defaultVariables),
    ).toBe("Open https://shop.example.com and inspect order ORD-99");

    const dl = ChromeDownloadFileSchema.parse({
      filename: "report.csv",
      sizeBytes: 2048,
      modifiedAt: "2026-12-12T12:00:00.000Z",
      downloadUrl: "/api/v1/chromes/chr_01/downloads/report.csv",
    });
    expect(dl.filename).toBe("report.csv");

    const clonedModel = CreateModelSchema.parse({
      name: "NVIDIA Nemotron 30B",
      provider: "nvidia",
      modelName: "nvidia/nemotron-3.5-lightning-30b-a3b",
      sourceModelId: "mod_parent",
    });
    expect(clonedModel.sourceModelId).toBe("mod_parent");

    expect(() =>
      CreateModelSchema.parse({
        name: "Missing Key",
        provider: "nvidia",
        modelName: "nvidia/nemotron-3.5-lightning-30b-a3b",
      }),
    ).toThrow();

    const taskWithModelName = CreateTaskSchema.parse({
      chromeId: "chr_01",
      mode: "natural",
      instruction: "Check page",
      modelName: "nvidia/nemotron-3.5-lightning-30b-a3b",
    });
    expect(taskWithModelName.modelName).toBe("nvidia/nemotron-3.5-lightning-30b-a3b");

    expect(parseSafeDownloadFilename("report (1).pdf")).toBe("report (1).pdf");
    expect(parseSafeDownloadFilename("../secret")).toBeNull();
    expect(parseSafeDownloadFilename(".env")).toBeNull();

    const taskByProfile = CreateTaskSchema.parse({
      profileId: "prof_01",
      mode: "natural",
      instruction: "Check via profile",
      model: "AI1",
    });
    expect(taskByProfile.profileId).toBe("prof_01");
    expect(() =>
      CreateTaskSchema.parse({
        mode: "natural",
        instruction: "Missing both chromeId and profileId",
      }),
    ).toThrow();

    const sched = CreateScheduledTaskSchema.parse({
      name: "Daily Order Check",
      profileId: "prof_01",
      model: "AI1",
      mode: "natural",
      instruction: "Check orders",
      scheduleType: "cron",
      cron: "0 9 * * *",
    });
    expect(sched.enabled).toBe(true);
    expect(() =>
      CreateScheduledTaskSchema.parse({
        name: "Bad Cron",
        profileId: "prof_01",
        mode: "natural",
        instruction: "Check",
        scheduleType: "cron",
        cron: "* *",
      }),
    ).toThrow();

    const prog = EngineProgressResponseSchema.parse({
      taskId: "tsk_01",
      running: true,
      step: 2,
      maxSteps: 20,
      action: "python",
      detail: "Navigating to dashboard",
      updatedAt: "2026-12-12T10:00:00.000Z",
    });
    expect(prog.step).toBe(2);

    const chr = CreateChromeSchema.parse({
      name: "Idle Restart Chrome",
      profileMode: "new",
      autoRestartOnIdle: true,
    });
    expect(chr.autoRestartOnIdle).toBe(true);
    expect(CreateChromeSchema.parse({ name: "Default Chrome" }).autoRestartOnIdle).toBe(false);
    expect(UpdateChromeSchema.parse({ autoRestartOnIdle: true }).autoRestartOnIdle).toBe(true);
    expect(() => UpdateChromeSchema.parse({})).toThrow();
    expect(
      ChromeDtoSchema.parse({
        id: "chr_1",
        name: "Chrome 1",
        profileId: "prof_1",
        containerName: "ai-browser-chrome-chr_1",
        status: "running",
        controlMode: "idle",
        createdAt: "2026-12-12T10:00:00.000Z",
        updatedAt: "2026-12-12T10:00:00.000Z",
      }).autoRestartOnIdle,
    ).toBe(false);

    const closeTask = CreateTaskSchema.parse({
      chromeId: "chr_1",
      mode: "natural",
      instruction: "Get BTC price",
      closeTabOnComplete: true,
    });
    expect(closeTask.closeTabOnComplete).toBe(true);

    // Outbound Proxy schemas & helpers
    const localProxy = CreateProxySchema.parse({ port: 1080 });
    expect(localProxy.mode).toBe("local_port");
    expect(localProxy.protocol).toBe("http");
    expect(localProxy.host).toBe("host.docker.internal");
    expect(buildLocalProxyUrl(localProxy.protocol, localProxy.port!)).toBe(
      "http://host.docker.internal:1080",
    );
    expect(maskProxyUrl("http://alice:supersecret@10.0.0.1:8080")).toBe(
      "http://al**:****@10.0.0.1:8080",
    );
    expect(() => CreateProxySchema.parse({ mode: "local_port" })).toThrow();
    expect(() =>
      CreateProxySchema.parse({ mode: "local_port", port: 1080, host: "bad host\nEVIL=1" }),
    ).toThrow();
    expect(() =>
      CreateProxySchema.parse({ mode: "local_port", port: 1080, bypass: "localhost\nEVIL=1" }),
    ).toThrow();
    expect(() =>
      CreateProxySchema.parse({ mode: "custom_url", url: "ftp://1.2.3.4:21" }),
    ).toThrow();
    expect(UpdateProxySchema.parse({ port: 1081 }).port).toBe(1081);
    expect(
      ProxyDtoSchema.parse({
        id: "prx_1",
        name: "Local HTTP :1080",
        mode: "local_port",
        protocol: "http",
        host: "host.docker.internal",
        port: 1080,
        urlMasked: "http://host.docker.internal:1080",
        bypass: "localhost,127.0.0.1,::1",
        createdAt: "2026-12-12T10:00:00.000Z",
        updatedAt: "2026-12-12T10:00:00.000Z",
      }).port,
    ).toBe(1080);
    expect(CreateChromeSchema.parse({ name: "Direct Chrome" }).proxyId).toBeNull();
    expect(UpdateChromeSchema.parse({ proxyId: null }).proxyId).toBeNull();
  });
});
