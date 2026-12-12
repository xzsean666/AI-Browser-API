# TASK-025

## Objective
在 `services/web` 中实现任务中心（提交 `natural`/`actions` 任务、实时状态/SSE 日志、截图/验证结果查看、`waiting_*` 恢复与敏感操作审批）、模型配置页和引擎状态页。

## Scope
- 实现 `src/components/TaskSubmitForm.tsx` 与 `src/app/tasks/page.tsx`（异步提交表单：自然语言输入或 JSON Action DSL 编辑、目标 Chrome/Tab/Model/Engine/优先级配置；任务队列统计与列表过滤）。
- 实现 `src/app/tasks/[id]/page.tsx`（自动轮询/SSE 订阅异步状态更新，展示结构化 `data`、`verification` 详情、错误码与原因、最终截图预览、步骤日志，以及 `Cancel` / `Resume` / `Approve` / `Reject` 交互按钮）。
- 实现 `src/app/models/page.tsx`（模型列表含脱敏 Key、增删改、切换默认模型、点击测试连通性按钮）。
- 实现 `src/app/engines/page.tsx`（引擎列表、支持模式与健康状态、按模式切换默认引擎）。
- 编写任务表单与状态渲染单元测试。

## Allowed Files
- `services/web/src/components/TaskSubmitForm.tsx`（新建）
- `services/web/src/app/tasks/page.tsx`（新建）
- `services/web/src/app/tasks/[id]/page.tsx`（新建）
- `services/web/src/app/models/page.tsx`（新建）
- `services/web/src/app/engines/page.tsx`（新建）
- `services/web/test/task-ui.spec.ts`（新建测试）

## Dependencies
- `TASK-014`
- `TASK-016`
- `TASK-019`
- `TASK-023`

## Inputs and Outputs
- **Inputs**：`services/api` Tasks/Models/Engines/Artifacts 接口、`services/web` BFF 会话。
- **Outputs**：覆盖全部平台管理与任务观测需求的 Web 管理后台。

## Acceptance Criteria
1. 任务详情页在状态为 `waiting_login`/`waiting_verification` 时显示“去远程桌面处理并恢复任务 (`Resume`)”引导；在 `waiting_human` 时提供 `Approve` / `Reject` 按钮。
2. 模型编辑表单从不显示已保存的明文密钥，编辑时不填新密钥则保持原密钥不变。
3. 页面不报错且 TypeScript 编译、测试通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/web typecheck
pnpm --filter @ai-browser/web test -- task-ui.spec.ts
```

## Risks and Assumptions
- SSE 通过 BFF `/api/backend/tasks/:id/events` 流式透传（或采用 `fetch` ReadableStream），确保受 `httpOnly` Cookie 会话保护。

## Status
`DONE`
