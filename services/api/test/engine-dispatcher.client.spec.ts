import { describe, expect, it, vi } from "vitest";
import { AppHttpException } from "../src/common/http-exception.filter";
import { EngineDispatcherClient } from "../src/engines/engine-dispatcher.client";

describe("EngineDispatcherClient", () => {
  it("sends X-Internal-Token and maps failures to ENGINE_ERROR", async () => {
    const client = new EngineDispatcherClient(undefined, "internal-token-xyz");

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers as Record<string, string>) ?? {};
      if (url.endsWith("/health")) {
        return new Response(
          JSON.stringify({
            engineId: "playwright",
            version: "0.1.0",
            status: "ok",
            modes: ["actions"],
            activeTasks: 0,
            maxConcurrency: 4,
          }),
          { status: 200 },
        );
      }

      expect(headers["X-Internal-Token"]).toBe("internal-token-xyz");
      return new Response(
        JSON.stringify({
          taskId: "tsk_1",
          executionStatus: "completed",
          artifacts: [],
          executionLog: [],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const health = await client.checkHealth("http://playwright-worker:3003", fetchMock);
    expect(health.engineId).toBe("playwright");

    const result = await client.execute(
      "http://playwright-worker:3003",
      {
        taskId: "tsk_1",
        mode: "actions",
        cdpWsUrl: "ws://chrome-1:9222/devtools/browser/1",
        tabStrategy: "active",
        actions: [{ type: "screenshot" }],
        limits: { timeoutMs: 30000, maxSteps: 10 },
      },
      fetchMock,
    );
    expect(result.executionStatus).toBe("completed");

    const failFetch = vi.fn(async () => new Response("upstream down", { status: 503 })) as unknown as typeof fetch;
    let err: unknown;
    try {
      await client.execute(
        "http://playwright-worker:3003",
        {
          taskId: "tsk_2",
          mode: "actions",
          cdpWsUrl: "ws://chrome-1:9222/devtools/browser/1",
          tabStrategy: "active",
          actions: [{ type: "screenshot" }],
          limits: { timeoutMs: 30000, maxSteps: 10 },
        },
        failFetch,
      );
    } catch (caught) {
      err = caught;
    }
    expect(err).toBeInstanceOf(AppHttpException);
    expect((err as AppHttpException).code).toBe("ENGINE_ERROR");
  });
});
