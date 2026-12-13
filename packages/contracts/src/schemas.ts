import { z } from "zod";
import {
  ArtifactTypeSchema,
  ChromeControlModeSchema,
  ChromeStatusSchema,
  EngineExecutionStatusSchema,
  EngineModeSchema,
  ErrorCodeSchema,
  HumanReasonSchema,
  ModelProviderSchema,
  ProfileStatusSchema,
  TabStrategySchema,
  TaskStatusSchema,
  VerificationModeSchema,
} from "./enums";

/** Safe identifier rule used to prevent path traversal or Docker name injection. */
export const SafeIdentifierSchema = z
  .string()
  .regex(
    /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,62}$/,
    "Identifier must be 2-63 alphanumeric characters, underscores, or hyphens starting with alphanumeric",
  );

/** Validates a single-segment download filename (blocks traversal, hidden dotfiles, and control chars). */
export function parseSafeDownloadFilename(filename: string): string | null {
  const trimmed = filename.trim();
  if (
    !trimmed ||
    trimmed.length > 255 ||
    trimmed.startsWith(".") ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0") ||
    trimmed.includes("..")
  ) {
    return null;
  }
  return trimmed;
}

export const ApiErrorDetailSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string().min(1),
  details: z.record(z.unknown()).optional(),
  retryable: z.boolean().optional(),
});
export type ApiErrorDetail = z.infer<typeof ApiErrorDetailSchema>;

export const ApiErrorResponseSchema = z.object({
  error: ApiErrorDetailSchema,
  statusCode: z.number().int(),
  timestamp: z.string(),
  path: z.string().optional(),
  requestId: z.string().optional(),
});
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;

// ============================================================================
// Action DSL v1
// ============================================================================

export const GotoActionSchema = z.object({
  type: z.literal("goto"),
  url: z.string().url(),
  waitUntil: z.enum(["load", "domcontentloaded", "networkidle"]).optional(),
  timeoutMs: z.number().int().min(500).max(120000).optional(),
});

export const ClickActionSchema = z.object({
  type: z.literal("click"),
  selector: z.string().min(1),
  button: z.enum(["left", "right", "middle"]).optional(),
  clickCount: z.number().int().min(1).max(3).optional(),
  sensitive: z.boolean().optional(),
  description: z.string().max(200).optional(),
  timeoutMs: z.number().int().min(500).max(120000).optional(),
});

export const FillActionSchema = z.object({
  type: z.literal("fill"),
  selector: z.string().min(1),
  value: z.string(),
  clear: z.boolean().optional(),
  sensitive: z.boolean().optional(),
  description: z.string().max(200).optional(),
  timeoutMs: z.number().int().min(500).max(120000).optional(),
});

export const SelectActionSchema = z.object({
  type: z.literal("select"),
  selector: z.string().min(1),
  values: z.union([z.string(), z.array(z.string()).min(1)]),
  timeoutMs: z.number().int().min(500).max(120000).optional(),
});

export const PressActionSchema = z.object({
  type: z.literal("press"),
  selector: z.string().min(1).optional(),
  key: z.string().min(1),
  timeoutMs: z.number().int().min(500).max(120000).optional(),
});

const WaitForActionBaseSchema = z.object({
  type: z.literal("waitFor"),
  selector: z.string().min(1).optional(),
  state: z.enum(["attached", "detached", "visible", "hidden"]).optional(),
  durationMs: z.number().int().min(50).max(60000).optional(),
  timeoutMs: z.number().int().min(500).max(120000).optional(),
});

export const WaitForActionSchema = WaitForActionBaseSchema.superRefine((val, ctx) => {
  if (!val.selector && val.durationMs === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "waitFor requires either selector or durationMs",
    });
  }
});

export const ScrollActionSchema = z.object({
  type: z.literal("scroll"),
  selector: z.string().min(1).optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  direction: z.enum(["up", "down", "left", "right"]).optional(),
  amount: z.number().int().min(1).max(20000).optional(),
});

export const ExtractActionSchema = z.object({
  type: z.literal("extract"),
  selector: z.string().min(1).optional(),
  attribute: z.string().min(1).optional(),
  key: z.string().min(1).optional(),
  multiple: z.boolean().optional(),
});

export const SnapshotActionSchema = z.object({
  type: z.literal("snapshot"),
  fullPage: z.boolean().optional(),
  includeText: z.boolean().optional(),
  includeHtml: z.boolean().optional(),
  filename: z.string().min(1).max(120).optional(),
});

export const ScreenshotActionSchema = z.object({
  type: z.literal("screenshot"),
  fullPage: z.boolean().optional(),
  selector: z.string().min(1).optional(),
  filename: z.string().min(1).max(120).optional(),
});

const ActionDSLBaseSchema = z.discriminatedUnion("type", [
  GotoActionSchema,
  ClickActionSchema,
  FillActionSchema,
  SelectActionSchema,
  PressActionSchema,
  WaitForActionBaseSchema,
  ScrollActionSchema,
  ExtractActionSchema,
  SnapshotActionSchema,
  ScreenshotActionSchema,
]);

