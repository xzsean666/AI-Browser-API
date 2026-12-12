import { z } from "zod";

export const TaskStatusValues = [
  "queued",
  "running",
  "verifying",
  "success",
  "failed",
  "waiting_login",
  "waiting_verification",
  "waiting_human",
  "timeout",
  "cancelled",
] as const;

export const TaskStatusSchema = z.enum(TaskStatusValues);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TerminalTaskStatuses: ReadonlySet<TaskStatus> = new Set([
  "success",
  "failed",
  "timeout",
  "cancelled",
]);

export const WaitingTaskStatuses: ReadonlySet<TaskStatus> = new Set([
  "waiting_login",
  "waiting_verification",
  "waiting_human",
]);

export const ChromeStatusValues = [
  "created",
  "starting",
  "running",
  "stopping",
  "stopped",
  "error",
] as const;

export const ChromeStatusSchema = z.enum(ChromeStatusValues);
export type ChromeStatus = z.infer<typeof ChromeStatusSchema>;

export const ChromeControlModeValues = [
  "idle",
  "ai_busy",
  "paused_waiting_human",
  "human_takeover",
] as const;

export const ChromeControlModeSchema = z.enum(ChromeControlModeValues);
export type ChromeControlMode = z.infer<typeof ChromeControlModeSchema>;

export const ProfileStatusValues = ["ready", "bound", "error"] as const;
export const ProfileStatusSchema = z.enum(ProfileStatusValues);
export type ProfileStatus = z.infer<typeof ProfileStatusSchema>;

export const EngineModeValues = ["natural", "actions"] as const;
export const EngineModeSchema = z.enum(EngineModeValues);
export type EngineMode = z.infer<typeof EngineModeSchema>;

export const VerificationModeValues = ["rule", "llm", "hybrid"] as const;
export const VerificationModeSchema = z.enum(VerificationModeValues);
export type VerificationMode = z.infer<typeof VerificationModeSchema>;

export const ModelProviderValues = [
  "openai",
  "deepseek",
  "gemini",
  "qwen",
  "nvidia",
  "openai_compatible",
] as const;

export const ModelProviderSchema = z.enum(ModelProviderValues);
export type ModelProvider = z.infer<typeof ModelProviderSchema>;

export const TabStrategyValues = ["active", "new", "target"] as const;
export const TabStrategySchema = z.enum(TabStrategyValues);
export type TabStrategy = z.infer<typeof TabStrategySchema>;

export const ArtifactTypeValues = [
  "screenshot",
  "snapshot",
  "dom",
  "log",
  "other",
] as const;

export const ArtifactTypeSchema = z.enum(ArtifactTypeValues);
export type ArtifactType = z.infer<typeof ArtifactTypeSchema>;

export const HumanReasonValues = [
  "login_required",
  "login_expired",
  "captcha_required",
  "mfa_required",
  "sensitive_action",
  "human_requested",
] as const;

export const HumanReasonSchema = z.enum(HumanReasonValues);
export type HumanReason = z.infer<typeof HumanReasonSchema>;

export const EngineExecutionStatusValues = [
  "completed",
  "failed",
  "needs_human",
  "cancelled",
  "timeout",
] as const;

export const EngineExecutionStatusSchema = z.enum(EngineExecutionStatusValues);
export type EngineExecutionStatus = z.infer<typeof EngineExecutionStatusSchema>;

export const ErrorCodeValues = [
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
] as const;

export const ErrorCodeSchema = z.enum(ErrorCodeValues);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ActionTypeValues = [
  "goto",
  "click",
  "fill",
  "select",
  "press",
  "waitFor",
  "scroll",
  "extract",
  "snapshot",
  "screenshot",
] as const;

export const ActionTypeSchema = z.enum(ActionTypeValues);
export type ActionType = z.infer<typeof ActionTypeSchema>;
