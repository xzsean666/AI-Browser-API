from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, Field


class EngineMode(str, Enum):
    NATURAL = "natural"
    ACTIONS = "actions"


class ModelProvider(str, Enum):
    OPENAI = "openai"
    DEEPSEEK = "deepseek"
    GEMINI = "gemini"
    QWEN = "qwen"
    NVIDIA = "nvidia"
    OPENAI_COMPATIBLE = "openai_compatible"


class TabStrategy(str, Enum):
    ACTIVE = "active"
    NEW = "new"
    TARGET = "target"


class ArtifactType(str, Enum):
    SCREENSHOT = "screenshot"
    SNAPSHOT = "snapshot"
    DOM = "dom"
    LOG = "log"
    OTHER = "other"


class HumanReason(str, Enum):
    LOGIN_REQUIRED = "login_required"
    LOGIN_EXPIRED = "login_expired"
    CAPTCHA_REQUIRED = "captcha_required"
    MFA_REQUIRED = "mfa_required"
    SENSITIVE_ACTION = "sensitive_action"
    HUMAN_REQUESTED = "human_requested"


class EngineExecutionStatus(str, Enum):
    COMPLETED = "completed"
    FAILED = "failed"
    NEEDS_HUMAN = "needs_human"
    CANCELLED = "cancelled"
    TIMEOUT = "timeout"


class ErrorCode(str, Enum):
    LOGIN_EXPIRED = "LOGIN_EXPIRED"
    LOGIN_REQUIRED = "LOGIN_REQUIRED"
    PERMISSION_DENIED = "PERMISSION_DENIED"
    CAPTCHA_REQUIRED = "CAPTCHA_REQUIRED"
    MFA_REQUIRED = "MFA_REQUIRED"
    SENSITIVE_ACTION_BLOCKED = "SENSITIVE_ACTION_BLOCKED"
    HUMAN_REJECTED = "HUMAN_REJECTED"
    NETWORK_ERROR = "NETWORK_ERROR"
    PAGE_LOAD_FAILED = "PAGE_LOAD_FAILED"
    ELEMENT_NOT_FOUND = "ELEMENT_NOT_FOUND"
    ACTION_FAILED = "ACTION_FAILED"
    SITE_ERROR = "SITE_ERROR"
    TASK_TIMEOUT = "TASK_TIMEOUT"
    TASK_CANCELLED = "TASK_CANCELLED"
    TASK_GOAL_NOT_MET = "TASK_GOAL_NOT_MET"
    CHROME_UNAVAILABLE = "CHROME_UNAVAILABLE"
    ENGINE_ERROR = "ENGINE_ERROR"
    MODEL_ERROR = "MODEL_ERROR"
    VALIDATION_ERROR = "VALIDATION_ERROR"
    UNKNOWN_ERROR = "UNKNOWN_ERROR"


class EngineModelPayload(BaseModel):
    id: str
    provider: ModelProvider
    modelName: str
    baseUrl: str | None = None
    apiKey: str = Field(min_length=1)
    timeoutMs: int | None = None


class ExecutionLimits(BaseModel):
    timeoutMs: int = Field(gt=0)
    maxSteps: int = Field(gt=0)


class ResumeContext(BaseModel):
    humanNote: str | None = None
    approved: bool | None = None
    pausedAtStep: int | None = None
    finalUrl: str | None = None


class EngineExecuteRequest(BaseModel):
    taskId: str = Field(min_length=1)
    mode: EngineMode
    cdpWsUrl: str = Field(min_length=1)
    targetId: str | None = None
    tabStrategy: TabStrategy = TabStrategy.ACTIVE
    closeTabOnComplete: bool | None = None
    instruction: str | None = None
    actions: list[dict[str, Any]] | None = None
    extractionSchema: dict[str, Any] | None = None
    sensitiveActions: list[str] = Field(default_factory=list)
    resumeContext: ResumeContext | None = None
    model: EngineModelPayload | None = None
    limits: ExecutionLimits


class InlineArtifact(BaseModel):
    type: ArtifactType
    mimeType: str = Field(min_length=1)
    filename: str = Field(min_length=1)
    contentBase64: str


class ExecutionLogEntry(BaseModel):
    step: int = Field(ge=0)
    timestamp: str
    action: str
    status: Literal["ok", "error", "paused", "skipped"]
    detail: str | None = None
    durationMs: float | None = None


class EngineExecuteResponse(BaseModel):
    taskId: str = Field(min_length=1)
    executionStatus: EngineExecutionStatus
    humanReason: HumanReason | None = None
    errorCode: ErrorCode | None = None
    errorMessage: str | None = None
    targetId: str | None = None
    finalUrl: str | None = None
    pageTitle: str | None = None
    httpStatus: int | None = None
    pageTextSnippet: str | None = None
    summary: str | None = None
    data: dict[str, Any] | list[Any] | str | None = None
    artifacts: list[InlineArtifact] = Field(default_factory=list)
    executionLog: list[ExecutionLogEntry] = Field(default_factory=list)


class EngineHealthResponse(BaseModel):
    engineId: str
    version: str
    status: Literal["ok", "degraded", "error"]
    modes: list[EngineMode]
    activeTasks: int = Field(ge=0)
    maxConcurrency: int = Field(gt=0)


class EngineProgressResponse(BaseModel):
    taskId: str
    running: bool
    step: int = Field(ge=0)
    maxSteps: int | None = None
    action: str | None = None
    detail: str | None = None
    logs: list[ExecutionLogEntry] = Field(default_factory=list)
    updatedAt: str
