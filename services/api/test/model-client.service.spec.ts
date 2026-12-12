import { describe, expect, it, vi } from "vitest";
import { CryptoService } from "../src/common/crypto.service";
import { AppHttpException } from "../src/common/http-exception.filter";
import { KvdbService } from "../src/kvdb/kvdb.service";
import { ModelClientService } from "../src/models/model-client.service";
import { ModelsService } from "../src/models/models.service";

describe("ModelClientService & Connectivity Test", () => {
  const hexKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  it("formats requests for openai_compatible, deepseek, qwen, and gemini without leaking keys", async () => {
    const client = new ModelClientService();

    const calls: Array<{ url: string; headers: Record<string, string>; body: unknown }> = [];
    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      calls.push({
        url,
        headers: (init?.headers as Record<string, string>) ?? {},
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });

      if (url.includes("generativelanguage.googleapis.com")) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "Gemini OK" }] } }],
          }),
          { status: 200 },
        );
      }

      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "Provider OK" } }],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const ds = await client.chatCompletion(
      {
        id: "m1",
        provider: "deepseek",
        modelName: "deepseek-chat",
        apiKey: "sk-deepseek-secret-xyz",
      },
      [{ role: "user", content: "hi" }],
      { fetchImpl: mockFetch },
    );
    expect(ds.content).toBe("Provider OK");
    expect(calls[0]?.url).toBe("https://api.deepseek.com/v1/chat/completions");

    const qwen = await client.chatCompletion(
      {
        id: "m2",
        provider: "qwen",
        modelName: "qwen-plus",
        apiKey: "sk-qwen-secret-xyz",
      },
      [{ role: "user", content: "hi" }],
      { fetchImpl: mockFetch },
    );
    expect(qwen.content).toBe("Provider OK");
    expect(calls[1]?.url).toContain("dashscope.aliyuncs.com/compatible-mode/v1/chat/completions");

    const custom = await client.chatCompletion(
      {
        id: "m3",
        provider: "openai_compatible",
        modelName: "local-llama",
        baseUrl: "http://127.0.0.1:11434/v1",
        apiKey: "sk-local-1234",
      },
      [{ role: "user", content: "hi" }],
      { fetchImpl: mockFetch },
    );
    expect(custom.content).toBe("Provider OK");
    expect(calls[2]?.url).toBe("http://127.0.0.1:11434/v1/chat/completions");

    const gem = await client.chatCompletion(
      {
        id: "m4",
        provider: "gemini",
        modelName: "gemini-2.5-flash",
        apiKey: "AIzaSySecretTokenValue12345",
      },
      [{ role: "user", content: "hi" }],
      { fetchImpl: mockFetch },
    );
    expect(gem.content).toBe("Gemini OK");
    expect(calls[3]?.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
    );
    expect(calls[3]?.headers["x-goog-api-key"]).toBe("AIzaSySecretTokenValue12345");
    expect(calls[3]?.url).not.toContain("AIza");
  });

  it("redacts API keys from MODEL_ERROR on 401/429 failures", async () => {
    const client = new ModelClientService();
    const secret = "sk-super-secret-value-999999";

    const failingFetch: typeof fetch = vi.fn(async () => {
      return new Response(`Invalid token: ${secret}`, { status: 401 });
    }) as unknown as typeof fetch;

    let caught: unknown;
    try {
      await client.chatCompletion(
        {
          id: "m1",
          provider: "openai",
          modelName: "gpt-4o",
          apiKey: secret,
        },
        [{ role: "user", content: "hi" }],
        { fetchImpl: failingFetch },
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AppHttpException);
    const appErr = caught as AppHttpException;
    expect(appErr.code).toBe("MODEL_ERROR");
    expect(appErr.message).not.toContain(secret);
    expect(appErr.message).toContain("REDACTED");
  });

  it("persists lastTestStatus and lastTestedAt on both success and failure", async () => {
    const kvdb = new KvdbService(undefined, { driver: "sqlite", url: ":memory:" });
    await kvdb.onModuleInit();

    try {
      const crypto = new CryptoService(undefined, hexKey);
      const mockClient = {
        chatCompletion: vi
          .fn()
          .mockResolvedValueOnce({ content: "OK", model: "gpt-4o", provider: "openai" })
          .mockRejectedValueOnce(new AppHttpException(502, "MODEL_ERROR", "HTTP 401")),
      } as unknown as ModelClientService;

      const models = new ModelsService(kvdb, crypto, mockClient);
      const created = await models.createModel({
        name: "test-model",
        provider: "openai",
        modelName: "gpt-4o",
        apiKey: "sk-test-key-123456",
        isDefault: true,
        timeoutMs: 10000,
      });

      const okRes = await models.testModelConnectivity(created.id);
      expect(okRes.ok).toBe(true);
      const afterOk = await models.getModelById(created.id);
      expect(afterOk.lastTestStatus).toBe("ok");
      expect(afterOk.lastTestedAt).toBeTruthy();

      const failRes = await models.testModelConnectivity(created.id);
      expect(failRes.ok).toBe(false);
      const afterFail = await models.getModelById(created.id);
      expect(afterFail.lastTestStatus).toBe("error");
      expect(afterFail.lastTestError).toContain("HTTP 401");
    } finally {
      await kvdb.onModuleDestroy();
    }
  });
});
