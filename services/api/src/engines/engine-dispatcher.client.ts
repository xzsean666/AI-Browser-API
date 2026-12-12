import { Inject, Injectable, Optional } from "@nestjs/common";
import {
  EngineExecuteResponseSchema,
  EngineHealthResponseSchema,
  EngineProgressResponseSchema,
  type EngineExecuteRequest,
  type EngineExecuteResponse,
  type EngineHealthResponse,
  type EngineProgressResponse,
} from "@ai-browser/contracts";
import type { ApiConfig } from "../app.module";
import { AppHttpException } from "../common/http-exception.filter";

export const ENGINE_INTERNAL_TOKEN = Symbol.for("ENGINE_INTERNAL_TOKEN");

@Injectable()
export class EngineDispatcherClient {
  private readonly internalToken: string;

  constructor(
    @Optional() @Inject(Symbol.for("API_CONFIG")) apiConfig?: ApiConfig,
    @Optional() @Inject(ENGINE_INTERNAL_TOKEN) explicitToken?: string,
  ) {
    this.internalToken =
      explicitToken ??
      apiConfig?.INTERNAL_SERVICE_TOKEN ??
      process.env.INTERNAL_SERVICE_TOKEN ??
      "";
  }

  async checkHealth(engineUrl: string, fetchImpl: typeof fetch = fetch): Promise<EngineHealthResponse> {
    const base = engineUrl.replace(/\/+$/, "");
    try {
      const response = await fetchImpl(`${base}/health`, {
        method: "GET",
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) {
        throw new AppHttpException(
          502,
          "ENGINE_ERROR",
          `Engine health check failed with HTTP ${response.status}`,
          { engineUrl: base, httpStatus: response.status },
          true,
        );
      }
      const json = await response.json();
      return EngineHealthResponseSchema.parse(json);
    } catch (err) {
      if (err instanceof AppHttpException) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppHttpException(
        502,
        "ENGINE_ERROR",
        `Engine health check error: ${msg}`,
        { engineUrl: base },
        true,
      );
    }
  }

  async execute(
    engineUrl: string,
    payload: EngineExecuteRequest,
    fetchImpl: typeof fetch = fetch,
  ): Promise<EngineExecuteResponse> {
    const base = engineUrl.replace(/\/+$/, "");
    const timeoutMs = (payload.limits?.timeoutMs ?? 120_000) + 5_000;

    try {
      const response = await fetchImpl(`${base}/v1/execute`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Internal-Token": this.internalToken,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const rawText = await response.text();
      if (!response.ok) {
        throw new AppHttpException(
          502,
          "ENGINE_ERROR",
          `Engine execute failed with HTTP ${response.status}: ${rawText.slice(0, 300)}`,
          { engineUrl: base, httpStatus: response.status },
          response.status >= 500,
        );
      }

      const json = JSON.parse(rawText);
      return EngineExecuteResponseSchema.parse(json);
    } catch (err) {
      if (err instanceof AppHttpException) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppHttpException(
        502,
        "ENGINE_ERROR",
        `Engine execute failed: ${msg}`,
        { engineUrl: base },
        true,
      );
    }
  }

  async getProgress(
    engineUrl: string,
    taskId: string,
    fetchImpl: typeof fetch = fetch,
  ): Promise<EngineProgressResponse | null> {
    const base = engineUrl.replace(/\/+$/, "");
    try {
      const response = await fetchImpl(
        `${base}/v1/tasks/${encodeURIComponent(taskId)}/progress`,
        {
          method: "GET",
          headers: { "X-Internal-Token": this.internalToken },
          signal: AbortSignal.timeout(2_500),
        },
      );
      if (!response.ok) return null;
      const json = await response.json();
      const parsed = EngineProgressResponseSchema.safeParse(json);
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async cancel(
    engineUrl: string,
    taskId: string,
    fetchImpl: typeof fetch = fetch,
  ): Promise<{ cancelled: boolean }> {
    const base = engineUrl.replace(/\/+$/, "");
    try {
      const response = await fetchImpl(
        `${base}/v1/tasks/${encodeURIComponent(taskId)}/cancel`,
        {
          method: "POST",
          headers: {
            "X-Internal-Token": this.internalToken,
          },
          signal: AbortSignal.timeout(5_000),
        },
      );
      if (!response.ok) {
        throw new AppHttpException(
          502,
          "ENGINE_ERROR",
          `Engine cancel failed with HTTP ${response.status}`,
          { engineUrl: base, taskId, httpStatus: response.status },
        );
      }
      return { cancelled: true };
    } catch (err) {
      if (err instanceof AppHttpException) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppHttpException(
        502,
        "ENGINE_ERROR",
        `Engine cancel error: ${msg}`,
        { engineUrl: base, taskId },
      );
    }
  }
}