export const ActionDSLSchema = ActionDSLBaseSchema.superRefine((val, ctx) => {
  if (val.type === "waitFor" && !val.selector && val.durationMs === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "waitFor requires either selector or durationMs",
    });
  }
});
export type ActionDSL = z.infer<typeof ActionDSLSchema>;

export const ActionListSchema = z.array(ActionDSLSchema).min(1);

// ============================================================================
// Profile & Chrome & Tab DTOs
// ============================================================================

export const BrowserTypeSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9_-]{1,31}$/,
    "browserType must be 2-32 lowercase alphanumeric characters, underscores, or hyphens starting with alphanumeric",
  );
export type BrowserType = z.infer<typeof BrowserTypeSchema>;

export const CreateProfileSchema = z.object({
  id: SafeIdentifierSchema.optional(),
  name: z.string().trim().min(1).max(120),
  browserType: BrowserTypeSchema.optional(),
  defaultModelId: z.string().min(1).nullable().optional(),
  notes: z.string().max(1000).optional(),
});
export type CreateProfileInput = z.input<typeof CreateProfileSchema>;

export const UpdateProfileSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  defaultModelId: z.string().min(1).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});
export type UpdateProfileInput = z.input<typeof UpdateProfileSchema>;

export const ProfileDtoSchema = z.object({
  id: SafeIdentifierSchema,
  name: z.string(),
  browserType: BrowserTypeSchema.optional().default("chrome"),
  volumeName: z.string(),
  storagePath: z.string().optional(),
  boundChromeId: z.string().nullable(),
  defaultModelId: z.string().nullable().optional().default(null),
  status: ProfileStatusSchema,
  notes: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ProfileDto = z.infer<typeof ProfileDtoSchema>;

export const CreateChromeSchema = z
  .object({
    id: SafeIdentifierSchema.optional(),
    name: z.string().trim().min(1).max(120),
    browserType: BrowserTypeSchema.optional(),
    profileMode: z.enum(["new", "existing"]).default("new"),
    profileId: SafeIdentifierSchema.optional(),
    profileName: z.string().trim().min(1).max(120).optional(),
    autoStart: z.boolean().optional().default(true),
    autoRestartOnIdle: z.boolean().optional().default(false),
    proxyId: SafeIdentifierSchema.nullable().optional().default(null),
  })
  .superRefine((val, ctx) => {
    if (val.profileMode === "existing" && !val.profileId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["profileId"],
        message: "profileId is required when profileMode is 'existing'",
      });
    }
  });
export type CreateChromeInput = z.input<typeof CreateChromeSchema>;

export const UpdateChromeSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    autoRestartOnIdle: z.boolean().optional(),
    proxyId: SafeIdentifierSchema.nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (
      val.name === undefined &&
      val.autoRestartOnIdle === undefined &&
      val.proxyId === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "At least one field (name, autoRestartOnIdle, or proxyId) must be provided",
      });
    }
  });
export type UpdateChromeInput = z.input<typeof UpdateChromeSchema>;

export const ChromeDtoSchema = z.object({
  id: SafeIdentifierSchema,
  name: z.string(),
  browserType: BrowserTypeSchema.optional().default("chrome"),
  profileId: SafeIdentifierSchema,
  containerId: z.string().nullable().optional(),
  containerName: z.string(),
  status: ChromeStatusSchema,
  controlMode: ChromeControlModeSchema,
  autoRestartOnIdle: z.boolean().optional().default(false),
  proxyId: z.string().nullable().optional().default(null),
  proxyLabel: z.string().nullable().optional().default(null),
  cdpHost: z.string().nullable().optional(),
  cdpPort: z.number().int().nullable().optional(),
  vncPort: z.number().int().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ChromeDto = z.infer<typeof ChromeDtoSchema>;

export const TabDtoSchema = z.object({
  id: z.string(),
  targetId: z.string(),
  title: z.string(),
  url: z.string(),
  type: z.string(),
  active: z.boolean().optional(),
});
export type TabDto = z.infer<typeof TabDtoSchema>;

export const CreateTabSchema = z.object({
  url: z.string().url().optional(),
});
export type CreateTabInput = z.infer<typeof CreateTabSchema>;

export const ChromeWindowActionSchema = z.enum(["maximize", "restore", "minimize"]);
export type ChromeWindowAction = z.infer<typeof ChromeWindowActionSchema>;

export const ChromeWindowRequestSchema = z.object({
  action: ChromeWindowActionSchema.default("maximize"),
});
export type ChromeWindowRequest = z.input<typeof ChromeWindowRequestSchema>;

export const ChromeWindowResponseSchema = z.object({
  windowId: z.number().int(),
  windowState: z.string(),
});
export type ChromeWindowResponse = z.infer<typeof ChromeWindowResponseSchema>;

export const VncSessionResponseSchema = z.object({
  ticket: z.string().min(1),
  wsPath: z.string().min(1),
  expiresAt: z.string(),
});
export type VncSessionResponse = z.infer<typeof VncSessionResponseSchema>;

// ============================================================================
// Model & Engine DTOs
// ============================================================================

export const CreateModelSchema = z
  .object({
    id: SafeIdentifierSchema.optional(),
    name: z.string().trim().min(1).max(120),
    provider: ModelProviderSchema,
    modelName: z.string().trim().min(1).max(200),
    baseUrl: z.string().url().optional(),
    apiKey: z.string().min(1).optional(),
    sourceModelId: z.string().min(1).optional(),
    isDefault: z.boolean().optional().default(false),
    timeoutMs: z.number().int().min(1000).max(300000).optional().default(60000),
    notes: z.string().max(500).optional(),
  })
  .superRefine((val, ctx) => {
    if (!val.apiKey && !val.sourceModelId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["apiKey"],
        message: "Either apiKey or sourceModelId must be provided",
      });
    }
    if (val.provider === "openai_compatible" && !val.baseUrl && !val.sourceModelId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["baseUrl"],
        message: "baseUrl is required for provider 'openai_compatible'",
      });
    }
  });
