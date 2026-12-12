import { describe, expect, it, vi } from "vitest";
import type { ModelClientService } from "../src/models/model-client.service";
import { ResultAnalyzerService } from "../src/verifier/result-analyzer.service";

describe("ResultAnalyzerService", () => {
  it("never calls LLM in rule mode", async () => {
    const chatMock = vi.fn();
    const analyzer = new ResultAnalyzerService({ chatCompletion: chatMock } as unknown as ModelClientService);

    const out = await analyzer.analyze({
      verificationMode: "rule",
      instruction: "Open orders",
      engineResponse: {
        taskId: "t1",
        executionStatus: "completed",
        finalUrl: "https://example.com/orders",
        pageTitle: "Orders",
        pageTextSnippet: "Order list",
        httpStatus: 200,
        artifacts: [],
        executionLog: [],
      },
      model: {
        id: "m1",
        provider: "openai",
        modelName: "gpt-4o",
        apiKey: "sk-test",
      },
    });

    expect(out.success).toBe(true);
    expect(chatMock).not.toHaveBeenCalled();
  });

  it("blocks login walls before LLM in hybrid mode and degrades safely on malformed LLM JSON", async () => {
    const chatMock = vi.fn().mockResolvedValue({ content: "NOT JSON AT ALL" });
    const analyzer = new ResultAnalyzerService({ chatCompletion: chatMock } as unknown as ModelClientService);

    const intercepted = await analyzer.analyze({
      verificationMode: "hybrid",
      instruction: "Read orders",
      engineResponse: {
        taskId: "t2",
        executionStatus: "completed",
        finalUrl: "https://example.com/login",
        pageTitle: "Login",
        pageTextSnippet: "Please sign in",
        httpStatus: 200,
        artifacts: [],
        executionLog: [],
      },
      model: {
        id: "m1",
        provider: "openai",
        modelName: "gpt-4o",
        apiKey: "sk-test",
      },
    });

    expect(intercepted.success).toBe(false);
    expect(intercepted.finalStatus).toBe("waiting_login");
    expect(chatMock).not.toHaveBeenCalled();

    const degraded = await analyzer.analyze({
      verificationMode: "hybrid",
      instruction: "Read orders",
      engineResponse: {
        taskId: "t3",
        executionStatus: "completed",
        finalUrl: "https://example.com/orders",
        pageTitle: "Orders",
        pageTextSnippet: "10 orders shown",
        httpStatus: 200,
        artifacts: [],
        executionLog: [],
      },
      model: {
        id: "m1",
        provider: "openai",
        modelName: "gpt-4o",
        apiKey: "sk-test",
      },
    });

    expect(degraded.success).toBe(true);
    expect(degraded.verification.degraded).toBe(true);
    expect(degraded.verification.checks.some((c) => c.name === "llm_verifier")).toBe(true);
    expect(chatMock).toHaveBeenCalledTimes(1);

    const strictFail = await analyzer.analyze({
      verificationMode: "hybrid",
      strictVerification: true,
      instruction: "Read orders",
      engineResponse: {
        taskId: "t4",
        executionStatus: "completed",
        finalUrl: "https://example.com/orders",
        pageTitle: "Orders",
        pageTextSnippet: "10 orders shown",
        httpStatus: 200,
        artifacts: [],
        executionLog: [],
      },
      model: {
        id: "m1",
        provider: "openai",
        modelName: "gpt-4o",
        apiKey: "sk-test",
      },
    });
    expect(strictFail.success).toBe(false);
    expect(strictFail.finalStatus).toBe("failed");
    expect(strictFail.verification.degraded).toBe(true);
  });
});
