import type {
  ApiErrorResponse,
  AuditLogDto,
  ChromeDownloadFile,
  ChromeDto,
  ChromeWindowAction,
  ChromeWindowResponse,
  CleanupTasksResponse,
  CreateChromeInput,
  CreateModelInput,
  CreateProfileInput,
  CreatePromptTemplateInput,
  CreateProxyInput,
  CreateScheduledTaskInput,
  CreateTabInput,
  CreateTaskInput,
  EngineDto,
  EngineMode,
  ErrorCode,
  ModelDto,
  ModelTestResult,
  ProfileDto,
  PromptTemplateDto,
  ProxyDto,
  ProxyTestResult,
  RenderPromptTemplateInput,
  RenderedPromptTemplate,
  ScheduledTaskDto,
  TabDto,
  TaskAcceptedResponse,
  TaskDecisionRequest,
  TaskEventDto,
  TaskQueueStats,
  TaskStatusDto,
  UnifiedTaskResult,
  UpdateChromeInput,
  UpdateModelInput,
  UpdateProfileInput,
  UpdatePromptTemplateInput,
  UpdateProxyInput,
  UpdateScheduledTaskInput,
  VncSessionResponse,
} from "@ai-browser/contracts";

export class ApiClientError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;
  readonly retryable?: boolean;

  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    details?: Record<string, unknown>,
    retryable?: boolean,
  ) {
    super(message);
    this.name = "ApiClientError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.retryable = retryable;
  }
}

export interface ApiClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface HealthOverview {
  status: "ok" | "degraded";
  service: string;
  version: string;
  timestamp: string;
  kvdb?: {
    ok: boolean;
    provider: string;
    latencyMs: number;
    reads: number;
    writes: number;
    deletes: number;
  };
}

export interface AuthSessionStatus {
  authenticated: boolean;
  apiWsUrl?: string;
  apiPort?: string;
}

/**
 * Strongly typed REST client targeting the Next.js BFF (/api/backend/* and /api/auth).
 * Never reads, stores, or transmits raw long-lived API tokens in browser storage.
 */
