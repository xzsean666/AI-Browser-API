# TASK-046

## Objective
实现方案 A：任务进入非 `needs_human` 终态后自动关闭本次任务新打开的标签页（含 `tabStrategy: "new"` 与 `browser-use` 期间新开 Tab），并支持可选 `closeTabOnComplete` 参数按需覆盖，同时确保至少保留 1 个 Tab 防止 Chromium 退出。

## Scope
- `packages/contracts/src/schemas.ts`：`CreateTaskSchema` 与 `EngineExecuteRequestSchema` 增加可选 `closeTabOnComplete?: boolean`。
- `services/api`：`TaskRecordValue`、`TasksService` 与 `KvdbTaskWorker` 持久化并透传 `closeTabOnComplete`。
- `services/playwright-worker/src/cdp-runner.ts`：在非 `needs_human` 结束时按 `closeTabOnComplete` / `createdTempPage` 安全清理页面（仅剩 1 个 Tab 且强关时跳转 `about:blank`）。
- `services/browser-use-worker/app/{schemas,agent_runner}.py`：任务前快照 `/json/list`，结束 detach 后清理任务期新开 Tab（强关单页时先开 `about:blank` 再关闭旧页），`needs_human` 保留现场。
- `services/web`：`TaskAdvancedFields` 与 `buildCreateTaskPayload` 增加 `Tab Cleanup on Complete` 下拉选择。

## Allowed Files
- `packages/contracts/src/schemas.ts`, `packages/contracts/tests/schemas.spec.ts`
- `services/api/src/kvdb/schemas.ts`, `services/api/src/tasks/{tasks.service,kvdb-task.worker}.ts`, `services/api/test/{tasks.service,kvdb-task.worker}.spec.ts`
- `services/playwright-worker/src/cdp-runner.ts`, `services/playwright-worker/test/server.spec.ts`
- `services/browser-use-worker/app/{schemas,agent_runner}.py`, `services/browser-use-worker/tests/test_agent_runner.py`
- `services/web/src/lib/ui-helpers.ts`, `services/web/src/components/TaskSubmitForm.tsx`, `services/web/test/task-ui.spec.ts`

## Dependencies
- `TASK-045`

## Inputs and Outputs
- **Inputs**：用户对任务结束后冗余 Tab 清理的需求（方案 A）。
- **Outputs**：双引擎默认自动关闭任务期新开 Tab，`needs_human` 保留现场，支持 API 与 Web UI 显式覆盖。

## Acceptance Criteria
1. `tabStrategy: "new"` 与 `browser-use` 新建 Tab 在非 `needs_human` 结束时自动关闭且至少保留 1 个 Tab。
2. `closeTabOnComplete: false` 保留所有 Tab；`true` 清理复用 Tab 并保护最后 1 个 Tab 不退出 Chromium。
3. 全量测试、类型检查、Lint、Python pytest/ruff/bandit 通过。

## Verification Commands
```bash
pnpm test && pnpm typecheck && pnpm lint && pnpm build
cd services/browser-use-worker && .venv/bin/python -m pytest && .venv/bin/ruff check app tests && .venv/bin/bandit -r app
```

## Risks and Assumptions
- 仅在 `needs_human` 以外的状态清理 Tab，避免人工接管登录/CAPTCHA/审批时丢失现场。

## Status
`DONE`
