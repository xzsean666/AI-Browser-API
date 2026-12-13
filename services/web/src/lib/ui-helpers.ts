import type {
  ChromeControlMode,
  ChromeDto,
  CreateTaskInput,
  EngineMode,
  ModelDto,
  ModelProvider,
  ProfileDto,
  TaskStatus,
  UnifiedTaskResult,
  UpdateModelInput,
  VerificationMode,
} from "@ai-browser/contracts";

export const DEFAULT_ACTIONS_JSON = JSON.stringify(
  [
    { type: "goto", url: "https://example.com", waitUntil: "load" },
    { type: "snapshot", includeText: true },
    { type: "screenshot", fullPage: false },
  ],
  null,
  2,
);

export const NAV_ITEMS = [
  { href: "/", label: "Overview" },
  { href: "/chromes", label: "Chromes & GUI" },
  { href: "/profiles", label: "Profiles" },
  { href: "/tasks", label: "Tasks" },
  { href: "/schedules", label: "Schedules" },
  { href: "/templates", label: "Templates" },
  { href: "/models", label: "AI List / Keys" },
  { href: "/proxies", label: "Proxies" },
  { href: "/engines", label: "Engines" },
] as const;

export interface ProviderPreset {
  provider: ModelProvider;
  label: string;
  category: "official" | "custom";
  defaultBaseUrl: string;
  exampleModel: string;
  keyPlaceholder: string;
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    provider: "openai",
    label: "OpenAI (Official)",
    category: "official",
    defaultBaseUrl: "https://api.openai.com/v1",
    exampleModel: "gpt-4o-mini",
    keyPlaceholder: "sk-...",
  },
  {
    provider: "deepseek",
    label: "DeepSeek (Official)",
    category: "official",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    exampleModel: "deepseek-chat",
    keyPlaceholder: "sk-...",
  },
  {
    provider: "gemini",
    label: "Google Gemini (Official)",
    category: "official",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    exampleModel: "gemini-2.5-flash",
    keyPlaceholder: "AIza...",
  },
  {
    provider: "qwen",
    label: "Qwen / DashScope (Official)",
    category: "official",
    defaultBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    exampleModel: "qwen-plus",
    keyPlaceholder: "sk-...",
  },
  {
    provider: "nvidia",
    label: "NVIDIA NIM (Official)",
    category: "official",
    defaultBaseUrl: "https://integrate.api.nvidia.com/v1",
    exampleModel: "meta/llama-3.3-70b-instruct",
    keyPlaceholder: "nvapi-...",
  },
  {
    provider: "openai_compatible",
    label: "Custom / OpenAI-Compatible Endpoint",
    category: "custom",
    defaultBaseUrl: "",
    exampleModel: "your-model-id",
    keyPlaceholder: "sk-... or custom token",
  },
];

export function getProviderPreset(provider: ModelProvider): ProviderPreset {
  return PROVIDER_PRESETS.find((p) => p.provider === provider) ?? PROVIDER_PRESETS[PROVIDER_PRESETS.length - 1]!;
}

export function classifyModelEndpoint(model: Pick<ModelDto, "provider" | "baseUrl">): "official" | "custom" {
  if (model.provider === "openai_compatible") {
    return "custom";
  }
  const preset = getProviderPreset(model.provider);
  const normalizedBase = model.baseUrl?.trim().replace(/\/+$/, "") ?? "";
  if (normalizedBase && preset.defaultBaseUrl && normalizedBase !== preset.defaultBaseUrl) {
    return "custom";
  }
  return "official";
}

export function formatModelOptionLabel(
  model: Pick<ModelDto, "name" | "provider" | "modelName" | "keyFingerprint" | "apiKeyMasked">,
): string {
  const keyTag = model.keyFingerprint
    ? `Key #${model.keyFingerprint.slice(0, 6)}`
    : model.apiKeyMasked;
  return `${model.name} (${model.provider}/${model.modelName} · ${keyTag})`;
}

