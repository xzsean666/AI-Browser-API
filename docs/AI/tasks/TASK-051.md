# TASK-051

## Objective
在 Web 控制台新增 `/proxies` 独立代理管理页面、导航栏入口及 `BrowserApiClient` 代理接口封装，支持极简本地端口（如 `1080` / `1081`）录入、自定义代理 URL、TCP 连通性探测及使用计数展示。

## Scope
- `services/web/src/lib/api-client.ts`：新增 `listProxies` / `getProxy` / `createProxy` / `updateProxy` / `deleteProxy` / `testProxy`。
- `services/web/src/lib/ui-helpers.ts`、`services/web/src/components/{Icons,AppShell}.tsx`：新增 `ProxyIcon` 与 `/proxies` 导航入口。
- `services/web/src/app/proxies/page.tsx`：代理管理台（Local Port / Custom URL 双模式、Test 探测、编辑、删除二次确认与绑定 Chrome 展示）。

## Allowed Files
- `services/web/src/lib/{api-client,ui-helpers}.ts`
- `services/web/src/components/{AppShell,Icons}.tsx`
- `services/web/src/app/proxies/page.tsx`
- `services/web/test/api-client.spec.ts`

## Dependencies
- `TASK-050`

## Inputs and Outputs
- **Inputs**：`TASK-050` 后端 `/api/v1/proxies` 接口。
- **Outputs**：独立可交互的 Web 代理管理页面。

## Acceptance Criteria
1. `/proxies` 支持只填端口添加本地代理并测试连通性。
2. `web` 单测、Typecheck、ESLint 与 Next.js build 通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/web test && pnpm --filter @ai-browser/web typecheck && pnpm --filter @ai-browser/web build
```

## Risks and Assumptions
- Chrome 实例的代理选择与切换 UI 将在 `TASK-052` 接入。

## Status
`DONE`
