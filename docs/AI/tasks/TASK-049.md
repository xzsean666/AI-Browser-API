# TASK-049

## Objective
在 `services/api` 新增 `kvdb.proxies` 多键表、`BrowserManagerClient` 代理/重建客户端方法，以及 `ProxiesService` / `ProxiesController`（支持本地端口极简录入、密文账密与连通性探测）。

## Scope
- `services/api/src/kvdb/schemas.ts`：`PROXIES_SCHEMA`、`ProxyRecordValue`，以及 `ChromeRecordValue.proxyId`。
- `services/api/src/kvdb/kvdb.service.ts`：注册 `proxies` MultiKeyTable（`autoBatch: false`）。
- `services/api/src/browser-manager/browser-manager.client.ts`：扩展 `createChrome` 代理参数，新增 `recreateChrome` 与 `testProxyConnectivity`。
- `services/api/src/proxies/{proxies.service,proxies.controller}.ts`：实现 Proxy CRUD、加密存储、脱敏 DTO、使用中删除拦截与连通性测试。

## Allowed Files
- `services/api/src/kvdb/{schemas,kvdb.service}.ts`
- `services/api/src/browser-manager/browser-manager.client.ts`
- `services/api/src/proxies/{proxies.service,proxies.controller}.ts`
- `services/api/test/proxies.service.spec.ts`

## Dependencies
- `TASK-048`

## Inputs and Outputs
- **Inputs**：`TASK-048` 契约与 `browser-manager` 内部探测/重建接口。
- **Outputs**：完整的代理配置数据层与 `/api/v1/proxies` 服务逻辑。

## Acceptance Criteria
1. 仅传 `{ port: 1080 }` 自动生成 `Local HTTP :1080` 与 `http://host.docker.internal:1080`。
2. `custom_url` 账密加密存库且 DTO 仅返回 `urlMasked`。
3. 已绑定 Chrome 的代理删除返回 `409`；`testProxy` 持久保存探测状态。

## Verification Commands
```bash
pnpm --filter @ai-browser/api test && pnpm --filter @ai-browser/api typecheck
```

## Risks and Assumptions
- NestJS 模块 wiring 与 `ChromesService` 集成在 `TASK-050` 完成。

## Status
`DONE`
