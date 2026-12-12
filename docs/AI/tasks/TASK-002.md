# TASK-002

## Objective
创建共享契约包 `packages/contracts`，使用 Zod 强类型定义全异步任务请求/接受回执（`202`）、Action DSL v1、状态与错误码枚举、统一轮询结果（含 `ready` 标记）、无状态 Engine Adapter 契约及 Chrome/Profile/Model DTO。

## Scope
- 初始化 `packages/contracts/package.json` 与 `tsconfig.json`（含 `zod` 与测试运行器 `vitest`）。
- 定义统一状态与错误码枚举（`TaskStatus`、`ChromeControlMode`、`ErrorCode` 20 项规范码、`EngineMode`、`ModelProvider`）。
- 定义 `ActionDSLSchema`、`CreateTaskSchema`（支持 `idempotencyKey`、`priority`、`delayMs`、`webhookUrl`）、`TaskAcceptedResponseSchema`（`202`）、`UnifiedTaskResultSchema`（含 `ready: boolean`）与无状态 `EngineExecuteRequest/ResponseSchema`（返回 `artifacts: [{ type, mimeType, filename, contentBase64 }]`）。
- 编写单元测试覆盖合法/非法 Action DSL、全异步请求/结果与 ErrorCode 校验。

## Allowed Files
- `packages/contracts/package.json`（新建）
- `packages/contracts/tsconfig.json`（新建）
- `packages/contracts/src/enums.ts`（新建）
- `packages/contracts/src/schemas.ts`（新建）
- `packages/contracts/src/index.ts`（新建）
- `packages/contracts/tests/schemas.spec.ts`（新建测试）
- `packages/contracts/tests/actions.spec.ts`（新建测试）

## Dependencies
- `TASK-001`

## Inputs and Outputs
- **Inputs**：`docs/AI/ARCHITECTURE.md` 第 4.4、4.5、4.7 节规范。
- **Outputs**：可被 `services/api`、`services/browser-manager`、`services/playwright-worker`、`services/web` 直接引用的 `@ai-browser/contracts` 包及类型定义。

## Acceptance Criteria
1. `docs/AI/ARCHITECTURE.md` 第 4.7 节规定的全部 20 项标准错误码均存在于 `ErrorCodeSchema`。
2. `CreateTaskSchema` 正确区分 `mode: "natural"`（要求非空 `instruction`）与 `mode: "actions"`（要求非空 `actions` 数组），支持可选 `idempotencyKey`、`priority`、`delayMs`、`webhookUrl`。
3. `UnifiedTaskResultSchema` 包含 `ready`、`taskId`、`status`、`success`、`chromeId`、`tabId`、`model`、`engine`、`summary`、`data`、`verification`、`error`、`screenshot`、`artifacts`、`executionLog`、`completedAt`。
4. `EngineExecuteResponseSchema` 支持内联无状态产物回传（无需共享磁盘路径）。
5. TypeScript 类型检查和全部单元测试通过。

## Verification Commands
```bash
pnpm install
pnpm --filter @ai-browser/contracts typecheck
pnpm --filter @ai-browser/contracts test
```

## Risks and Assumptions
- Python 服务（`browser-use-worker`）将在 `TASK-020` 中定义对应 Pydantic 模型，需保持字段命名和枚举值与本包严格同步。

## Status
`DONE`
