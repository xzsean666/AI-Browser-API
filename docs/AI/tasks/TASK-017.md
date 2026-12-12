# TASK-017

## Objective
在 `services/api` 中实现全异步的 `TasksModule`（基于 `kvdb-sdk` 物理表、`db.queue("browser_tasks")`、`db.idempotent()` 与 `table.watch()`/`db.pubsub()`）：提交立即返回 `202 Accepted`，并提供轻量轮询状态、统一结果、队列统计、SSE 订阅及取消接口。

## Scope
- 实现 `TasksService`：
  - 创建任务（`createTask`）：校验 Chrome/Tab/Engine/Model 有效性 -> 使用 `db.idempotent()` 防重（当提供 `idempotencyKey` 时）-> 写入 `tasks` 表（`status = "queued"`）-> 调用 `taskQueue.push(payload, { priority, delayMs, attempts })` -> **立即返回 `202 Accepted`**（含 `taskId`, `statusUrl`, `resultUrl`, `eventsUrl`）；
  - 分页查询任务列表（`findRecords` 命中物理索引）、查询队列统计（`taskQueue.getStats()`）、查询单任务轻量状态与统一结果 JSON（含 `ready: boolean`）；
  - 取消任务（在 `tasks` 表原子标记 `status = "cancelled"`，并经 `db.pubsub()` 广播或通知 `EngineDispatcherClient.cancel(taskId)`）。
- 实现 `TasksController`：
  - `POST /api/v1/tasks`（返回 HTTP `202`）
  - `GET /api/v1/tasks`、`GET /api/v1/tasks/stats`、`GET /api/v1/tasks/:id`、`GET /api/v1/tasks/:id/result`
  - `GET /api/v1/tasks/:id/events`（SSE：结合 `tasksTable.watch(id)` / `pubsub` 实时推送进度与状态）
  - `POST /api/v1/tasks/:id/cancel`
- 注册 `TasksModule` 至 `app.module.ts`，编写幂等提交、异步状态查询与取消单元测试。

## Allowed Files
- `services/api/src/tasks/tasks.service.ts`（新建）
- `services/api/src/tasks/tasks.controller.ts`（新建）
- `services/api/src/tasks/tasks.module.ts`（新建）
- `services/api/src/app.module.ts`（修改）
- `services/api/test/tasks.service.spec.ts`（新建测试）
- `services/api/test/tasks.controller.spec.ts`（新建测试）

## Dependencies
- `TASK-011`
- `TASK-014`
- `TASK-016`

## Inputs and Outputs
- **Inputs**：`ChromesModule`、`ModelsModule`、`EnginesModule`、`KvdbModule`（`Queue` / `idempotent` / `watch` / `pubsub`）。
- **Outputs**：100% 非阻塞全异步任务 API 入口与轮询/SSE 状态面。

## Acceptance Criteria
1. `POST /api/v1/tasks` 永不等待浏览器执行完成，直接返回 HTTP `202 Accepted` 与完整查询链接。
2. 相同 `idempotencyKey` 并发或重复提交只生成并入队 1 个任务，返回一致 `taskId`。
3. 取消尚未出队的 `queued` 任务直接将 `tasks.status` 置为 `cancelled`；已运行的任务触发引擎 `/cancel` 并更新状态。
4. 构建与全部单测通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/api build
pnpm --filter @ai-browser/api test -- tasks.service.spec.ts tasks.controller.spec.ts
```

## Risks and Assumptions
- 此阶段任务入队后尚未挂载消费 Worker（将在 `TASK-018` 通过 `db.worker()` 挂载消费与锁控逻辑）。

## Status
`DONE`