export function isTaskLiveStatus(status: TaskStatus): boolean {
  return (
    status === "queued" ||
    status === "running" ||
    status === "verifying" ||
    status === "waiting_login" ||
    status === "waiting_verification" ||
    status === "waiting_human"
  );
}

export function resolveAutoModelSummary(
  chromeId: string,
  chromes: ChromeDto[],
  profiles: ProfileDto[],
  models: ModelDto[],
): string {
  const chrome = chromes.find((c) => c.id === chromeId);
  const profile = chrome ? profiles.find((p) => p.id === chrome.profileId) : undefined;
  const profileModel = profile?.defaultModelId
    ? models.find((m) => m.id === profile.defaultModelId)
    : undefined;
  if (profileModel) {
    return `Auto (Profile Key: ${profileModel.name} — ${profileModel.provider}/${profileModel.modelName})`;
  }
  const globalDefault = models.find((m) => m.isDefault);
  if (globalDefault) {
    return `Auto (Global Default: ${globalDefault.name} — ${globalDefault.provider}/${globalDefault.modelName})`;
  }
  return "Auto (No AI Key configured yet)";
}

export function buildUpdateModelPayload(draft: {
  name: string;
  provider: ModelProvider;
  modelName: string;
  baseUrl: string;
  apiKey: string;
  notes?: string;
}): UpdateModelInput {
  return {
    name: draft.name.trim(),
    provider: draft.provider,
    modelName: draft.modelName.trim(),
    baseUrl: draft.baseUrl.trim() ? draft.baseUrl.trim() : null,
    ...(draft.notes !== undefined ? { notes: draft.notes.trim() || null } : {}),
    // Omit apiKey when left blank so the existing encrypted key is preserved
    ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
  };
}

export function describeControlMode(mode: ChromeControlMode): { label: string; badgeClass: string } {
  switch (mode) {
    case "idle":
      return { label: "Idle (Ready for AI tasks)", badgeClass: "ok" };
    case "ai_busy":
      return { label: "AI Busy (Locked)", badgeClass: "warn" };
    case "paused_waiting_human":
      return { label: "Paused Waiting Human", badgeClass: "warn" };
    case "human_takeover":
      return { label: "Human Takeover (AI Blocked)", badgeClass: "err" };
  }
}

export function describeTaskStatus(status: TaskStatus): { badgeClass: "ok" | "warn" | "err" | "accent"; pulse: boolean } {
  switch (status) {
    case "success":
      return { badgeClass: "ok", pulse: false };
    case "failed":
    case "timeout":
    case "cancelled":
      return { badgeClass: "err", pulse: false };
    case "running":
    case "verifying":
      return { badgeClass: "accent", pulse: true };
    case "queued":
    case "waiting_login":
    case "waiting_verification":
    case "waiting_human":
      return { badgeClass: "warn", pulse: status !== "queued" };
    default:
      return { badgeClass: "warn", pulse: false };
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.max(1, Math.round(kb))} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function formatShortTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace("T", " ").slice(0, 19);
}

export function toBffArtifactUrl(apiPath: string | null): string | null {
  if (!apiPath) return null;
  if (apiPath.startsWith("/api/v1/")) {
    return `/api/backend/${apiPath.slice("/api/v1/".length)}`;
  }
  return apiPath;
}

export function getHumanInterventionActions(status: TaskStatus): {
  showResume: boolean;
  showApproveReject: boolean;
} {
  return {
    showResume: status === "waiting_login" || status === "waiting_verification",
    showApproveReject: status === "waiting_human",
  };
}

export interface TaskPayloadDraft {
  chromeId: string;
  tabId?: string;
  tabStrategy?: "active" | "new" | "target";
  closeTabOnComplete?: boolean;
  mode: EngineMode;
  instruction: string;
  actionsJson: string;
  modelId: string;
  modelName?: string;
  engineId: string;
  priority?: number;
  idempotencyKey?: string;
  timeoutMs?: number;
  maxSteps?: number;
  verificationMode?: VerificationMode | "";
  strictVerification?: boolean;
  sensitiveActionsText?: string;
  webhookUrl?: string;
}