export type CreateModelInput = z.input<typeof CreateModelSchema>;

export const UpdateModelSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  provider: ModelProviderSchema.optional(),
  modelName: z.string().trim().min(1).max(200).optional(),
  baseUrl: z.string().url().nullable().optional(),
  apiKey: z.string().min(1).optional(),
  isDefault: z.boolean().optional(),
  timeoutMs: z.number().int().min(1000).max(300000).optional(),
  notes: z.string().max(500).nullable().optional(),
});
export type UpdateModelInput = z.input<typeof UpdateModelSchema>;

export const SetDefaultModelSchema = z.object({
  modelId: z.string().min(1),
});
export type SetDefaultModelInput = z.infer<typeof SetDefaultModelSchema>;

export const ModelDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: ModelProviderSchema,
  modelName: z.string(),
  baseUrl: z.string().nullable(),
  apiKeyMasked: z.string(),
  keyFingerprint: z.string().nullable().optional(),
  isDefault: z.boolean(),
  timeoutMs: z.number().int(),
  notes: z.string().nullable().optional(),
  lastTestStatus: z.enum(["ok", "error"]).nullable().optional(),
  lastTestError: z.string().nullable().optional(),
  lastTestedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ModelDto = z.infer<typeof ModelDtoSchema>;

export const ModelTestResultSchema = z.object({
  modelId: z.string(),
  ok: z.boolean(),
  latencyMs: z.number().nonnegative(),
  message: z.string(),
  testedAt: z.string(),
});
export type ModelTestResult = z.infer<typeof ModelTestResultSchema>;

export const EngineHealthResponseSchema = z.object({
  engineId: z.string(),
  version: z.string(),
  status: z.enum(["ok", "degraded", "error"]),
  modes: z.array(EngineModeSchema).min(1),
  activeTasks: z.number().int().nonnegative(),
  maxConcurrency: z.number().int().positive(),
});
export type EngineHealthResponse = z.infer<typeof EngineHealthResponseSchema>;

export const EngineDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string().url(),
  modes: z.array(EngineModeSchema).min(1),
  isDefaultForModes: z.array(EngineModeSchema),
  status: z.enum(["healthy", "unhealthy", "unknown"]),
  version: z.string().nullable().optional(),
  activeTasks: z.number().int().nonnegative().optional(),
  maxConcurrency: z.number().int().positive().optional(),
  lastCheckedAt: z.string().nullable().optional(),
});
export type EngineDto = z.infer<typeof EngineDtoSchema>;

export const SetDefaultEngineSchema = z.object({
  engineId: z.string().min(1),
  mode: EngineModeSchema,
});
export type SetDefaultEngineInput = z.infer<typeof SetDefaultEngineSchema>;

// ============================================================================
// Full-Async Task DTOs
// ============================================================================

export const CreateTaskSchema = z
  .object({
    chromeId: z.string().min(1).optional(),
    profileId: SafeIdentifierSchema.optional(),
    tabId: z.string().min(1).optional(),
    tabStrategy: TabStrategySchema.optional().default("active"),
    closeTabOnComplete: z.boolean().optional(),
    mode: EngineModeSchema,
    instruction: z.string().optional(),
    actions: z.array(ActionDSLSchema).optional(),
    model: z.string().min(1).optional(),
    modelId: z.string().min(1).optional(),
    modelName: z.string().trim().min(1).max(200).optional(),
    engine: z.string().min(1).optional(),
    verificationMode: VerificationModeSchema.optional(),
    extractionSchema: z.record(z.unknown()).optional(),
    sensitiveActions: z.array(z.string().min(1)).optional(),
    timeoutMs: z.number().int().min(1000).max(1800000).optional().default(120000),
    maxSteps: z.number().int().min(1).max(200).optional().default(40),
    priority: z.number().int().min(0).max(100).optional().default(5),
    delayMs: z.number().int().min(0).max(86400000).optional().default(0),
    strictVerification: z.boolean().optional().default(false),
    idempotencyKey: z.string().trim().min(1).max(200).optional(),
    webhookUrl: z.string().url().optional(),
  })
  .superRefine((val, ctx) => {
    if (!val.chromeId && !val.profileId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["chromeId"],
        message: "Either chromeId or profileId is required",
      });
    }
    if (val.tabStrategy === "target" && !val.tabId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tabId"],
        message: "tabId is required when tabStrategy is 'target'",
      });
    }
    if (val.mode === "natural") {
      if (!val.instruction || val.instruction.trim().length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["instruction"],
          message: "instruction must be a non-empty string when mode is 'natural'",
        });
      }
    }
    if (val.mode === "actions") {
      if (!val.actions || val.actions.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["actions"],
          message: "actions must be a non-empty array when mode is 'actions'",
        });
      }
    }
  });
