# TASK-032

## Objective
全面规范项目持久化存储布局：取消 Docker Named Volumes，将数据库（SQLite / PostgreSQL）与全部浏览器持久化数据（Chrome 及可扩展多浏览器 Profile / Downloads）统一收敛至项目根目录 `./data/` 下的结构化目录。

## Scope
- `packages/contracts/src/schemas.ts`：为 Profile / Chrome DTO 与创建契约增加向后兼容的可选 `browserType`（默认 `"chrome"`）与 `storagePath`。
- `services/browser-manager`：从 Docker Named Volume 切换为 `./data/browsers/<browserType>/{profiles,downloads}` 宿主机绑定挂载；支持 `HOST_DATA_DIR` 显式配置与容器自检（`resolveSelfBindSource`）自动识别宿主机路径；严格校验标识符与目录边界。
- `services/api`：透传 `browserType` 并存储规范化持久化路径 `./data/browsers/<browserType>/profiles/<profileId>`；阻止不同 `browserType` 误绑定同一个 Profile。
- `docker-compose.yml` 与 `.env.example`：移除顶层 `volumes:`，使用 `./data/kvdb`、`./data/postgres`（Postgres 18 `/var/lib/postgresql`）、`./data` 绑定挂载，并配置 `data-init` 一次性初始化目录及 `1000:1000` 权限。

## Allowed Files
- `packages/contracts/src/schemas.ts`
- `services/browser-manager/src/{docker-client,profile-volumes,chrome-lifecycle,server}.ts`
- `services/browser-manager/src/routes/chromes.ts`
- `services/api/src/{browser-manager/browser-manager.client,profiles/profiles.service,chromes/chromes.service,kvdb/schemas}.ts`
- `docker-compose.yml`
- `.env.example`
- `services/browser-manager/test/*.spec.ts`
- `services/api/test/{profiles.service,chromes.service,kvdb.service}.spec.ts`

## Dependencies
- `TASK-031`

## Inputs and Outputs
- **Inputs**：V1 现有 `docker-compose.yml`、`browser-manager`、`api` 与 `packages/contracts`。
- **Outputs**：统一 `./data/{kvdb,postgres,browsers/<browserType>/{profiles,downloads}}` 宿主机持久化目录结构与完整单元测试覆盖。

## Acceptance Criteria
1. `docker-compose.yml` 不再声明或挂载命名卷（`ai_browser_kvdb_data`、`ai_browser_postgres_data`），全部持久化均落在 `./data/`。
2. `browser-manager` 创建 Chrome 时绑定 `${HOST_DATA_DIR}/browsers/chrome/profiles/<profileId>:/data/profile` 与 `.../downloads/<chromeId>:/data/downloads`，删除 Chrome 保留 Profile 目录，删除 Profile 时校验无容器引用后移除目录。
3. 支持任意合法 `browserType`（如 `"chrome"`、`"firefox"` 等）按 `./data/browsers/<browserType>/...` 隔离持久化。
4. 工作区单元测试与类型检查全部通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/contracts build
pnpm --filter @ai-browser/browser-manager test
pnpm --filter @ai-browser/api test
pnpm -r --if-present typecheck
```

## Risks and Assumptions
- 宿主机运行 `docker compose` 时需确保非 root 容器（uid `1000`）可读写 `./data/kvdb` 与 `./data/browsers`，由 `data-init` 在服务启动前自动确保目录与属主。

## Status
`DONE`