export class BrowserApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? "").replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const cleanPath = path.startsWith("/") ? path : `/${path}`;
    const url = `${this.baseUrl}${cleanPath}`;
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const response = await this.fetchImpl(url, {
      ...init,
      headers,
      credentials: "same-origin",
      cache: "no-store",
    });

    const text = await response.text();
    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const apiErr = parsed as Partial<ApiErrorResponse> | null;
      const code: ErrorCode = apiErr?.error?.code ?? (response.status === 401 ? "LOGIN_REQUIRED" : "UNKNOWN_ERROR");
      const message =
        apiErr?.error?.message ??
        (typeof (parsed as { message?: string } | null)?.message === "string"
          ? (parsed as { message: string }).message
          : `Request failed with HTTP ${response.status}`);
      throw new ApiClientError(
        response.status,
        code,
        message,
        apiErr?.error?.details,
        apiErr?.error?.retryable,
      );
    }

    return parsed as T;
  }

  // Auth BFF endpoints
  getAuthStatus(): Promise<AuthSessionStatus> {
    return this.request<AuthSessionStatus>("/api/auth");
  }

  login(token: string): Promise<AuthSessionStatus> {
    return this.request<AuthSessionStatus>("/api/auth", {
      method: "POST",
      body: JSON.stringify({ token }),
    });
  }

  logout(): Promise<{ ok: boolean }> {
    return this.request<{ ok: boolean }>("/api/auth", { method: "DELETE" });
  }

  // System Health
  getHealth(): Promise<HealthOverview> {
    return this.request<HealthOverview>("/api/backend/health");
  }

  // Profiles
  listProfiles(): Promise<ProfileDto[]> {
    return this.request<ProfileDto[]>("/api/backend/profiles");
  }

  createProfile(input: CreateProfileInput): Promise<ProfileDto> {
    return this.request<ProfileDto>("/api/backend/profiles", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  updateProfile(id: string, input: UpdateProfileInput): Promise<ProfileDto> {
    return this.request<ProfileDto>(`/api/backend/profiles/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(input),
    });
  }

  deleteProfile(id: string): Promise<{ deleted: boolean; id: string }> {
    return this.request<{ deleted: boolean; id: string }>(`/api/backend/profiles/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  }

  // Chromes & Tabs & VNC & Takeover
  listChromes(): Promise<ChromeDto[]> {
    return this.request<ChromeDto[]>("/api/backend/chromes");
  }

  getChrome(id: string): Promise<ChromeDto> {
    return this.request<ChromeDto>(`/api/backend/chromes/${encodeURIComponent(id)}`);
  }

  createChrome(input: CreateChromeInput): Promise<ChromeDto> {
    return this.request<ChromeDto>("/api/backend/chromes", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  updateChrome(id: string, input: UpdateChromeInput): Promise<ChromeDto> {
    return this.request<ChromeDto>(`/api/backend/chromes/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(input),
    });
  }

  startChrome(id: string): Promise<ChromeDto> {
    return this.request<ChromeDto>(`/api/backend/chromes/${encodeURIComponent(id)}/start`, {
      method: "POST",
    });
  }

  stopChrome(id: string): Promise<ChromeDto> {
    return this.request<ChromeDto>(`/api/backend/chromes/${encodeURIComponent(id)}/stop`, {
      method: "POST",
    });
  }

  restartChrome(id: string): Promise<ChromeDto> {
    return this.request<ChromeDto>(`/api/backend/chromes/${encodeURIComponent(id)}/restart`, {
      method: "POST",
    });
  }

  deleteChrome(id: string, deleteProfile = false): Promise<{ deleted: boolean; id: string }> {
    const query = deleteProfile ? "?deleteProfile=true" : "";
    return this.request<{ deleted: boolean; id: string }>(
      `/api/backend/chromes/${encodeURIComponent(id)}${query}`,
      { method: "DELETE" },
    );
  }

  takeoverChrome(id: string): Promise<ChromeDto> {
    return this.request<ChromeDto>(`/api/backend/chromes/${encodeURIComponent(id)}/takeover`, {
      method: "POST",
    });
  }

  releaseChrome(id: string): Promise<ChromeDto> {
    return this.request<ChromeDto>(`/api/backend/chromes/${encodeURIComponent(id)}/release`, {
      method: "POST",
    });
  }

  createVncSession(id: string): Promise<VncSessionResponse> {
    return this.request<VncSessionResponse>(`/api/backend/chromes/${encodeURIComponent(id)}/vnc-session`, {
      method: "POST",
    });
  }

  listTabs(chromeId: string): Promise<TabDto[]> {
    return this.request<TabDto[]>(`/api/backend/chromes/${encodeURIComponent(chromeId)}/tabs`);
  }

  openTab(chromeId: string, input: CreateTabInput = {}): Promise<TabDto> {
    return this.request<TabDto>(`/api/backend/chromes/${encodeURIComponent(chromeId)}/tabs`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  closeTab(chromeId: string, tabId: string): Promise<{ closed: boolean; tabId: string }> {
    return this.request<{ closed: boolean; tabId: string }>(
      `/api/backend/chromes/${encodeURIComponent(chromeId)}/tabs/${encodeURIComponent(tabId)}`,
      { method: "DELETE" },
    );
  }

  setChromeWindowState(
    chromeId: string,
    action: ChromeWindowAction = "maximize",
  ): Promise<ChromeWindowResponse> {
    return this.request<ChromeWindowResponse>(
      `/api/backend/chromes/${encodeURIComponent(chromeId)}/window`,
      {
        method: "POST",
        body: JSON.stringify({ action }),
      },
    );
  }

  // Tasks (Full Async)
  createTask(input: CreateTaskInput): Promise<TaskAcceptedResponse> {
    return this.request<TaskAcceptedResponse>("/api/backend/tasks", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  listTasks(params?: { status?: string; chromeId?: string; limit?: number }): Promise<TaskStatusDto[]> {
    const sp = new URLSearchParams();
    if (params?.status) sp.set("status", params.status);
    if (params?.chromeId) sp.set("chromeId", params.chromeId);
    if (params?.limit !== undefined) sp.set("limit", String(params.limit));
    const qs = sp.toString();
    return this.request<TaskStatusDto[]>(`/api/backend/tasks${qs ? `?${qs}` : ""}`);
  }

  getTaskStats(): Promise<TaskQueueStats> {
    return this.request<TaskQueueStats>("/api/backend/tasks/stats");
  }

  getTaskStatus(taskId: string): Promise<TaskStatusDto> {
    return this.request<TaskStatusDto>(`/api/backend/tasks/${encodeURIComponent(taskId)}`);
  }

  getTaskResult(taskId: string): Promise<UnifiedTaskResult> {
    return this.request<UnifiedTaskResult>(`/api/backend/tasks/${encodeURIComponent(taskId)}/result`);
  }

  cancelTask(taskId: string): Promise<TaskStatusDto> {
    return this.request<TaskStatusDto>(`/api/backend/tasks/${encodeURIComponent(taskId)}/cancel`, {
      method: "POST",
    });
  }

  resumeTask(taskId: string, body: TaskDecisionRequest = {}): Promise<TaskStatusDto> {
    return this.request<TaskStatusDto>(`/api/backend/tasks/${encodeURIComponent(taskId)}/resume`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  approveTask(taskId: string, body: TaskDecisionRequest = {}): Promise<TaskStatusDto> {
    return this.request<TaskStatusDto>(`/api/backend/tasks/${encodeURIComponent(taskId)}/approve`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  rejectTask(taskId: string, body: TaskDecisionRequest = {}): Promise<TaskStatusDto> {
    return this.request<TaskStatusDto>(`/api/backend/tasks/${encodeURIComponent(taskId)}/reject`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  retryTask(taskId: string): Promise<TaskAcceptedResponse> {
    return this.request<TaskAcceptedResponse>(`/api/backend/tasks/${encodeURIComponent(taskId)}/retry`, {
      method: "POST",
    });
  }

  getTaskHistory(taskId: string): Promise<TaskEventDto[]> {
    return this.request<TaskEventDto[]>(`/api/backend/tasks/${encodeURIComponent(taskId)}/history`);
  }

  deleteTask(taskId: string): Promise<{ deleted: boolean; taskId: string }> {
    return this.request<{ deleted: boolean; taskId: string }>(
      `/api/backend/tasks/${encodeURIComponent(taskId)}`,
      { method: "DELETE" },
    );
  }

  cleanupTasks(olderThanDays = 7): Promise<CleanupTasksResponse> {
    return this.request<CleanupTasksResponse>("/api/backend/tasks/cleanup", {
      method: "POST",
      body: JSON.stringify({ olderThanDays }),
    });
  }

  listAuditLogs(params?: {
    action?: string;
    targetId?: string;
    limit?: number;
  }): Promise<AuditLogDto[]> {
    const sp = new URLSearchParams();
    if (params?.action) sp.set("action", params.action);
    if (params?.targetId) sp.set("targetId", params.targetId);
    if (params?.limit !== undefined) sp.set("limit", String(params.limit));
    const qs = sp.toString();
    return this.request<AuditLogDto[]>(`/api/backend/audit-logs${qs ? `?${qs}` : ""}`);
  }

  // Models / AI API Keys
  listModels(): Promise<ModelDto[]> {
    return this.request<ModelDto[]>("/api/backend/models");
  }

  getModel(id: string): Promise<ModelDto> {
    return this.request<ModelDto>(`/api/backend/models/${encodeURIComponent(id)}`);
  }

  createModel(input: CreateModelInput): Promise<ModelDto> {
    return this.request<ModelDto>("/api/backend/models", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  updateModel(id: string, input: UpdateModelInput): Promise<ModelDto> {
    return this.request<ModelDto>(`/api/backend/models/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(input),
    });
  }

  deleteModel(id: string): Promise<{ deleted: boolean; id: string }> {
    return this.request<{ deleted: boolean; id: string }>(`/api/backend/models/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  }

  setDefaultModel(modelId: string): Promise<ModelDto> {
    return this.request<ModelDto>("/api/backend/models/default", {
      method: "PUT",
      body: JSON.stringify({ modelId }),
    });
  }

  testModel(id: string): Promise<ModelTestResult> {
    return this.request<ModelTestResult>(`/api/backend/models/${encodeURIComponent(id)}/test`, {
      method: "POST",
    });
  }

  // Engines
  listEngines(): Promise<EngineDto[]> {
    return this.request<EngineDto[]>("/api/backend/engines");
  }

  setDefaultEngine(engineId: string, mode: EngineMode): Promise<EngineDto> {
    return this.request<EngineDto>("/api/backend/engines/default", {
      method: "PUT",
      body: JSON.stringify({ engineId, mode }),
    });
  }

  // Chrome Downloads
  listChromeDownloads(chromeId: string): Promise<ChromeDownloadFile[]> {
    return this.request<ChromeDownloadFile[]>(
      `/api/backend/chromes/${encodeURIComponent(chromeId)}/downloads`,
    );
  }

  deleteChromeDownload(
    chromeId: string,
    filename: string,
  ): Promise<{ deleted: boolean; filename: string }> {
    return this.request<{ deleted: boolean; filename: string }>(
      `/api/backend/chromes/${encodeURIComponent(chromeId)}/downloads/${encodeURIComponent(filename)}`,
      { method: "DELETE" },
    );
  }

  // Prompt Quick Templates
  listTemplates(params?: { mode?: EngineMode; category?: string }): Promise<PromptTemplateDto[]> {
    const sp = new URLSearchParams();
    if (params?.mode) sp.set("mode", params.mode);
    if (params?.category) sp.set("category", params.category);
    const qs = sp.toString();
    return this.request<PromptTemplateDto[]>(`/api/backend/templates${qs ? `?${qs}` : ""}`);
  }

  createTemplate(input: CreatePromptTemplateInput): Promise<PromptTemplateDto> {
    return this.request<PromptTemplateDto>("/api/backend/templates", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  updateTemplate(id: string, input: UpdatePromptTemplateInput): Promise<PromptTemplateDto> {
    return this.request<PromptTemplateDto>(`/api/backend/templates/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(input),
    });
  }

  deleteTemplate(id: string): Promise<{ deleted: boolean; id: string }> {
    return this.request<{ deleted: boolean; id: string }>(
      `/api/backend/templates/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  }

  renderTemplate(
    id: string,
    input: RenderPromptTemplateInput = {},
  ): Promise<RenderedPromptTemplate> {
    return this.request<RenderedPromptTemplate>(
      `/api/backend/templates/${encodeURIComponent(id)}/render`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
  }

  // Scheduled Tasks
  listSchedules(): Promise<ScheduledTaskDto[]> {
    return this.request<ScheduledTaskDto[]>("/api/backend/schedules");
  }

  getSchedule(id: string): Promise<ScheduledTaskDto> {
    return this.request<ScheduledTaskDto>(`/api/backend/schedules/${encodeURIComponent(id)}`);
  }

  createSchedule(input: CreateScheduledTaskInput): Promise<ScheduledTaskDto> {
    return this.request<ScheduledTaskDto>("/api/backend/schedules", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  updateSchedule(id: string, input: UpdateScheduledTaskInput): Promise<ScheduledTaskDto> {
    return this.request<ScheduledTaskDto>(`/api/backend/schedules/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(input),
    });
  }

  deleteSchedule(id: string): Promise<{ deleted: boolean; id: string }> {
    return this.request<{ deleted: boolean; id: string }>(
      `/api/backend/schedules/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  }

  runScheduleNow(id: string): Promise<TaskAcceptedResponse> {
    return this.request<TaskAcceptedResponse>(`/api/backend/schedules/${encodeURIComponent(id)}/run`, {
      method: "POST",
    });
  }

  // Outbound Proxies
  listProxies(): Promise<ProxyDto[]> {
    return this.request<ProxyDto[]>("/api/backend/proxies");
  }

  getProxy(id: string): Promise<ProxyDto> {
    return this.request<ProxyDto>(`/api/backend/proxies/${encodeURIComponent(id)}`);
  }

  createProxy(input: CreateProxyInput): Promise<ProxyDto> {
    return this.request<ProxyDto>("/api/backend/proxies", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  updateProxy(id: string, input: UpdateProxyInput): Promise<ProxyDto> {
    return this.request<ProxyDto>(`/api/backend/proxies/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(input),
    });
  }

  deleteProxy(id: string): Promise<{ deleted: boolean; id: string }> {
    return this.request<{ deleted: boolean; id: string }>(
      `/api/backend/proxies/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  }

  testProxy(id: string): Promise<ProxyTestResult> {
    return this.request<ProxyTestResult>(`/api/backend/proxies/${encodeURIComponent(id)}/test`, {
      method: "POST",
    });
  }
}

export const apiClient = new BrowserApiClient();
