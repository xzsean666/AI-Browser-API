import { Injectable } from "@nestjs/common";
import type { ModelProvider } from "@ai-browser/contracts";
import { AppHttpException } from "../common/http-exception.filter";

export interface LlmModelConfig {
  id: string;
  provider: ModelProvider;
  modelName: string;
  baseUrl?: string | null;
  apiKey: string;
  timeoutMs?: number;
}

export interface LlmMessagePart {
  type: "text" | "image";
  text?: string;
  imageBase64?: string;
  mimeType?: string;
}

export interface LlmChatMessage {
  role: "system" | "user" | "assistant";
  content: string | LlmMessagePart[];
}

export interface LlmCompletionOptions {
  maxTokens?: number;
  temperature?: number;
  responseFormatJson?: boolean;
  fetchImpl?: typeof fetch;
}

export interface LlmCompletionResult {
  content: string;
  reasoningContent?: string;
  model: string;
  provider: ModelProvider;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
  };
}

const DEFAULT_BASE_URLS: Record<Exclude<ModelProvider, "openai_compatible">, string> = {
  openai: "https://api.openai.com/v1",
  deepseek: "https://api.deepseek.com/v1",
  qwen: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  nvidia: "https://integrate.api.nvidia.com/v1",
};

export function sanitizeSecretFromText(text: string, secret: string): string {
  let out = text;
  if (secret && secret.length > 0) {
    out = out.split(secret).join("***REDACTED***");
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer ***REDACTED***")
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, "sk-***REDACTED***")
    .replace(/nvapi-[A-Za-z0-9_-]{8,}/g, "nvapi-***REDACTED***")
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, "AIza***REDACTED***");
}

@Injectable()
export class ModelClientService {
  async chatCompletion(
    model: LlmModelConfig,
    messages: LlmChatMessage[],
    options: LlmCompletionOptions = {},
  ): Promise<LlmCompletionResult> {
    const fetchFn = options.fetchImpl ?? fetch;
    const timeoutMs = model.timeoutMs ?? 60_000;

    if (model.provider === "gemini" && !model.baseUrl?.includes("/openai")) {
      return this.callGeminiNative(model, messages, options, fetchFn, timeoutMs);
    }

    return this.callOpenAiCompatible(model, messages, options, fetchFn, timeoutMs);
  }

  private resolveBaseUrl(model: LlmModelConfig): string {
    if (model.baseUrl && model.baseUrl.trim().length > 0) {
      return model.baseUrl.trim().replace(/\/+$/, "");
    }
    if (model.provider === "openai_compatible") {
      throw new AppHttpException(
        400,
        "MODEL_ERROR",
        "baseUrl is required for openai_compatible provider",
      );
    }
    return DEFAULT_BASE_URLS[model.provider];
  }

