# TASK-041

## Objective
加强控制面 API 的生产级安全防呆与 Chrome Downloads 对外能力：在生产模式拒绝使用默认占位密钥启动、加固反代 IP 限流信任边界，并在 `ChromesModule` 暴露下载文件列表/下载/删除接口。

## Scope
- `services/api/src/app.module.ts`：在 `NODE_ENV === "production"`（且非显式测试开关）校验 `API_TOKENS`、`INTERNAL_SERVICE_TOKEN`、`APP_ENCRYPTION_KEY` 不得使用 `.env.example` 公开占位符，防止生产误带默认密钥上线；增加 `TRUST_PROXY` 配置项。
- `services/api/src/common/api-auth.guard.ts`：仅当 `TRUST_PROXY=true` 时才采信 `X-Forwarded-For`（防止伪造 Header 绕过限流），并从 Token 摘要派生轻量 `clientActor` 标识挂载到请求上下文用于审计溯源。
- `services/api/src/browser-manager/browser-manager.client.ts`：新增 `listDownloads`、`fetchDownloadFile`、`deleteDownloadFile` 方法。
- `services/api/src/chromes/{chromes.service,chromes.controller}.ts`：新增 `GET /api/v1/chromes/:id/downloads`、`GET /api/v1/chromes/:id/downloads/:filename`（安全 `Content-Disposition: attachment`）与 `DELETE /api/v1/chromes/:id/downloads/:filename`。

## Allowed Files
- `services/api/src/{app.module.ts,common/api-auth.guard.ts}`
- `services/api/src/browser-manager/browser-manager.client.ts`
- `services/api/src/chromes/{chromes.service,chromes.controller}.ts`
- `services/api/test/{api-auth.guard,chromes.service,chromes.controller}.spec.ts`

## Dependencies
- `TASK-040`

## Inputs and Outputs
- **Inputs**：`TASK-040` 内部 Downloads 接口与 `ApiAuthGuard`/`ApiConfigModule`。
- **Outputs**：生产安全防呆校验、不可伪造限流、以及 Chrome 下载文件外部 REST 接口。

## Acceptance Criteria
1. `NODE_ENV=production` 传入示例占位密钥时 `validateApiEnv` 直接抛出明确配置错误；非可信代理模式下忽略伪造 `X-Forwarded-For`。
2. `/api/v1/chromes/:id/downloads` 系列接口可正常列出、流式下载与删除 Chrome 下载目录文件，并拒绝非法文件名。
3. API 单元测试与类型检查全部通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/api test
pnpm --filter @ai-browser/api typecheck
```

## Risks and Assumptions
- 本地 Docker Compose E2E 测试默认使用 `NODE_ENV=production` 与 `.env.example` 占位 Token 时，需注意在 `docker-compose.yml` 中保持 `ALLOW_INSECURE_DEFAULTS=true` 仅用于本地 `dev` 演示或显式文档标注上线前必须关闭/替换。

## Status
`DONE`
