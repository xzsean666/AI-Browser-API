# TASK-016

## Objective
在 `services/api` 中实现 `EnginesModule` 引擎注册表与 `EngineDispatcherClient`，从 `config/engines.yml` 同步静态引擎定义至 `kvdb`、利用 `kvdb-sdk` `queue.schedule()` 定期巡检引擎健康并提供标准引擎调用客户端。

## Scope
- 实现 `EnginesService`：启动时读取 `config/engines.yml` 对 `kvdb` `engines` 表执行 upsert（仅更新端点 URL 与能力元数据，不覆盖已保存的默认引擎标记），支持按模式切换默认引擎，并注册 `queue.schedule()` 定时巡检引擎健康。
- 实现 `EnginesController`：暴露 `GET /api/v1/engines`、`GET /api/v1/engines/:id`、`PUT /api/v1/engines/default`。
- 实现 `EngineDispatcherClient`：向目标引擎服务发起 `GET /health`、`POST /v1/execute` 与 `POST /v1/tasks/:taskId/cancel` 请求，并统一携带 `X-Internal-Token` 认证头。
- 注册 `EnginesModule` 至 `app.module.ts`，编写种子同步与调度客户端单元测试。

## Allowed Files
- `services/api/src/engines/engines.service.ts`（新建）
- `services/api/src/engines/engines.controller.ts`（新建）
- `services/api/src/engines/engine-dispatcher.client.ts`（新建）
- `services/api/src/engines/engines.module.ts`（新建）
- `services/api/src/app.module.ts`（修改）
- `services/api/test/engines.service.spec.ts`（新建测试）
- `services/api/test/engine-dispatcher.client.spec.ts`（新建测试）

## Dependencies
- `TASK-003`
- `TASK-005`
- `TASK-006`

## Inputs and Outputs
- **Inputs**：`config/engines.yml`、`KvdbModule`、`packages/contracts`。
- **Outputs**：引擎注册查询、默认切换、定时健康巡检与统一底层引擎通信客户端。

## Acceptance Criteria
1. 重启同步 `config/engines.yml` 时不会覆盖管理员在数据库中已修改的默认引擎选择。
2. `PUT /api/v1/engines/default` 校验引擎必须支持对应模式（`natural` 或 `actions`），不支持则拒绝返回 400。
3. `EngineDispatcherClient` 携带 `X-Internal-Token`，异常时统一映射为 `ENGINE_ERROR`。
4. 单元测试与构建通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/api build
pnpm --filter @ai-browser/api test -- engines.service.spec.ts engine-dispatcher.client.spec.ts
```

## Risks and Assumptions
- `config/engines.yml` 若通过 YAML 解析需要轻量包（如 `yaml`），仅在明确需要时引入。

## Status
`DONE`