/** Shared builder for TaskSubmitForm and Chrome AI Operator (avoids duplicated validation). */
export function buildCreateTaskPayload(input: TaskPayloadDraft): CreateTaskInput {
  const cleanTabId = input.tabId?.trim();
  const strategy =
    input.tabStrategy ?? (cleanTabId ? ("target" as const) : ("active" as const));
  const sensitiveActions = (input.sensitiveActionsText ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const base = {
    chromeId: input.chromeId,
    ...(strategy === "target" && cleanTabId ? { tabId: cleanTabId } : {}),
    tabStrategy: strategy,
    ...(input.closeTabOnComplete !== undefined
      ? { closeTabOnComplete: input.closeTabOnComplete }
      : {}),
    mode: input.mode,
    ...(input.modelId ? { model: input.modelId } : {}),
    ...(input.modelName?.trim() ? { modelName: input.modelName.trim() } : {}),
    ...(input.engineId ? { engine: input.engineId } : {}),
    priority: Number.isFinite(input.priority) ? Number(input.priority) : 5,
    timeoutMs:
      input.timeoutMs && Number.isFinite(input.timeoutMs) ? Number(input.timeoutMs) : 120_000,
    maxSteps: input.maxSteps && Number.isFinite(input.maxSteps) ? Number(input.maxSteps) : 40,
    delayMs: 0,
    strictVerification: Boolean(input.strictVerification),
    ...(input.verificationMode ? { verificationMode: input.verificationMode } : {}),
    ...(sensitiveActions.length > 0 ? { sensitiveActions } : {}),
    ...(input.webhookUrl?.trim() ? { webhookUrl: input.webhookUrl.trim() } : {}),
    ...(input.idempotencyKey?.trim() ? { idempotencyKey: input.idempotencyKey.trim() } : {}),
  };

  if (input.mode === "natural") {
    return {
      ...base,
      instruction: input.instruction.trim(),
    };
  }

  const parsedActions = JSON.parse(input.actionsJson);
  if (!Array.isArray(parsedActions) || parsedActions.length === 0) {
    throw new Error("Actions JSON must be a non-empty array");
  }
  return {
    ...base,
    actions: parsedActions,
  };
}

/** Builds a copy-ready curl snippet reproducing a task via POST /api/v1/tasks (uses $API_TOKEN placeholder). */
export function buildTaskCurlCommand(
  result: Pick<
    UnifiedTaskResult,
    "chromeId" | "tabId" | "mode" | "engine" | "modelId" | "model" | "instruction" | "actions"
  >,
  apiBaseUrl = "http://localhost:3001",
): string {
  const payload: Record<string, unknown> = {
    chromeId: result.chromeId,
    ...(result.tabId ? { tabId: result.tabId, tabStrategy: "target" } : { tabStrategy: "active" }),
    mode: result.mode,
    engine: result.engine,
    ...(result.modelId ? { modelId: result.modelId } : {}),
    ...(result.model && result.model !== result.modelId ? { modelName: result.model } : {}),
  };

  if (result.mode === "natural") {
    payload.instruction = result.instruction ?? "Describe your browser task";
  } else {
    payload.actions = result.actions ?? JSON.parse(DEFAULT_ACTIONS_JSON);
  }

  const jsonBody = JSON.stringify(payload, null, 2).replace(/'/g, "'\\''");
  const cleanBase = apiBaseUrl.replace(/\/+$/, "");
  return [
    `curl -X POST '${cleanBase}/api/v1/tasks' \\`,
    `  -H "Authorization: Bearer $API_TOKEN" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '${jsonBody}'`,
  ].join("\n");
}
