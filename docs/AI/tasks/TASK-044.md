# TASK-044

## Objective
在 Web 管理后台上线 Prompt 快捷模板功能与可复用任务高级参数，零冗余集成到 `/templates`、`/tasks` 与 `/chromes/[id]` AI 浏览器操作台。

## Scope
- `services/web/src/lib/ui-helpers.ts`：增加模板导航项（`/templates`）及模板变量/任务高级参数构建辅助函数（消除 `TaskSubmitForm` 与 `chromes/[id]` 间重复逻辑）。
- `services/web/src/components/PromptTemplateBar.tsx`：单一可复用组件，支持在 `/chromes/[id]` 与 `/tasks` 一键选择模板、内联填写 `{{var}}` 变量并应用到输入框，或将当前指令一键存为快捷模板。
- `services/web/src/app/templates/page.tsx`：Prompt 快捷模板管理台（查看内置预设与自定义模板、新建/编辑/删除、实时变量预览）。
- `services/web/src/components/TaskSubmitForm.tsx` & `services/web/src/app/chromes/[id]/page.tsx`：集成 `PromptTemplateBar`，并添加紧凑可折叠“Advanced Options”（`timeoutMs`, `maxSteps`, `verificationMode`, `strictVerification`, `sensitiveActions`, `webhookUrl`）。

## Allowed Files
- `services/web/src/lib/ui-helpers.ts`
- `services/web/src/components/{PromptTemplateBar,TaskSubmitForm}.tsx`
- `services/web/src/app/templates/page.tsx`
- `services/web/src/app/chromes/[id]/page.tsx`
- `services/web/test/task-ui.spec.ts`

## Dependencies
- `TASK-042`, `TASK-043`

## Inputs and Outputs
- **Inputs**：`TASK-042` 模板 API 与 `TASK-043` 客户端方法。
- **Outputs**：全栈 Prompt 快捷模板管理与图形化快捷调用能力，以及统一的任务高级参数配置体验。

## Acceptance Criteria
1. 操作员可在 `/templates` 管理模板，并在 `/chromes/[id]` 和 `/tasks` 一键套用模板及替换变量下发任务。
2. 两个派发入口均支持展开配置高级参数且无重复表单构建代码。
3. Web 单测、Typecheck、ESLint 与 Next.js 构建通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/web test
pnpm --filter @ai-browser/web typecheck
pnpm --filter @ai-browser/web build
```

## Risks and Assumptions
- 所有模板渲染结果均作为纯字符串指令或校验后的 Action JSON 提交，与现有强类型 DTO 一致。

## Status
`DONE`