export type CreateTaskInput = z.infer<typeof CreateTaskSchema>;

export const TaskAcceptedResponseSchema = z.object({
  taskId: z.string(),
  status: z.literal("queued"),
  statusUrl: z.string(),
  resultUrl: z.string(),
  eventsUrl: z.string(),
  createdAt: z.string(),
});
export type TaskAcceptedResponse = z.infer<typeof TaskAcceptedResponseSchema>;

export const TaskStatusDtoSchema = z.object({
  taskId: z.string(),
  status: TaskStatusSchema,
  chromeId: z.string(),
  tabId: z.string().nullable(),
  mode: EngineModeSchema,
  engine: z.string(),
  model: z.string().nullable(),
  modelId: z.string().nullable().optional(),
  progress: z.number().min(0).max(100).optional(),
  currentStep: z.string().nullable().optional(),
  humanReason: HumanReasonSchema.nullable().optional(),
  createdAt: z.string(),
  startedAt: z.string().nullable().optional(),
  updatedAt: z.string(),
  completedAt: z.string().nullable().optional(),
});
export type TaskStatusDto = z.infer<typeof TaskStatusDtoSchema>;

export const TaskQueueStatsSchema = z.object({
  waiting: z.number().int().nonnegative(),
  active: z.number().int().nonnegative(),
  delayed: z.number().int().nonnegative(),
  completed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  pausedOrHuman: z.number().int().nonnegative().optional(),
});
export type TaskQueueStats = z.infer<typeof TaskQueueStatsSchema>;

export const VerificationCheckSchema = z.object({
  name: z.string(),
  passed: z.boolean(),
  detail: z.string().optional(),
});

export const VerificationResultSchema = z.object({
  mode: VerificationModeSchema,
  passed: z.boolean(),
  confidence: z.number().min(0).max(1),
  reason: z.string(),
  degraded: z.boolean().optional(),
  checks: z.array(VerificationCheckSchema),
});
export type VerificationResult = z.infer<typeof VerificationResultSchema>;

export const TaskArtifactRefSchema = z.object({
  id: z.string(),
  type: ArtifactTypeSchema,
  mimeType: z.string(),
  filename: z.string(),
  url: z.string(),
  sizeBytes: z.number().int().nonnegative().optional(),
});
export type TaskArtifactRef = z.infer<typeof TaskArtifactRefSchema>;

export const ExecutionLogEntrySchema = z.object({
  step: z.number().int().nonnegative(),
  timestamp: z.string(),
  action: z.string(),
  status: z.enum(["ok", "error", "paused", "skipped"]),
  detail: z.string().optional(),
  durationMs: z.number().nonnegative().optional(),
});
export type ExecutionLogEntry = z.infer<typeof ExecutionLogEntrySchema>;

export const UnifiedTaskResultSchema = z.object({
  taskId: z.string(),
  ready: z.boolean(),
  status: TaskStatusSchema,
  success: z.boolean(),
  chromeId: z.string(),
  tabId: z.string().nullable(),
  mode: EngineModeSchema,
  instruction: z.string().nullable().optional(),
  actions: z.array(ActionDSLSchema).nullable().optional(),
  model: z.string().nullable(),
  modelId: z.string().nullable().optional(),
  engine: z.string(),
  progress: z.number().min(0).max(100).optional(),
  currentStep: z.string().nullable().optional(),
  summary: z.string().nullable(),
  data: z.union([z.record(z.unknown()), z.array(z.unknown()), z.string()]).nullable(),
  verification: VerificationResultSchema.nullable(),
  error: ApiErrorDetailSchema.nullable(),
  screenshot: z.string().nullable(),
  artifacts: z.array(TaskArtifactRefSchema),
  executionLog: z.array(ExecutionLogEntrySchema),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
});
export type UnifiedTaskResult = z.infer<typeof UnifiedTaskResultSchema>;

export const TaskDecisionRequestSchema = z.object({
  note: z.string().max(500).optional(),
});
export type TaskDecisionRequest = z.infer<typeof TaskDecisionRequestSchema>;

// ============================================================================
// Stateless Engine Adapter Contract
// ============================================================================

export const EngineModelPayloadSchema = z.object({
  id: z.string(),
  provider: ModelProviderSchema,
  modelName: z.string(),
  baseUrl: z.string().url().nullable().optional(),
  apiKey: z.string().min(1),
  timeoutMs: z.number().int().positive().optional(),
});
export type EngineModelPayload = z.infer<typeof EngineModelPayloadSchema>;

