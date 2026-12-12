# TASK-042

## Objective
实现 Prompt 快捷模板管理模块（`TemplatesModule`）：基于 `kvdb` 持久化自定义模板、启动自动播种高频实用内置预设模板、支持 CRUD 与 `{{var}}` 渲染接口。

## Scope
- `services/api/src/kvdb/{schemas,kvdb.service}.ts`：新增 `PROMPT_TEMPLATES_SCHEMA` 与 `promptTemplates` 表。
- `services/api/src/templates/templates.service.ts`：
  - 启动时幂等播种 5 个高实用内置预设模板（仅当不存在同 ID 记录时写入，不覆盖用户修改）：
    - 页面结构化信息提取（`natural`）
    - 登录态检测与人工接管引导（`natural`）
    - 表单智能填写并在提交前审批（`natural`）
    - 表格/列表数据抓取（`natural`）
    - 确定性页面快照与截图（`actions`）
  - 提供 `listTemplates`（支持按 `mode` / `category` 过滤）、`getTemplate`、`createTemplate`、`updateTemplate`、`deleteTemplate`、`renderTemplate`（使用 `@ai-browser/contracts` 共享渲染函数）。
- `services/api/src/templates/templates.controller.ts`：统一暴露 `/api/v1/templates` REST 接口并导出 `TemplatesModule`（保持紧凑无冗余文件）。
- `services/api/src/app.module.ts`：导入 `TemplatesModule`。

## Allowed Files
- `services/api/src/kvdb/{schemas,kvdb.service}.ts`
- `services/api/src/templates/{templates.service,templates.controller}.ts`
- `services/api/src/app.module.ts`
- `services/api/test/templates.service.spec.ts`

## Dependencies
- `TASK-036`, `TASK-041`

## Inputs and Outputs
- **Inputs**：`KvdbService`、共享模板契约与渲染工具。
- **Outputs**：开箱即用且支持自定义的 `/api/v1/templates` 快捷模板 API。

## Acceptance Criteria
1. 服务启动后自动拥有 5 个内置实用模板，重复启动不会覆盖用户已有编辑。
2. 支持模板增删改查、分类筛选与 `POST /api/v1/templates/:id/render` 变量渲染。
3. 单元测试与类型检查通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/api test
pnpm --filter @ai-browser/api typecheck
```

## Risks and Assumptions
- 内置预设模板 ID 以 `tpl_` 开头，允许用户修改内容或新建自定义模板。

## Status
`DONE`
