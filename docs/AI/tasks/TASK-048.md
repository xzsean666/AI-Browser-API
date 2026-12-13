# TASK-048

## Objective
拆分 Docker 镜像构建代理与 Chrome 运行时代理，并在 `@ai-browser/contracts` 与 `services/browser-manager` 实现单 Chrome 代理配置、无损容器重建及 TCP 连通性探测。

## Scope
- `packages/contracts/src/schemas.ts`：新增 Proxy 契约与脱敏/拼装工具；`CreateChromeSchema`、`UpdateChromeSchema`、`ChromeDtoSchema` 扩展 `proxyId`（默认 `null` 直连）与 `proxyLabel`。
- `services/browser-manager/src/chrome-lifecycle.ts`：`createChrome` 支持显式 `proxyUrl`/`proxyBypass`（`null` 强制直连）；新增 `recreateChrome`（CDP 刷盘保留 Profile 后重建容器）与 `testProxyConnectivity`。
- `services/browser-manager/src/routes/chromes.ts`：暴露代理参数、`POST /internal/chromes/:id/recreate` 与 `POST /internal/proxies/test`。
- `docker-compose.yml` & `.env.example`：增加可选 `BUILD_HTTP_PROXY`/`BUILD_HTTPS_PROXY`/`BUILD_NO_PROXY` 构建参数并与运行时 Chrome 代理区分。

## Allowed Files
- `packages/contracts/src/schemas.ts`, `packages/contracts/tests/schemas.spec.ts`
- `services/browser-manager/src/{chrome-lifecycle,routes/chromes}.ts`, `services/browser-manager/test/chrome-routes.spec.ts`
- `docker-compose.yml`, `.env.example`

## Dependencies
- `TASK-047`

## Inputs and Outputs
- **Inputs**：单 Chrome 按需选择 Proxy / 直连与镜像构建代理隔离需求。
- **Outputs**：可按容器隔离注入/无损切换 `CHROME_PROXY` 的 `browser-manager` 与共享 Proxy 契约。

## Acceptance Criteria
1. `proxyUrl: null` 创建直连 Chrome 容器（不回退全局 `CHROME_PROXY`）。
2. `recreateChrome` 优雅刷盘后重建容器，保留 Profile 目录且切换到新代理。
3. `/internal/proxies/test` 准确探测 TCP 端口可达性。

## Verification Commands
```bash
pnpm --filter @ai-browser/contracts test && pnpm --filter @ai-browser/contracts build
pnpm --filter @ai-browser/browser-manager test && pnpm --filter @ai-browser/browser-manager typecheck && pnpm --filter @ai-browser/browser-manager build
```

## Risks and Assumptions
- 宿主机本地代理端口需允许局域网/Docker 网桥访问，方可通过 `host.docker.internal:<port>` 联通。

## Status
`DONE`
