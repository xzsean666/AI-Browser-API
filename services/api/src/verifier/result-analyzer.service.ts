import { Inject, Injectable, Optional } from "@nestjs/common";
import {
  ErrorCodeSchema,
  type ApiErrorDetail,
  type EngineExecuteResponse,
  type ErrorCode,
  type TaskStatus,
  type VerificationMode,
  type VerificationResult,
} from "@ai-browser/contracts";
import { ModelClientService, type LlmModelConfig } from "../models/model-client.service";
import { detectExecutionRules } from "./rule-detector";

export interface AnalyzeTaskInput {
  verificationMode: VerificationMode;
  strictVerification?: boolean;
  instruction?: string | null;
  extractionSchema?: Record<string, unknown> | null;
  engineResponse: EngineExecuteResponse;
  model?: LlmModelConfig | null;
}

export interface AnalyzeTaskOutcome {
  finalStatus: TaskStatus;
  success: boolean;
  verification: VerificationResult;
  error: ApiErrorDetail | null;
  humanReason?: "login_required" | "login_expired" | "captcha_required" | "mfa_required" | null;
}

function parseLlmVerificationJson(raw: string): {
  passed?: boolean;
  confidence?: number;
  reason?: string;
  errorCode?: string | null;
} | null {
  const trimmed = raw.trim();
  const fencedMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fencedMatch?.[1]?.trim() ?? trimmed;

  try {
    return JSON.parse(candidate) as {
      passed?: boolean;
      confidence?: number;
      reason?: string;
      errorCode?: string | null;
    };
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as {
          passed?: boolean;
          confidence?: number;
          reason?: string;
          errorCode?: string | null;
        };
      } catch {
        return null;
      }
    }
    return null;
  }
}

@Injectable()
export class ResultAnalyzerService {
  constructor(
    @Optional() @Inject(ModelClientService) private readonly modelClient?: ModelClientService,
  ) {}

