import hmac
from datetime import datetime, timezone
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException, status

from app.agent_runner import AgentRunner
from app.config import Settings, get_settings
from app.schemas import (
    EngineExecuteRequest,
    EngineExecuteResponse,
    EngineExecutionStatus,
    EngineHealthResponse,
    EngineMode,
    EngineProgressResponse,
    ErrorCode,
)

app = FastAPI(title="AI Browser - Browser Use Worker", version="0.1.0")

_ACTIVE_TASKS: set[str] = set()
_CANCELLED_TASKS: set[str] = set()
_TASK_PROGRESS: dict[str, EngineProgressResponse] = {}
_RUNNER = AgentRunner()


def get_agent_runner() -> AgentRunner:
    return _RUNNER


def verify_internal_token(
    x_internal_token: str | None = Header(default=None, alias="X-Internal-Token"),
    settings: Annotated[Settings, Depends(get_settings)] = ...,  # type: ignore[assignment]
) -> None:
    expected = settings.internal_service_token.strip()
    if not expected or not x_internal_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid X-Internal-Token",
        )
    if not hmac.compare_digest(x_internal_token.encode("utf-8"), expected.encode("utf-8")):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid X-Internal-Token",
        )


@app.get("/health", response_model=EngineHealthResponse)
async def health(
    settings: Annotated[Settings, Depends(get_settings)],
) -> EngineHealthResponse:
    return EngineHealthResponse(
        engineId=settings.engine_id,
        version=settings.version,
        status="ok",
        modes=[EngineMode.NATURAL],
        activeTasks=len(_ACTIVE_TASKS),
        maxConcurrency=settings.max_concurrency,
    )


@app.post(
    "/v1/execute",
    response_model=EngineExecuteResponse,
    response_model_exclude_none=True,
    dependencies=[Depends(verify_internal_token)],
)
async def execute_task(
    request: EngineExecuteRequest,
    runner: Annotated[AgentRunner, Depends(get_agent_runner)],
) -> EngineExecuteResponse:
    if request.mode != EngineMode.NATURAL:
        return EngineExecuteResponse(
            taskId=request.taskId,
            executionStatus=EngineExecutionStatus.FAILED,
            errorCode=ErrorCode.VALIDATION_ERROR,
            errorMessage=f"Unsupported mode for browser-use-worker: {request.mode.value}",
        )

    _ACTIVE_TASKS.add(request.taskId)
    _TASK_PROGRESS[request.taskId] = EngineProgressResponse(
        taskId=request.taskId,
        running=True,
        step=0,
        maxSteps=request.limits.maxSteps,
        action="init",
        detail="Attaching to Chrome CDP and starting AI agent",
        logs=[],
        updatedAt=datetime.now(timezone.utc).isoformat(),
    )
    try:
        return await runner.execute(
            request,
            is_cancelled=lambda tid: tid in _CANCELLED_TASKS,
            on_progress=lambda payload: _TASK_PROGRESS.__setitem__(
                request.taskId, EngineProgressResponse(**payload)
            ),
        )
    finally:
        _ACTIVE_TASKS.discard(request.taskId)
        _CANCELLED_TASKS.discard(request.taskId)
        _TASK_PROGRESS.pop(request.taskId, None)


@app.get(
    "/v1/tasks/{task_id}/progress",
    response_model=EngineProgressResponse,
    dependencies=[Depends(verify_internal_token)],
)
async def get_task_progress(task_id: str) -> EngineProgressResponse:
    prog = _TASK_PROGRESS.get(task_id)
    if prog is not None:
        return prog
    return EngineProgressResponse(
        taskId=task_id,
        running=task_id in _ACTIVE_TASKS,
        step=0,
        maxSteps=None,
        action=None,
        detail=None,
        logs=[],
        updatedAt=datetime.now(timezone.utc).isoformat(),
    )


@app.post(
    "/v1/tasks/{task_id}/cancel",
    dependencies=[Depends(verify_internal_token)],
)
async def cancel_task(task_id: str) -> dict[str, str | bool]:
    if task_id in _ACTIVE_TASKS:
        _CANCELLED_TASKS.add(task_id)
    return {"taskId": task_id, "cancelled": True}
