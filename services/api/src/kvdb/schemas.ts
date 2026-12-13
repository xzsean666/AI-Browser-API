import type { MultiKeySchema } from "kvdb-sdk";
import type {
  ApiErrorDetail,
  ChromeControlMode,
  ChromeStatus,
  EngineMode,
  ExecutionLogEntry,
  HumanReason,
  ModelProvider,
  ProfileStatus,
  ProxyMode,
  ProxyProtocol,
  ScheduleType,
  TabStrategy,
  TaskArtifactRef,
  TaskStatus,
  VerificationMode,
  VerificationResult,
  ActionDSL,
} from "@ai-browser/contracts";

// ============================================================================
// Profiles Table
// ============================================================================

export interface ProfileRecordValue {
  id: string;
  name: string;
  browserType?: string;
  volumeName: string;
  storagePath?: string;
  boundChromeId: string | null;
  defaultModelId?: string | null;
  status: ProfileStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileRecordKeys extends Record<string, unknown> {
  name: string;
  volumeName: string;
  boundChromeId?: string | null;
  status: string;
  createdAtMs: number;
}

export const PROFILES_SCHEMA: MultiKeySchema<ProfileRecordKeys> = {
  primaryKey: { name: "id", type: "string" },
  keys: {
    name: { type: "string", index: true },
    volumeName: { type: "string", index: { unique: true } },
    boundChromeId: { type: "string", nullable: true, index: true },
    status: { type: "string", default: "ready", index: true },
    createdAtMs: { type: "integer", index: true },
  },
};

// ============================================================================
// Chromes Table
// ============================================================================

export interface ChromeRecordValue {
  id: string;
  name: string;
  browserType?: string;
  profileId: string;
  containerId: string | null;
  containerName: string;
  status: ChromeStatus;
  controlMode: ChromeControlMode;
  autoRestartOnIdle?: boolean;
  proxyId?: string | null;
  cdpHost: string | null;
  cdpPort: number | null;
  vncPort: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChromeRecordKeys extends Record<string, unknown> {
  name: string;
  profileId: string;
  containerName: string;
  status: string;
  controlMode: string;
  createdAtMs: number;
}

export const CHROMES_SCHEMA: MultiKeySchema<ChromeRecordKeys> = {
  primaryKey: { name: "id", type: "string" },
  keys: {
    name: { type: "string", index: true },
    profileId: { type: "string", index: { unique: true } },
    containerName: { type: "string", index: { unique: true } },
    status: { type: "string", index: true },
    controlMode: { type: "string", default: "idle", index: true },
    createdAtMs: { type: "integer", index: true },
  },
};

// ============================================================================
// Models Table
// ============================================================================

export interface ModelRecordValue {
  id: string;
  name: string;
  provider: ModelProvider;
  modelName: string;
  baseUrl: string | null;
  apiKeyEncrypted: string;
  apiKeyIv: string;
  apiKeyTag: string;
  apiKeyMasked: string;
  keyFingerprint?: string | null;
  isDefault: boolean;
  timeoutMs: number;
  notes?: string | null;
  lastTestStatus: "ok" | "error" | null;
  lastTestError: string | null;
  lastTestedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ModelRecordKeys extends Record<string, unknown> {
  name: string;
  provider: string;
  isDefault: boolean;
  createdAtMs: number;
}

export const MODELS_SCHEMA: MultiKeySchema<ModelRecordKeys> = {
  primaryKey: { name: "id", type: "string" },
  keys: {
    name: { type: "string", index: { unique: true } },
    provider: { type: "string", index: true },
    isDefault: { type: "boolean", default: false, index: true },
    createdAtMs: { type: "integer", index: true },
  },
};

// ============================================================================
// Engines Table
// ============================================================================

export interface EngineRecordValue {
  id: string;
  name: string;
  url: string;
  modes: EngineMode[];
  isDefaultForModes: EngineMode[];
  status: "healthy" | "unhealthy" | "unknown";
  version: string | null;
  activeTasks: number;
  maxConcurrency: number;
  enabled: boolean;
  lastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EngineRecordKeys extends Record<string, unknown> {
  status: string;
  supportsNatural: boolean;
  supportsActions: boolean;
  defaultForNatural: boolean;
  defaultForActions: boolean;
  updatedAtMs: number;
}

export const ENGINES_SCHEMA: MultiKeySchema<EngineRecordKeys> = {
  primaryKey: { name: "id", type: "string" },
  keys: {
    status: { type: "string", default: "unknown", index: true },
    supportsNatural: { type: "boolean", default: false, index: true },
    supportsActions: { type: "boolean", default: false, index: true },
    defaultForNatural: { type: "boolean", default: false, index: true },
    defaultForActions: { type: "boolean", default: false, index: true },
    updatedAtMs: { type: "integer", index: true },
  },
};

// ============================================================================
// Tasks Table
// ============================================================================

export interface TaskRecordValue {
  taskId: string;
  status: TaskStatus;
  chromeId: string;
  tabId: string | null;
  tabStrategy: TabStrategy;
  closeTabOnComplete?: boolean;
  mode: EngineMode;
  instruction: string | null;
  actions: ActionDSL[] | null;
  engineId: string;
  modelId: string | null;
  modelName: string | null;
  verificationMode: VerificationMode;
  extractionSchema: Record<string, unknown> | null;
  sensitiveActions: string[];
  timeoutMs: number;
  maxSteps: number;
  priority: number;
  delayMs: number;
  strictVerification?: boolean;
  idempotencyKey: string | null;
  webhookUrl: string | null;
  progress: number;
  currentStep: string | null;
  humanReason: HumanReason | null;
  humanNote: string | null;
  resumeHint: Record<string, unknown> | null;
  summary: string | null;
  data: Record<string, unknown> | unknown[] | string | null;
  verification: VerificationResult | null;
  error: ApiErrorDetail | null;
  screenshot: string | null;
  artifacts: TaskArtifactRef[];
  executionLog: ExecutionLogEntry[];
  createdAt: string;
  startedAt: string | null;
  updatedAt: string;
  completedAt: string | null;
}

export interface TaskRecordKeys extends Record<string, unknown> {
  chromeId: string;
  status: string;
  mode: string;
  engineId: string;
  modelId?: string | null;
  idempotencyKey?: string | null;
  createdAtMs: number;
}

export const TASKS_SCHEMA: MultiKeySchema<TaskRecordKeys> = {
  primaryKey: { name: "id", type: "string" },
  keys: {
    chromeId: { type: "string", index: true },
    status: { type: "string", index: true },
    mode: { type: "string", index: true },
    engineId: { type: "string", index: true },
    modelId: { type: "string", nullable: true },
    idempotencyKey: { type: "string", nullable: true, index: { unique: true } },
    createdAtMs: { type: "integer", index: true },
  },
  indexes: [
    { name: "idx_tasks_chrome_status", keys: ["chromeId", "status"] },
    { name: "idx_tasks_status_created", keys: ["status", "createdAtMs"] },
  ],
};

// ============================================================================
// High-Throughput Event & Audit Tables (autoBatch: true)
// ============================================================================

export interface TaskEventValue {
  id: string;
  taskId: string;
  eventType: string;
  status: TaskStatus;
  message: string;
  payload?: Record<string, unknown>;
  createdAt: string;
}

export interface TaskEventKeys extends Record<string, unknown> {
  taskId: string;
  eventType: string;
  createdAtMs: number;
}

export const TASK_EVENTS_SCHEMA: MultiKeySchema<TaskEventKeys> = {
  primaryKey: { name: "id", type: "string" },
  keys: {
    taskId: { type: "string", index: true },
    eventType: { type: "string", index: true },
    createdAtMs: { type: "integer", index: true },
  },
  indexes: [{ name: "idx_task_events_task_ts", keys: ["taskId", "createdAtMs"] }],
};

export interface AuditLogValue {
  id: string;
  actor: string;
  action: string;
  targetId: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

export interface AuditLogKeys extends Record<string, unknown> {
  actor: string;
  action: string;
  targetId?: string | null;
  createdAtMs: number;
}

export const AUDIT_LOGS_SCHEMA: MultiKeySchema<AuditLogKeys> = {
  primaryKey: { name: "id", type: "string" },
  keys: {
    actor: { type: "string", index: true },
    action: { type: "string", index: true },
    targetId: { type: "string", nullable: true, index: true },
    createdAtMs: { type: "integer", index: true },
  },
};

// ============================================================================
// Artifact Metadata & VNC Tickets
// ============================================================================

export interface ArtifactMetaValue {
  id: string;
  taskId: string;
  type: "screenshot" | "snapshot" | "dom" | "log" | "other";
  mimeType: string;
  filename: string;
  sizeBytes: number;
  blobKey: string;
  createdAt: string;
}

export interface ArtifactMetaKeys extends Record<string, unknown> {
  taskId: string;
  type: string;
  createdAtMs: number;
}

export const ARTIFACT_META_SCHEMA: MultiKeySchema<ArtifactMetaKeys> = {
  primaryKey: { name: "id", type: "string" },
  keys: {
    taskId: { type: "string", index: true },
    type: { type: "string", index: true },
    createdAtMs: { type: "integer", index: true },
  },
};

export interface VncTicketValue {
  ticket: string;
  chromeId: string;
  containerName: string;
  vncPort: number;
  consumed: boolean;
  expiresAt: string;
  createdAt: string;
}

export interface VncTicketKeys extends Record<string, unknown> {
  chromeId: string;
  consumed: boolean;
  expiresAtMs: number;
}

export const VNC_TICKETS_SCHEMA: MultiKeySchema<VncTicketKeys> = {
  primaryKey: { name: "ticket", type: "string" },
  keys: {
    chromeId: { type: "string", index: true },
    consumed: { type: "boolean", default: false },
    expiresAtMs: { type: "integer", index: true },
  },
};

// ============================================================================
// Prompt Quick Templates Table
// ============================================================================

export interface PromptTemplateRecordValue {
  id: string;
  name: string;
  category: string;
  description: string | null;
  mode: EngineMode;
  instruction: string | null;
  actionsJson: string | null;
  defaultVariables: Record<string, string>;
  sensitiveActions: string[];
  verificationMode: VerificationMode | null;
  builtin: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PromptTemplateRecordKeys extends Record<string, unknown> {
  name: string;
  category: string;
  mode: string;
  builtin: boolean;
  createdAtMs: number;
}

export const PROMPT_TEMPLATES_SCHEMA: MultiKeySchema<PromptTemplateRecordKeys> = {
  primaryKey: { name: "id", type: "string" },
  keys: {
    name: { type: "string", index: { unique: true } },
    category: { type: "string", index: true },
    mode: { type: "string", index: true },
    builtin: { type: "boolean", default: false, index: true },
    createdAtMs: { type: "integer", index: true },
  },
};

// ============================================================================
// Scheduled Tasks Table
// ============================================================================

export interface ScheduledTaskRecordValue {
  id: string;
  name: string;
  profileId: string;
  modelId: string | null;
  modelName: string | null;
  mode: EngineMode;
  instruction: string | null;
  actions: ActionDSL[] | null;
  engine: string | null;
  verificationMode: VerificationMode | null;
  sensitiveActions: string[];
  timeoutMs: number;
  maxSteps: number;
  strictVerification: boolean;
  webhookUrl: string | null;
  scheduleType: ScheduleType;
  everyMinutes: number | null;
  cron: string | null;
  enabled: boolean;
  autoStartChrome: boolean;
  lastRunAt: string | null;
  lastTaskId: string | null;
  lastError: string | null;
  nextRunAt: string | null;
  runCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduledTaskRecordKeys extends Record<string, unknown> {
  name: string;
  profileId: string;
  enabled: boolean;
  createdAtMs: number;
}

export const SCHEDULED_TASKS_SCHEMA: MultiKeySchema<ScheduledTaskRecordKeys> = {
  primaryKey: { name: "id", type: "string" },
  keys: {
    name: { type: "string", index: { unique: true } },
    profileId: { type: "string", index: true },
    enabled: { type: "boolean", default: true, index: true },
    createdAtMs: { type: "integer", index: true },
  },
};

// ============================================================================
// Outbound Proxies Table
// ============================================================================

export interface ProxyRecordValue {
  id: string;
  name: string;
  mode: ProxyMode;
  protocol: ProxyProtocol;
  host: string;
  port: number;
  urlEncrypted: string;
  urlIv: string;
  urlTag: string;
  urlMasked: string;
  bypass: string;
  notes: string | null;
  lastTestStatus: "ok" | "error" | null;
  lastTestMessage: string | null;
  lastTestedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProxyRecordKeys extends Record<string, unknown> {
  name: string;
  mode: string;
  port: number;
  createdAtMs: number;
}

export const PROXIES_SCHEMA: MultiKeySchema<ProxyRecordKeys> = {
  primaryKey: { name: "id", type: "string" },
  keys: {
    name: { type: "string", index: { unique: true } },
    mode: { type: "string", index: true },
    port: { type: "integer", index: true },
    createdAtMs: { type: "integer", index: true },
  },
};
