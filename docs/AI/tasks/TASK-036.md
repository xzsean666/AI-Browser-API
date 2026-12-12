# TASK-036

## Objective
扩展 `@ai-browser/contracts` 共享契约：支持人机恢复上下文（`resumeContext`）、严格验证标记（`strictVerification` / `degraded`）、Prompt 快捷模板 DTO 与统一 `{{var}}` 模板渲染工具，以及 Chrome 下载文件列表 DTO。

## Scope
- `packages/contracts/src/schemas.ts`：
  - 为 `EngineExecuteRequestSchema` 增加 `resumeContext`（`humanNote`, `approved`, `pausedAtStep`, `finalUrl`）。
  - 为 `CreateTaskSchema` 增加 `strictVerification`（默认 `false`），为 `VerificationResultSchema` 增加可选 `degraded`。
  - 新增 `PromptTemplateSchema`、`CreatePromptTemplateSchema`、`UpdatePromptTemplateSchema`、`RenderPromptTemplateSchema` 及 `extractTemplateVariables` / `renderPromptTemplate` 纯函数工具（供 API 与 Web 复用，避免重复逻辑）。
  - 新增 `ChromeDownloadFileSchema`。
- `packages/contracts/src/index.ts`：导出新增类型与模板辅助函数。
- `packages/contracts/tests/schemas.spec.ts`：补充契约与模板渲染单测。

## Allowed Files
- `packages/contracts/src/{schemas,index}.ts`
- `packages/contracts/tests/schemas.spec.ts`

## Dependencies
- `TASK-035`

## Inputs and Outputs
- **Inputs**：现有 `@ai-browser/contracts` 契约定义。
- **Outputs**：覆盖高可用恢复上下文、Prompt 模板与下载管理的新增 Zod Schema、TS 类型与共享工具函数。

## Acceptance Criteria
1. `EngineExecuteRequestSchema`、`CreateTaskSchema`、`VerificationResultSchema` 保持向后兼容，新增字段均可选。
2. `extractTemplateVariables` 与 `renderPromptTemplate` 正确处理 `{{var}}` 提取、替换与缺省校验。
3. `contracts` 构建、类型检查与单元测试全部通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/contracts build
pnpm --filter @ai-browser/contracts typecheck
pnpm --filter @ai-browser/contracts test
```

## Risks and Assumptions
- 模板变量渲染仅做纯文本替换，严禁执行任何表达式或脚本，防止注入风险。

## Status
`DONE`
