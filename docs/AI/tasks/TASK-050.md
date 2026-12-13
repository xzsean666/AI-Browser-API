# TASK-050

## Objective
将 `ProxiesModule` 挂载到 `AppModule`，并在 `ChromesModule` / `ChromesService` 实现单 Chrome 默认直连（`proxyUrl: null`）、指定 Proxy 创建及运行时无损重建容器切换代理。

## Scope
- `services/api/src/proxies/proxies.module.ts`：定义并导出 `ProxiesModule`。
- `services/api/src/chromes/chromes.module.ts` & `services/api/src/app.module.ts`：注入并注册 `ProxiesModule`。
- `services/api/src/chromes/chromes.service.ts`：创建 Chrome 时解析 `proxyId`（默认直连传 `proxyUrl: null`）；`updateChrome` 切换 `proxyId` 时在非 `ai_busy` 下调用 `recreateChrome` 无损切换并同步 `proxyLabel`。

## Allowed Files
- `services/api/src/proxies/proxies.module.ts`
- `services/api/src/chromes/{chromes.module,chromes.service}.ts`
- `services/api/src/app.module.ts`
- `services/api/test/chromes.service.spec.ts`

## Dependencies
- `TASK-049`

## Inputs and Outputs
- **Inputs**：`TASK-049` 的 `ProxiesService` 与 `BrowserManagerClient.recreateChrome`。
- **Outputs**：完整的 Chrome-Proxy 绑定与无损热切换后端闭环。

## Acceptance Criteria
1. 未指定 `proxyId` 创建 Chrome 显式下发 `proxyUrl: null`（直连）。
2. 修改 `proxyId` 触发 `recreateChrome` 并保留 Profile；`ai_busy` 时返回 `409`。
3. `services/api` 全部单测、typecheck 与 build 通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/api test && pnpm --filter @ai-browser/api typecheck && pnpm --filter @ai-browser/api build
```

## Risks and Assumptions
- 运行中切换某单个 Chrome 的代理仅重建该 Chrome 容器，不影响其他容器或任务队列。

## Status
`DONE`