  async analyze(input: AnalyzeTaskInput): Promise<AnalyzeTaskOutcome> {
    const { verificationMode, instruction, extractionSchema, engineResponse, model } = input;

    // 1. Respect explicit engine failure/timeout/cancel first, while still scanning rules for root cause
    const ruleOutcome = detectExecutionRules(engineResponse, extractionSchema);

    if (ruleOutcome.requiresHumanStatus && ruleOutcome.detectedCode) {
      const humanReason =
        ruleOutcome.detectedCode === "LOGIN_EXPIRED"
          ? "login_expired"
          : ruleOutcome.detectedCode === "LOGIN_REQUIRED"
            ? "login_required"
            : ruleOutcome.detectedCode === "CAPTCHA_REQUIRED"
              ? "captcha_required"
              : "mfa_required";

      return {
        finalStatus: ruleOutcome.requiresHumanStatus,
        success: false,
        humanReason,
        verification: {
          mode: verificationMode,
          passed: false,
          confidence: 0.98,
          reason: ruleOutcome.reason,
          checks: ruleOutcome.checks,
        },
        error: {
          code: ruleOutcome.detectedCode,
          message: ruleOutcome.reason,
          retryable: true,
        },
      };
    }

    if (engineResponse.executionStatus === "timeout") {
      return {
        finalStatus: "timeout",
        success: false,
        verification: {
          mode: verificationMode,
          passed: false,
          confidence: 1,
          reason: engineResponse.errorMessage ?? "Task execution timed out",
          checks: ruleOutcome.checks,
        },
        error: {
          code: "TASK_TIMEOUT",
          message: engineResponse.errorMessage ?? "Task execution timed out",
          retryable: true,
        },
      };
    }

    if (engineResponse.executionStatus === "cancelled") {
      return {
        finalStatus: "cancelled",
        success: false,
        verification: {
          mode: verificationMode,
          passed: false,
          confidence: 1,
          reason: engineResponse.errorMessage ?? "Task cancelled",
          checks: ruleOutcome.checks,
        },
        error: {
          code: "TASK_CANCELLED",
          message: engineResponse.errorMessage ?? "Task cancelled",
          retryable: false,
        },
      };
    }

    if (engineResponse.executionStatus === "failed") {
      const code = ruleOutcome.detectedCode ?? engineResponse.errorCode ?? "ACTION_FAILED";
      const msg =
        ruleOutcome.detectedCode !== null
          ? ruleOutcome.reason
          : (engineResponse.errorMessage ?? "Engine reported execution failure");
      return {
        finalStatus: "failed",
        success: false,
        verification: {
          mode: verificationMode,
          passed: false,
          confidence: 0.95,
          reason: msg,
          checks: ruleOutcome.checks,
        },
        error: {
          code,
          message: msg,
          retryable: false,
        },
      };
    }

    if (!ruleOutcome.passed) {
      const code = ruleOutcome.detectedCode ?? "TASK_GOAL_NOT_MET";
      return {
        finalStatus: "failed",
        success: false,
        verification: {
          mode: verificationMode,
          passed: false,
          confidence: 0.95,
          reason: ruleOutcome.reason,
          checks: ruleOutcome.checks,
        },
        error: {
          code,
          message: ruleOutcome.reason,
          retryable: false,
        },
      };
    }

    // 2. Pure rule mode NEVER invokes external LLM
    if (verificationMode === "rule" || !model) {
      return {
        finalStatus: "success",
        success: true,
        verification: {
          mode: verificationMode,
          passed: true,
          confidence: verificationMode === "rule" ? 0.95 : 0.85,
          reason: ruleOutcome.reason,
          checks: ruleOutcome.checks,
        },
        error: null,
      };
    }

    // 3. LLM / Hybrid verification
    const client = this.modelClient ?? new ModelClientService();
    const screenshotArtifact = engineResponse.artifacts.find(
      (a) => a.type === "screenshot" && a.contentBase64.length > 0,
    );

    const stepEntries = (engineResponse.executionLog ?? []).filter(
      (s) => s.detail || s.status !== "ok",
    );
    const selectedSteps =
      stepEntries.length <= 24
        ? stepEntries
        : [...stepEntries.slice(0, 12), ...stepEntries.slice(-12)];
    const recentSteps = selectedSteps
      .map((s) => `#${s.step} ${s.action} (${s.status})${s.detail ? `: ${s.detail.slice(0, 100)}` : ""}`)
      .join(" | ");

    const promptText = [
      "Evaluate whether the browser automation task truly achieved its goal.",
      `Goal: ${instruction ?? "Complete the requested browser workflow"}`,
      `Final URL: ${engineResponse.finalUrl ?? "unknown"}`,
      `Page Title: ${engineResponse.pageTitle ?? "unknown"}`,
      `Engine Summary: ${(engineResponse.summary ?? "").slice(0, 2000)}`,
      ...(engineResponse.data != null || extractionSchema
        ? [`Extracted Data: ${JSON.stringify(engineResponse.data ?? null).slice(0, 2000)}`]
        : []),
      ...(recentSteps ? [`Execution Steps: ${recentSteps.slice(0, 1500)}`] : []),
      `Page Text Snippet: ${(engineResponse.pageTextSnippet ?? "").slice(0, 1500)}`,
      'Respond strictly with JSON: {"passed": boolean, "confidence": number, "reason": string, "errorCode": string | null}',
    ].join("\n");

    const userContent = screenshotArtifact
      ? [
          { type: "text" as const, text: promptText },
          {
            type: "image" as const,
            imageBase64: screenshotArtifact.contentBase64,
            mimeType: screenshotArtifact.mimeType,
          },
        ]
      : promptText;

    try {
      const verifierMessages = [
        {
          role: "system" as const,
          content:
            "You are a strict QA verifier. Never assume success if the page shows errors, login walls, or missing target data.",
        },
        { role: "user" as const, content: userContent },
      ];
      let reply;
      try {
        reply = await client.chatCompletion(model, verifierMessages, {
          maxTokens: 8192,
          temperature: 0,
          responseFormatJson: true,
        });
      } catch (multimodalErr) {
        // Fallback to text-only verification if a text-only LLM rejects image_url inputs
        const msg = multimodalErr instanceof Error ? multimodalErr.message.toLowerCase() : "";
        const isMultimodalUnsupported =
          Array.isArray(userContent) &&
          (msg.includes("multimodal") ||
            msg.includes("image") ||
            msg.includes("vision") ||
            msg.includes("http 400"));
        if (!isMultimodalUnsupported) {
          throw multimodalErr;
        }
        reply = await client.chatCompletion(
          model,
          [verifierMessages[0]!, { role: "user", content: promptText }],
          { maxTokens: 8192, temperature: 0, responseFormatJson: true },
        );
      }

      const parsed = parseLlmVerificationJson(reply.content);
      if (!parsed || typeof parsed.passed !== "boolean") {
        if (input.strictVerification) {
          return {
            finalStatus: "failed",
            success: false,
            verification: {
              mode: verificationMode,
              passed: false,
              confidence: 0,
              degraded: true,
              reason: "LLM verifier returned malformed non-JSON output in strictVerification mode",
              checks: [
                ...ruleOutcome.checks,
                { name: "llm_verifier", passed: false, detail: "Malformed JSON response" },
              ],
            },
            error: {
              code: "TASK_GOAL_NOT_MET",
              message: "LLM verification returned malformed JSON under strictVerification",
              retryable: true,
            },
          };
        }
        return {
          finalStatus: "success",
          success: true,
          verification: {
            mode: verificationMode,
            passed: true,
            confidence: 0.7,
            degraded: true,
            reason: "Rule checks passed; LLM verifier returned non-JSON output (degraded fallback)",
            checks: [
              ...ruleOutcome.checks,
              { name: "llm_verifier", passed: true, detail: "Malformed JSON fallback" },
            ],
          },
          error: null,
        };
      }

      const confidence =
        typeof parsed.confidence === "number"
          ? Math.max(0, Math.min(1, parsed.confidence))
          : parsed.passed
            ? 0.9
            : 0.85;
      const reason = parsed.reason?.trim() || (parsed.passed ? "Goal verified by LLM" : "Goal not met");

      if (!parsed.passed) {
        const parsedCode = parsed.errorCode
          ? ErrorCodeSchema.safeParse(parsed.errorCode)
          : null;
        const code: ErrorCode = parsedCode?.success ? parsedCode.data : "TASK_GOAL_NOT_MET";
        const humanStatus =
          code === "LOGIN_EXPIRED" || code === "LOGIN_REQUIRED"
            ? "waiting_login"
            : code === "CAPTCHA_REQUIRED" || code === "MFA_REQUIRED"
              ? "waiting_verification"
              : null;

        return {
          finalStatus: humanStatus ?? "failed",
          success: false,
          humanReason:
            code === "LOGIN_EXPIRED"
              ? "login_expired"
              : code === "LOGIN_REQUIRED"
                ? "login_required"
                : code === "CAPTCHA_REQUIRED"
                  ? "captcha_required"
                  : code === "MFA_REQUIRED"
                    ? "mfa_required"
                    : null,
          verification: {
            mode: verificationMode,
            passed: false,
            confidence,
            reason,
            checks: [...ruleOutcome.checks, { name: "llm_verifier", passed: false, detail: reason }],
          },
          error: { code, message: reason, retryable: Boolean(humanStatus) },
        };
      }

      return {
        finalStatus: "success",
        success: true,
        verification: {
          mode: verificationMode,
          passed: true,
          confidence,
          reason,
          checks: [...ruleOutcome.checks, { name: "llm_verifier", passed: true, detail: reason }],
        },
        error: null,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      if (input.strictVerification) {
        return {
          finalStatus: "failed",
          success: false,
          verification: {
            mode: verificationMode,
            passed: false,
            confidence: 0,
            degraded: true,
            reason: `LLM verification failed under strictVerification: ${detail}`,
            checks: [
              ...ruleOutcome.checks,
              { name: "llm_verifier", passed: false, detail: `Strict failure: ${detail}` },
            ],
          },
          error: {
            code: "MODEL_ERROR",
            message: `LLM verification unavailable: ${detail}`,
            retryable: true,
          },
        };
      }
      // Degraded fallback when LLM provider is unreachable/errors during non-strict verification
      return {
        finalStatus: "success",
        success: true,
        verification: {
          mode: verificationMode,
          passed: true,
          confidence: 0.72,
          degraded: true,
          reason: `Rule verification passed; LLM verification degraded (${detail})`,
          checks: [
            ...ruleOutcome.checks,
            { name: "llm_verifier", passed: true, detail: `Degraded: ${detail}` },
          ],
        },
        error: null,
      };
    }
  }
}