export const ResumeContextSchema = z.object({
  humanNote: z.string().nullable().optional(),
  approved: z.boolean().optional(),
  pausedAtStep: z.number().int().positive().nullable().optional(),
  finalUrl: z.string().nullable().optional(),
});
export type ResumeContext = z.infer<typeof ResumeContextSchema>;

export const EngineExecuteRequestSchema = z.object({
  taskId: z.string().min(1),
  mode: EngineModeSchema,
  cdpWsUrl: z.string().min(1),
  targetId: z.string().nullable().optional(),
  tabStrategy: TabStrategySchema.default("active"),
  closeTabOnComplete: z.boolean().optional(),
  instruction: z.string().nullable().optional(),
  actions: z.array(ActionDSLSchema).nullable().optional(),
  extractionSchema: z.record(z.unknown()).nullable().optional(),
  sensitiveActions: z.array(z.string()).optional(),
  resumeContext: ResumeContextSchema.nullable().optional(),
  model: EngineModelPayloadSchema.nullable().optional(),
  limits: z.object({
    timeoutMs: z.number().int().positive(),
    maxSteps: z.number().int().positive(),
  }),
});
export type EngineExecuteRequest = z.infer<typeof EngineExecuteRequestSchema>;

export const InlineArtifactSchema = z.object({
  type: ArtifactTypeSchema,
  mimeType: z.string().min(1),
  filename: z.string().min(1),
  contentBase64: z.string(),
});
export type InlineArtifact = z.infer<typeof InlineArtifactSchema>;

export const EngineExecuteResponseSchema = z.object({
  taskId: z.string().min(1),
  executionStatus: EngineExecutionStatusSchema,
  humanReason: HumanReasonSchema.nullable().optional(),
  errorCode: ErrorCodeSchema.nullable().optional(),
  errorMessage: z.string().nullable().optional(),
  targetId: z.string().nullable().optional(),
  finalUrl: z.string().nullable().optional(),
  pageTitle: z.string().nullable().optional(),
  httpStatus: z.number().int().nullable().optional(),
  pageTextSnippet: z.string().nullable().optional(),
  summary: z.string().nullable().optional(),
  data: z.union([z.record(z.unknown()), z.array(z.unknown()), z.string()]).nullable().optional(),
  artifacts: z.array(InlineArtifactSchema).default([]),
  executionLog: z.array(ExecutionLogEntrySchema).default([]),
});
export type EngineExecuteResponse = z.infer<typeof EngineExecuteResponseSchema>;

export const EngineProgressResponseSchema = z.object({
  taskId: z.string().min(1),
  running: z.boolean(),
  step: z.number().int().nonnegative(),
  maxSteps: z.number().int().positive().nullable().optional(),
  action: z.string().nullable().optional(),
  detail: z.string().nullable().optional(),
  logs: z.array(ExecutionLogEntrySchema).optional(),
  updatedAt: z.string(),
});
export type EngineProgressResponse = z.infer<typeof EngineProgressResponseSchema>;

// ============================================================================
// Prompt Quick Templates & Chrome Downloads DTOs
// ============================================================================

export const TEMPLATE_VARIABLE_PATTERN = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

/** Extracts unique placeholder variable names (e.g. `{{url}}`) in declaration order. */
export function extractTemplateVariables(sources: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const src of sources) {
    if (!src) continue;
    for (const match of src.matchAll(TEMPLATE_VARIABLE_PATTERN)) {
      const name = match[1]?.trim();
      if (name && !seen.has(name)) {
        seen.add(name);
        ordered.push(name);
      }
    }
  }
  return ordered;
}

/** Pure text substitution for `{{var}}` placeholders; leaves unmatched tokens or uses fallback. */
export function renderPromptTemplate(
  templateText: string,
  variables: Record<string, string> = {},
  defaults: Record<string, string> = {},
): string {
  return templateText.replace(TEMPLATE_VARIABLE_PATTERN, (fullMatch, rawName: string) => {
    const key = rawName.trim();
    if (key in variables && variables[key] !== undefined && variables[key] !== "") {
      return variables[key]!;
    }
    if (key in defaults && defaults[key] !== undefined && defaults[key] !== "") {
      return defaults[key]!;
    }
    return fullMatch;
  });
}

/** Recursively substitutes `{{var}}` placeholders inside Action DSL string values. */
export function renderActionTemplates(
  actions: ActionDSL[],
  variables: Record<string, string> = {},
  defaults: Record<string, string> = {},
): ActionDSL[] {
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") {
      return renderPromptTemplate(value, variables, defaults);
    }
    if (Array.isArray(value)) {
      return value.map(walk);
    }
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        out[k] = walk(v);
      }
      return out;
    }
    return value;
  };
  return actions.map((item) => walk(item) as ActionDSL);
}

