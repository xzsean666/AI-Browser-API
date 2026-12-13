# TASK-052

## Objective
在 Web 控制台接入 Chrome 创建/列表/详情页的 Proxy 选择与无损切换能力，并同步更新 `docs/api.md`、`docs/deployment.md` 与 AI 项目状态文档。

## Scope
- `services/web/src/components/ChromeForm.tsx`：新增 Outbound Proxy 下拉（默认 `Direct (No Proxy)`）。
- `services/web/src/app/chromes/page.tsx` & `services/web/src/app/chromes/[id]/page.tsx`：展示每个 Chrome 的代理标签与行内/详情页下拉切换（调用 `updateChrome` 触发无损容器重建）。
- `services/web/test/chrome-ui.spec.ts`：覆盖 `proxyId` 构建载荷。
- `docs/api.md`、`docs/deployment.md`：同步 `/api/v1/proxies`、`PUT /api/v1/chromes/:id` 及 `BUILD_HTTP_PROXY` / `BUILD_HTTPS_PROXY` 文档。

## Allowed Files
- `services/web/src/components/ChromeForm.tsx`
- `services/web/src/app/chromes/{page,[id]/page}.tsx`
- `services/web/test/chrome-ui.spec.ts`
- `docs/{api,deployment}.md`
- `docs/AI/{TASK_INDEX,SESSION_STATE}.md`

## Dependencies
- `TASK-051`

## Inputs and Outputs
- **Inputs**：`TASK-051` 的 `/proxies` 与 `ApiClient` 方法。
- **Outputs**：完整的 Web Chrome-Proxy 配置闭环与同步文档。

## Acceptance Criteria
1. 创建 Chrome 默认直连；列表与详情页可单独切换每个 Chrome 的代理而不影响其他容器。
2. 全量测试、Typecheck、Lint 与生产构建通过。

## Verification Commands
```bash
pnpm test && pnpm typecheck && pnpm lint && pnpm build
```

## Risks and Assumptions
- 无。

## Status
`DONE`
