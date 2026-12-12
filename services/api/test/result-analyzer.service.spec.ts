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

  it("retries text-only when a text-only LLM rejects multimodal screenshot input", async () => {
    const chatMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("Provider nvidia returned HTTP 400: multimodal processing is not enabled"))
      .mockResolvedValueOnce({
        content: '{"passed": true, "confidence": 0.92, "reason": "Text verification passed", "errorCode": null}',
      });
    const analyzer = new ResultAnalyzerService({ chatCompletion: chatMock } as unknown as ModelClientService);

    const out = await analyzer.analyze({
      verificationMode: "hybrid",
      strictVerification: true,
      instruction: "Verify page title",
      engineResponse: {
        taskId: "t_mm",
        executionStatus: "completed",
        finalUrl: "https://example.com",
        pageTitle: "Example",
        pageTextSnippet: "Example Domain",
        httpStatus: 200,
        artifacts: [
          {
            type: "screenshot",
            mimeType: "image/png",
            filename: "s.png",
            contentBase64: "iVBORw0KGgo=",
          },
        ],
        executionLog: [],
      },
      model: {
        id: "m_nv",
        provider: "nvidia",
        modelName: "nvidia/nemotron-3.5-lightning-30b-a3b",
        apiKey: "nvapi-test",
      },
    });

    expect(out.success).toBe(true);
    expect(out.finalStatus).toBe("success");
    expect(chatMock).toHaveBeenCalledTimes(2);
    expect(typeof chatMock.mock.calls[1]?.[1]?.[1]?.content).toBe("string");
  });
});
