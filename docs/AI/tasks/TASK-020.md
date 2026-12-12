# TASK-020

## Objective
初始化 Python 自然语言引擎服务 `services/browser-use-worker`（uv/pyproject + FastAPI + Dockerfile），实现与 `packages/contracts` 严格对齐的 Engine Adapter HTTP 接口骨架。

## Scope
- 创建 `services/browser-use-worker/pyproject.toml`（声明 `fastapi`、`uvicorn`、`pydantic`、`browser-use` 等核心依赖及测试依赖 `pytest`、`httpx`）。
- 创建 `services/browser-use-worker/Dockerfile`（基于 Python 3.11/3.12 精简镜像，配置非 root 运行，不内置冗余浏览器体积）。
- 创建 `app/config.py` 与 `app/schemas.py`（Pydantic v2 模型，与 `EngineExecuteRequest`、`EngineExecuteResponse`、`ErrorCode` 严格字段对齐）。
- 创建 `app/main.py` 暴露 `GET /health`、`POST /v1/execute`（占位路由骨架）、`POST /v1/tasks/{task_id}/cancel`，并对 `/v1/*` 路由依赖注入强制校验 `X-Internal-Token`。
- 编写 Pydantic 契约对齐测试与 FastAPI 接口测试。

## Allowed Files
- `services/browser-use-worker/pyproject.toml`（新建）
- `services/browser-use-worker/Dockerfile`（新建）
- `services/browser-use-worker/app/config.py`（新建）
- `services/browser-use-worker/app/schemas.py`（新建）
- `services/browser-use-worker/app/main.py`（新建）
- `services/browser-use-worker/tests/test_schemas.py`（新建测试）
- `services/browser-use-worker/tests/test_health.py`（新建测试）

## Dependencies
- `TASK-002`
- `TASK-003`

## Inputs and Outputs
- **Inputs**：`packages/contracts` 接口定义、`ADR-001`、`ADR-003`。
- **Outputs**：独立可测试、符合统一引擎契约的 Python FastAPI 服务骨架。

## Acceptance Criteria
1. `app/schemas.py` 的枚举值（`ErrorCode`、`ModelProvider`、`executionStatus`、`humanReason`）与 `packages/contracts` 完全一致。
2. `GET /health` 返回 `{ engineId: "browser-use", modes: ["natural"], status: "ok", ... }`。
3. `pytest` 与 Pydantic 校验测试全部通过。

## Verification Commands
```bash
cd services/browser-use-worker && python3 -m pytest tests/
```

## Risks and Assumptions
- 若宿主机尚未安装 `uv` 或对应 Python 虚拟环境依赖，需在创建虚拟环境后安装依赖并验证版本锁（可同时保留兼容标准 `pip install -e .[dev]` 的 `pyproject.toml`）。

## Status
`DONE`
