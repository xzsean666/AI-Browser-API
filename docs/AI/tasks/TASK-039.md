# TASK-039

## Objective
升级 `browser-use-worker` 与 `playwright-worker` 支持 `resumeContext` 人工恢复上下文接续执行，消除自然语言任务恢复失忆与敏感审批死循环。

## Scope
- `services/browser-use-worker/app/schemas.py`：新增 `ResumeContext` Pydantic 模型并挂载到 `EngineExecuteRequest.resumeContext`。
- `services/browser-use-worker/app/agent_runner.py`：
  - `_build_extend_system_message` 消费 `resumeContext`：注入人工操作备注（`humanNote`）、上次停顿页面 URL（`finalUrl`）以及 `approved=True` 审批状态（告知 Agent 敏感操作已获人类批准，可继续执行而不再反复拦截）。
  - 同步调整 `detect_human_signal`：当 `resumeContext.approved` 为 `True` 时，避免仅因关键词残留误触发重复 `sensitive_action` 挂起。
- `services/playwright-worker/src/cdp-runner.ts`：兼容读取 `resumeContext.pausedAtStep`（当直接调用 Worker 且未在外部切片 `actions` 时支持断点续跑）。

## Allowed Files
- `services/browser-use-worker/app/{schemas,agent_runner}.py`
- `services/playwright-worker/src/cdp-runner.ts`
- `services/browser-use-worker/tests/{test_schemas,test_agent_runner}.py`
- `services/playwright-worker/test/server.spec.ts`

## Dependencies
- `TASK-036`, `TASK-038`

## Inputs and Outputs
- **Inputs**：`EngineExecuteRequest.resumeContext`。
- **Outputs**：支持人工备注与审批接续执行的双模式无状态执行引擎。

## Acceptance Criteria
1. `browser-use-worker` 接收 `resumeContext` 时，系统提示词明确包含人工恢复背景与审批状态，且 `approved=True` 不会陷入重复审批死循环。
2. `playwright-worker` 与 `browser-use-worker` 的单元测试、Ruff、Bandit 与 Typecheck 全部通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/playwright-worker test
pnpm --filter @ai-browser/playwright-worker typecheck
services/browser-use-worker/.venv/bin/python -m pytest services/browser-use-worker/tests/
services/browser-use-worker/.venv/bin/ruff check services/browser-use-worker/app services/browser-use-worker/tests
services/browser-use-worker/.venv/bin/bandit -r services/browser-use-worker/app -c services/browser-use-worker/pyproject.toml
```

## Risks and Assumptions
- `resumeContext` 中 `humanNote` 已受外部 500 字符上限约束，直接拼入系统提示词不会导致上下文爆炸。

## Status
`DONE`