export const CreatePromptTemplateSchema = z
  .object({
    id: SafeIdentifierSchema.optional(),
    name: z.string().trim().min(1).max(120),
    category: z.string().trim().min(1).max(60).optional().default("general"),
    description: z.string().max(400).optional(),
    mode: EngineModeSchema,
    instruction: z.string().optional(),
    actionsJson: z.string().optional(),
    defaultVariables: z.record(z.string()).optional().default({}),
    sensitiveActions: z.array(z.string().min(1)).optional().default([]),
    verificationMode: VerificationModeSchema.optional(),
  })
  .superRefine((val, ctx) => {
    if (val.mode === "natural" && (!val.instruction || val.instruction.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["instruction"],
        message: "instruction is required when template mode is 'natural'",
      });
    }
    if (val.mode === "actions" && (!val.actionsJson || val.actionsJson.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["actionsJson"],
        message: "actionsJson is required when template mode is 'actions'",
      });
    }
  });
export type CreatePromptTemplateInput = z.input<typeof CreatePromptTemplateSchema>;

export const UpdatePromptTemplateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  category: z.string().trim().min(1).max(60).optional(),
  description: z.string().max(400).nullable().optional(),
  mode: EngineModeSchema.optional(),
  instruction: z.string().nullable().optional(),
  actionsJson: z.string().nullable().optional(),
  defaultVariables: z.record(z.string()).optional(),
  sensitiveActions: z.array(z.string().min(1)).optional(),
  verificationMode: VerificationModeSchema.nullable().optional(),
});
export type UpdatePromptTemplateInput = z.input<typeof UpdatePromptTemplateSchema>;

export const PromptTemplateDtoSchema = z.object({
  id: SafeIdentifierSchema,
  name: z.string(),
  category: z.string(),
  description: z.string().nullable(),
  mode: EngineModeSchema,
  instruction: z.string().nullable(),
  actionsJson: z.string().nullable(),
  variables: z.array(z.string()),
  defaultVariables: z.record(z.string()),
  sensitiveActions: z.array(z.string()),
  verificationMode: VerificationModeSchema.nullable(),
  builtin: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PromptTemplateDto = z.infer<typeof PromptTemplateDtoSchema>;

export const RenderPromptTemplateSchema = z.object({
  variables: z.record(z.string()).optional().default({}),
});
export type RenderPromptTemplateInput = z.input<typeof RenderPromptTemplateSchema>;

export const RenderedPromptTemplateSchema = z.object({
  templateId: z.string(),
  mode: EngineModeSchema,
  instruction: z.string().nullable(),
  actions: z.array(ActionDSLSchema).nullable(),
  unresolvedVariables: z.array(z.string()),
  sensitiveActions: z.array(z.string()),
  verificationMode: VerificationModeSchema.nullable(),
});
export type RenderedPromptTemplate = z.infer<typeof RenderedPromptTemplateSchema>;

export const ChromeDownloadFileSchema = z.object({
  filename: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  modifiedAt: z.string(),
  downloadUrl: z.string(),
});
export type ChromeDownloadFile = z.infer<typeof ChromeDownloadFileSchema>;

// ============================================================================
// Task Lifecycle History, Cleanup & Audit Log DTOs
// ============================================================================

export const TaskEventDtoSchema = z.object({
  id: z.string(),
  taskId: z.string(),
  eventType: z.string(),
  status: TaskStatusSchema,
  message: z.string(),
  payload: z.record(z.unknown()).optional(),
  createdAt: z.string(),
});
export type TaskEventDto = z.infer<typeof TaskEventDtoSchema>;

export const AuditLogDtoSchema = z.object({
  id: z.string(),
  actor: z.string(),
  action: z.string(),
  targetId: z.string().nullable(),
  detail: z.record(z.unknown()),
  createdAt: z.string(),
});
export type AuditLogDto = z.infer<typeof AuditLogDtoSchema>;

export const CleanupTasksSchema = z.object({
  olderThanDays: z.number().min(0).max(365).optional().default(7),
});
export type CleanupTasksInput = z.input<typeof CleanupTasksSchema>;

export const CleanupTasksResponseSchema = z.object({
  deletedCount: z.number().int().nonnegative(),
  olderThanDays: z.number().nonnegative(),
});
export type CleanupTasksResponse = z.infer<typeof CleanupTasksResponseSchema>;

// ============================================================================
// Scheduled Tasks DTOs (Recurring Profile + AI Automation)
// ============================================================================

export const ScheduleTypeSchema = z.enum(["interval", "cron"]);
export type ScheduleType = z.infer<typeof ScheduleTypeSchema>;

function validateCronFields(cron: string | undefined): boolean {
  if (!cron) return false;
  return cron.trim().split(/\s+/).length === 5;
}

export const CreateScheduledTaskSchema = z
  .object({
    id: SafeIdentifierSchema.optional(),
    name: z.string().trim().min(1).max(120),
    profileId: SafeIdentifierSchema,
    model: z.string().min(1).optional(),
    modelId: z.string().min(1).optional(),
    modelName: z.string().trim().min(1).max(200).optional(),
    mode: EngineModeSchema,
    instruction: z.string().optional(),
    actions: z.array(ActionDSLSchema).optional(),
    engine: z.string().min(1).optional(),
    verificationMode: VerificationModeSchema.optional(),
    sensitiveActions: z.array(z.string().min(1)).optional().default([]),
    timeoutMs: z.number().int().min(1000).max(1800000).optional().default(120000),
    maxSteps: z.number().int().min(1).max(200).optional().default(40),
    strictVerification: z.boolean().optional().default(false),
    webhookUrl: z.string().url().optional(),
    scheduleType: ScheduleTypeSchema,
    everyMinutes: z.number().int().min(1).max(10080).optional(),
    cron: z.string().trim().min(5).max(100).optional(),
    enabled: z.boolean().optional().default(true),
    autoStartChrome: z.boolean().optional().default(false),
  })
  .superRefine((val, ctx) => {
    if (val.mode === "natural" && (!val.instruction || val.instruction.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["instruction"],
        message: "instruction is required when mode is 'natural'",
      });
    }
    if (val.mode === "actions" && (!val.actions || val.actions.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["actions"],
        message: "actions must be a non-empty array when mode is 'actions'",
      });
    }
    if (val.scheduleType === "interval" && (!val.everyMinutes || val.everyMinutes < 1)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["everyMinutes"],
        message: "everyMinutes is required when scheduleType is 'interval'",
      });
    }
    if (val.scheduleType === "cron" && !validateCronFields(val.cron)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["cron"],
        message: "cron must be a valid 5-field cron expression (e.g. '0 9 * * *')",
      });
    }
  });
