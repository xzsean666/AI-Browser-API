import { describe, expect, it, vi } from "vitest";
import { ApiClientError, BrowserApiClient } from "../src/lib/api-client";

describe("BrowserApiClient", () => {
  it("parses canonical API error responses into ApiClientError", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: "VALIDATION_ERROR",
            message: "instruction must be non-empty",
            retryable: false,
          },
          statusCode: 400,
          timestamp: "2026-12-11T14:00:00.000Z",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const client = new BrowserApiClient({ fetchImpl: fetchMock });

    let caught: unknown;
    try {
      await client.createTask({
        chromeId: "chr_1",
        mode: "natural",
        instruction: "test",
        tabStrategy: "active",
        timeoutMs: 30000,
        maxSteps: 10,
        priority: 5,
        delayMs: 0,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiClientError);
    expect((caught as ApiClientError).code).toBe("VALIDATION_ERROR");
    expect((caught as ApiClientError).statusCode).toBe(400);
  });

  it("calls BFF endpoints without storing tokens in Authorization headers on client side", async () => {
    const fetchMock = vi.fn(async (_input: string | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBeNull();
      expect(init?.credentials).toBe("same-origin");
      return new Response(JSON.stringify([]), { status: 200 });
    }) as unknown as typeof fetch;

    const client = new BrowserApiClient({ fetchImpl: fetchMock });
    const chromes = await client.listChromes();
    expect(chromes).toEqual([]);

    const templates = await client.listTemplates({ mode: "natural" });
    expect(templates).toEqual([]);
    const downloads = await client.listChromeDownloads("chr_1");
    expect(downloads).toEqual([]);
    const schedules = await client.listSchedules();
    expect(schedules).toEqual([]);
    const proxies = await client.listProxies();
    expect(proxies).toEqual([]);
  });
});