  private async callOpenAiCompatible(
    model: LlmModelConfig,
    messages: LlmChatMessage[],
    options: LlmCompletionOptions,
    fetchFn: typeof fetch,
    timeoutMs: number,
  ): Promise<LlmCompletionResult> {
    const baseUrl = this.resolveBaseUrl(model);
    const endpoint = baseUrl.endsWith("/chat/completions")
      ? baseUrl
      : `${baseUrl}/chat/completions`;

    const formattedMessages = messages.map((m) => {
      if (typeof m.content === "string") {
        return { role: m.role, content: m.content };
      }
      return {
        role: m.role,
        content: m.content.map((part) => {
          if (part.type === "image" && part.imageBase64) {
            return {
              type: "image_url",
              image_url: {
                url: `data:${part.mimeType ?? "image/png"};base64,${part.imageBase64}`,
              },
            };
          }
          return { type: "text", text: part.text ?? "" };
        }),
      };
    });

    const body: Record<string, unknown> = {
      model: model.modelName,
      messages: formattedMessages,
      temperature: options.temperature ?? 0.2,
    };
    if (options.maxTokens !== undefined) {
      body.max_tokens = options.maxTokens;
    }
    if (options.responseFormatJson && (model.provider === "openai" || model.provider === "deepseek")) {
      body.response_format = { type: "json_object" };
    }

    try {
      const response = await fetchFn(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${model.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const rawText = await response.text();
      if (!response.ok) {
        const safeErr = sanitizeSecretFromText(rawText.slice(0, 400), model.apiKey);
        throw new AppHttpException(
          502,
          "MODEL_ERROR",
          `Provider ${model.provider} returned HTTP ${response.status}: ${safeErr}`,
          { provider: model.provider, httpStatus: response.status },
          response.status === 429 || response.status >= 500,
        );
      }

      const data = JSON.parse(rawText) as {
        choices?: Array<{
          message?: {
            content?: string | Array<{ text?: string }> | null;
            reasoning_content?: string | null;
          };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const rawContent = data.choices?.[0]?.message?.content;
      const content = Array.isArray(rawContent)
        ? rawContent.map((p) => p.text ?? "").join("")
        : (rawContent ?? "");
      const reasoningContent = data.choices?.[0]?.message?.reasoning_content ?? undefined;

      return {
        content,
        ...(reasoningContent ? { reasoningContent } : {}),
        model: model.modelName,
        provider: model.provider,
        usage: data.usage
          ? {
              promptTokens: data.usage.prompt_tokens,
              completionTokens: data.usage.completion_tokens,
            }
          : undefined,
      };
    } catch (err) {
      if (err instanceof AppHttpException) throw err;
      const rawMsg = err instanceof Error ? err.message : String(err);
      throw new AppHttpException(
        502,
        "MODEL_ERROR",
        `Provider ${model.provider} request failed: ${sanitizeSecretFromText(rawMsg, model.apiKey)}`,
        { provider: model.provider },
        true,
      );
    }
  }

  private async callGeminiNative(
    model: LlmModelConfig,
    messages: LlmChatMessage[],
    options: LlmCompletionOptions,
    fetchFn: typeof fetch,
    timeoutMs: number,
  ): Promise<LlmCompletionResult> {
    const baseUrl = this.resolveBaseUrl(model);
    const endpoint = `${baseUrl}/models/${encodeURIComponent(model.modelName)}:generateContent`;

    const systemInstructions = messages
      .filter((m) => m.role === "system")
      .map((m) =>
        typeof m.content === "string"
          ? m.content
          : m.content.map((p) => p.text ?? "").join("\n"),
      )
      .join("\n");

    const contents = messages
      .filter((m) => m.role !== "system")
      .map((m) => {
        const role = m.role === "assistant" ? "model" : "user";
        if (typeof m.content === "string") {
          return { role, parts: [{ text: m.content }] };
        }
        return {
          role,
          parts: m.content.map((part) => {
            if (part.type === "image" && part.imageBase64) {
              return {
                inlineData: {
                  mimeType: part.mimeType ?? "image/png",
                  data: part.imageBase64,
                },
              };
            }
            return { text: part.text ?? "" };
          }),
        };
      });

    const payload: Record<string, unknown> = {
      contents,
      generationConfig: {
        temperature: options.temperature ?? 0.2,
        ...(options.maxTokens !== undefined ? { maxOutputTokens: options.maxTokens } : {}),
        ...(options.responseFormatJson ? { responseMimeType: "application/json" } : {}),
      },
    };
    if (systemInstructions) {
      payload.systemInstruction = { parts: [{ text: systemInstructions }] };
    }

    try {
      const response = await fetchFn(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": model.apiKey,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const rawText = await response.text();
      if (!response.ok) {
        const safeErr = sanitizeSecretFromText(rawText.slice(0, 400), model.apiKey);
        throw new AppHttpException(
          502,
          "MODEL_ERROR",
          `Provider gemini returned HTTP ${response.status}: ${safeErr}`,
          { provider: "gemini", httpStatus: response.status },
          response.status === 429 || response.status >= 500,
        );
      }

      const data = JSON.parse(rawText) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const content =
        data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";

      return {
        content,
        model: model.modelName,
        provider: model.provider,
      };
    } catch (err) {
      if (err instanceof AppHttpException) throw err;
      const rawMsg = err instanceof Error ? err.message : String(err);
      throw new AppHttpException(
        502,
        "MODEL_ERROR",
        `Provider gemini request failed: ${sanitizeSecretFromText(rawMsg, model.apiKey)}`,
        { provider: "gemini" },
        true,
      );
    }
  }
}