export type CreateScheduledTaskInput = z.input<typeof CreateScheduledTaskSchema>;

export const UpdateScheduledTaskSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    profileId: SafeIdentifierSchema.optional(),
    modelId: z.string().min(1).nullable().optional(),
    modelName: z.string().trim().min(1).max(200).nullable().optional(),
    mode: EngineModeSchema.optional(),
    instruction: z.string().nullable().optional(),
    actions: z.array(ActionDSLSchema).nullable().optional(),
    engine: z.string().min(1).nullable().optional(),
    verificationMode: VerificationModeSchema.nullable().optional(),
    sensitiveActions: z.array(z.string().min(1)).optional(),
    timeoutMs: z.number().int().min(1000).max(1800000).optional(),
    maxSteps: z.number().int().min(1).max(200).optional(),
    strictVerification: z.boolean().optional(),
    webhookUrl: z.string().url().nullable().optional(),
    scheduleType: ScheduleTypeSchema.optional(),
    everyMinutes: z.number().int().min(1).max(10080).nullable().optional(),
    cron: z.string().trim().min(5).max(100).nullable().optional(),
    enabled: z.boolean().optional(),
    autoStartChrome: z.boolean().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.scheduleType === "interval" && val.everyMinutes !== undefined && !val.everyMinutes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["everyMinutes"],
        message: "everyMinutes is required when scheduleType is 'interval'",
      });
    }
    if (val.scheduleType === "cron" && val.cron !== undefined && !validateCronFields(val.cron ?? undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["cron"],
        message: "cron must be a valid 5-field cron expression",
      });
    }
  });
export type UpdateScheduledTaskInput = z.input<typeof UpdateScheduledTaskSchema>;

export const ScheduledTaskDtoSchema = z.object({
  id: SafeIdentifierSchema,
  name: z.string(),
  profileId: SafeIdentifierSchema,
  modelId: z.string().nullable(),
  modelName: z.string().nullable(),
  mode: EngineModeSchema,
  instruction: z.string().nullable(),
  actions: z.array(ActionDSLSchema).nullable(),
  engine: z.string().nullable(),
  verificationMode: VerificationModeSchema.nullable(),
  sensitiveActions: z.array(z.string()),
  timeoutMs: z.number().int(),
  maxSteps: z.number().int(),
  strictVerification: z.boolean(),
  webhookUrl: z.string().nullable(),
  scheduleType: ScheduleTypeSchema,
  everyMinutes: z.number().int().nullable(),
  cron: z.string().nullable(),
  enabled: z.boolean(),
  autoStartChrome: z.boolean(),
  lastRunAt: z.string().nullable(),
  lastTaskId: z.string().nullable(),
  lastError: z.string().nullable(),
  nextRunAt: z.string().nullable(),
  runCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ScheduledTaskDto = z.infer<typeof ScheduledTaskDtoSchema>;

// ============================================================================
// Outbound Proxy DTOs & Helpers
// ============================================================================

export const ProxyModeValues = ["local_port", "custom_url"] as const;
export const ProxyModeSchema = z.enum(ProxyModeValues);
export type ProxyMode = z.infer<typeof ProxyModeSchema>;

export const ProxyProtocolValues = ["http", "https", "socks5"] as const;
export const ProxyProtocolSchema = z.enum(ProxyProtocolValues);
export type ProxyProtocol = z.infer<typeof ProxyProtocolSchema>;

export const DEFAULT_PROXY_HOST = "host.docker.internal";
export const DEFAULT_PROXY_BYPASS = "localhost,127.0.0.1,::1";

const PROXY_URL_RE = /^(http|https|socks5|socks4):\/\/(?:([^:@\s/]+)(?::([^@\s/]*))?@)?(\[[^\]]+\]|[^:/\s]+)(?::(\d{1,5}))?(\/.*)?$/i;

export function parseProxyUrlParts(rawUrl: string): {
  protocol: ProxyProtocol;
  host: string;
  port: number;
  hasCredentials: boolean;
} | null {
  const match = PROXY_URL_RE.exec(rawUrl.trim());
  if (!match) return null;
  const protoRaw = (match[1] ?? "").toLowerCase();
  const protocol: ProxyProtocol =
    protoRaw === "https" ? "https" : protoRaw === "socks5" || protoRaw === "socks4" ? "socks5" : "http";
  const host = match[4] ?? "";
  if (!host) return null;
  const port = match[5]
    ? Number(match[5])
    : protocol === "https"
      ? 443
      : protocol === "socks5"
        ? 1080
        : 80;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return {
    protocol,
    host,
    port,
    hasCredentials: Boolean(match[2] || match[3]),
  };
}

export function isSupportedProxyUrl(rawUrl: string): boolean {
  return parseProxyUrlParts(rawUrl) !== null;
}

export function buildLocalProxyUrl(
  protocol: ProxyProtocol,
  port: number,
  host = DEFAULT_PROXY_HOST,
): string {
  const cleanHost = host.trim() || DEFAULT_PROXY_HOST;
  return `${protocol}://${cleanHost}:${port}`;
}

export function maskProxyUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  const match = PROXY_URL_RE.exec(trimmed);
  if (!match) return rawUrl;
  const [, proto, user, pass, host, port, pathSuffix] = match;
  const maskedUser = user ? (user.length > 2 ? `${user.slice(0, 2)}**` : "**") : "";
  const auth = user || pass ? `${maskedUser}${pass !== undefined ? ":****" : ""}@` : "";
  const portPart = port ? `:${port}` : "";
  return `${(proto ?? "http").toLowerCase()}://${auth}${host}${portPart}${pathSuffix ?? ""}`;
}

