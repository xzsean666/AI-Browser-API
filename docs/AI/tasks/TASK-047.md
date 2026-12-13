# TASK-047

## Objective
支持按单个 Chrome 实例配置 `autoRestartOnIdle`（空闲自动重启）：当某 Chrome 完成任务且该 Chrome 自身无其他排队、运行、验证或人工等待任务（且未处于 `human_takeover`）时，仅重启该单个 Chrome 实例以释放 Chromium 内存，不影响其他 Chrome 实例。

## Scope
- `packages/contracts/src/schemas.ts`：`CreateChromeSchema`、`ChromeDtoSchema` 新增 `autoRestartOnIdle`（默认 `false`），新增 `UpdateChromeSchema`。
- `services/api/src/chromes/{chromes.service,chromes.controller}.ts`：支持 `PUT /api/v1/chromes/:id` 更新 `name` 与 `autoRestartOnIdle` 并写入审计日志。
- `services/api/src/tasks/kvdb-task.worker.ts`：持有 `chrome:<id>` 排他锁完成终态收尾后调用 `maybeAutoRestartIdleChrome`，校验仅该 `chromeId` 空闲且无待处理任务时重启并记录 `chrome.auto_restart_idle` 审计事件。
- `services/web`：`ChromeForm`、`/chromes` 列表页与 `/chromes/[id]` 详情页支持配置与一键切换单实例 `Idle Auto-Restart`。

## Allowed Files
- `packages/contracts/src/schemas.ts`, `packages/contracts/tests/schemas.spec.ts`
- `services/api/src/kvdb/schemas.ts`, `services/api/src/chromes/{chromes.service,chromes.controller}.ts`, `services/api/src/tasks/kvdb-task.worker.ts`
- `services/api/test/{chromes.service,kvdb-task.worker}.spec.ts`
- `services/web/src/lib/api-client.ts`, `services/web/src/components/ChromeForm.tsx`, `services/web/src/app/chromes/{page,[id]/page}.tsx`, `services/web/test/chrome-ui.spec.ts`
- `docs/api.md`

## Dependencies
- `TASK-045`

## Inputs and Outputs
- **Inputs**：多 Chrome 并发场景下按单实例释放 Chromium 内存的需求。
- **Outputs**：可控的单 Chrome 空闲自动重启策略与 Web 管理开关。

## Acceptance Criteria
1. 开启 `autoRestartOnIdle` 的 Chrome 在任务终态且自身无其他非终态任务时自动重启，仅影响该 Chrome 实例。
2. 同一 Chrome 仍有排队/人工等待任务或处于 `human_takeover` 时绝不重启；未开启的 Chrome 绝不重启。
3. 全部单测、类型检查、Lint 与构建通过。

## Verification Commands
```bash
pnpm test && pnpm typecheck && pnpm lint && pnpm build
```

## Risks and Assumptions
- `autoRestartOnIdle` 默认为 `false`，保持既有默认浏览器进程保活行为（`ADR-009`）及既有 E2E 兼容；操作员可在创建或运行时随时按实例开启。

## Status
`DONE`