const NO_NEWLINES_RE = /^[^\r\n]+$/;

export const CreateProxySchema = z
  .object({
    id: SafeIdentifierSchema.optional(),
    name: z.string().trim().min(1).max(120).optional(),
    mode: ProxyModeSchema.optional().default("local_port"),
    protocol: ProxyProtocolSchema.optional().default("http"),
    host: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .regex(/^\S+$/, "host must not contain whitespace")
      .optional()
      .default(DEFAULT_PROXY_HOST),
    port: z.number().int().min(1).max(65535).optional(),
    url: z.string().trim().max(500).regex(NO_NEWLINES_RE, "url must not contain newlines").optional(),
    bypass: z
      .string()
      .trim()
      .max(1000)
      .regex(/^[^\r\n]*$/, "bypass must not contain newlines")
      .optional()
      .default(DEFAULT_PROXY_BYPASS),
    notes: z.string().max(500).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.mode === "local_port") {
      if (!val.port || !Number.isInteger(val.port) || val.port < 1 || val.port > 65535) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["port"],
          message: "port (1-65535) is required when mode is 'local_port'",
        });
      }
    } else if (!val.url || !isSupportedProxyUrl(val.url)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["url"],
        message: "Valid proxy URL (http://, https://, or socks5://) is required for 'custom_url'",
      });
    }
  });
export type CreateProxyInput = z.input<typeof CreateProxySchema>;

export const UpdateProxySchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    protocol: ProxyProtocolSchema.optional(),
    host: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .regex(/^\S+$/, "host must not contain whitespace")
      .optional(),
    port: z.number().int().min(1).max(65535).optional(),
    url: z.string().trim().max(500).regex(NO_NEWLINES_RE, "url must not contain newlines").optional(),
    bypass: z
      .string()
      .trim()
      .max(1000)
      .regex(/^[^\r\n]*$/, "bypass must not contain newlines")
      .optional(),
    notes: z.string().max(500).nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.url !== undefined && val.url.length > 0 && !isSupportedProxyUrl(val.url)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["url"],
        message: "Proxy URL must use http://, https://, or socks5://",
      });
    }
  });
export type UpdateProxyInput = z.input<typeof UpdateProxySchema>;

export const ProxyDtoSchema = z.object({
  id: SafeIdentifierSchema,
  name: z.string(),
  mode: ProxyModeSchema,
  protocol: ProxyProtocolSchema,
  host: z.string(),
  port: z.number().int().min(1).max(65535),
  urlMasked: z.string(),
  bypass: z.string(),
  notes: z.string().nullable().optional(),
  lastTestStatus: z.enum(["ok", "error"]).nullable().optional(),
  lastTestMessage: z.string().nullable().optional(),
  lastTestedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ProxyDto = z.infer<typeof ProxyDtoSchema>;

export const ProxyTestResultSchema = z.object({
  proxyId: z.string().optional(),
  ok: z.boolean(),
  host: z.string(),
  port: z.number().int(),
  latencyMs: z.number().nonnegative(),
  message: z.string(),
  testedAt: z.string(),
});
export type ProxyTestResult = z.infer<typeof ProxyTestResultSchema>;
