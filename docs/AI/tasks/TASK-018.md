# TASK-018

## Objective
基于 `kvdb-sdk` 实现持久化任务消费执行器 `KvdbTaskWorker`（`db.worker()` + 非阻塞 `db.acquireLock()` Chrome 互斥 + `autoHeartbeat` 长任务续租）、分块产物服务 `ArtifactStorageService`（`putBlob`/`getBlob`）及人工恢复/审批接口（`resume`、`approve`、`reject`、可选 Webhook）。

## Scope
- 实现 `ArtifactStorageService`：使用 `kvdb` `artifacts` 表 `putBlob()` / `getBlob()` 存储来自 Engine Worker 响应的截图/快照（带可控 `ttlMs` 过期清理），并暴露 `GET /api/v1/artifacts/:id` 流式下载。
- 实现 `KvdbTaskWorker`：
  - 通过 `db.worker("browser_tasks", handler, { concurrency, autoHeartbeat: true, visibilityTimeoutMs })` 消费异步任务；
  - 执行前校验 `tasks.status !== "cancelled"` 与 `chrome.controlMode === "idle"`，并尝试非阻塞 `db.acquireLock("chrome:" + chromeId, { waitTimeoutMs: 0, autoHeartbeat: true })`；若被占用或处于 `human_takeover`，立即 `taskQueue.push(..., { delayMs: 2000 })` 重排并不占死消费槽位；
  - 调度 `EngineDispatcherClient.execute()` -> 保存产物 Blob -> 处理 `needs_human`（置任务为 `waiting_*` 并置 Chrome 为 `paused_waiting_human`，随即正常退出释放 Worker 槽位）；完成后如有 `webhookUrl` 发起异步通知（含 SSRF 保护）。
- 在 `TasksService` 与 `TasksController` 增加 `POST /api/v1/tasks/:id/resume`、`approve`、`reject`（校验后将任务重新 `queue.push()` 入队继续执行）。
- 编写基于内存 SQLite 的 Worker 锁重排、Blob 读写与人工恢复单元测试。

## Allowed Files
- `services/api/src/tasks/artifact-storage.service.ts`（新建）
- `services/api/src/tasks/kvdb-task.worker.ts`（新建）
- `services/api/src/tasks/tasks.service.ts`（修改）
- `services/api/src/tasks/tasks.controller.ts`（修改）
- `services/api/src/tasks/tasks.module.ts`（修改）
- `services/api/test/kvdb-task.worker.spec.ts`（新建测试）
- `services/api/test/artifact-storage.service.spec.ts`（新建测试）

## Dependencies
- `TASK-015`
- `TASK-017`

## Inputs and Outputs
- **Inputs**：`TasksModule`、`KvdbModule`（`worker`/`acquireLock`/`putBlob`）、`EngineDispatcherClient`、`ModelsModule`、`ChromesModule`。
- **Outputs**：高并发不阻塞的任务消费者、跨实例可共享的 Blob 产物存储与人机挂起/恢复闭环。

## Acceptance Criteria
1. 同 Chrome 多任务排队时不会出现并发争抢浏览器，也不会因等待锁而堵死其他 Chrome 任务的消费槽位。
2. 引擎返回 `needs_human` 时释放 Worker 槽位并切入对应 `waiting_*` 状态；调用 `/resume` 或 `/approve` 后重新入队继续，`/reject` 则标记 `HUMAN_REJECTED` 并记入 `audit_logs`。
3. `ArtifactStorageService` 能通过 `putBlob`/`getBlob` 正确存取图片/文本并校验格式及大小上限。
4. 单元测试与编译通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/api build
pnpm --filter @ai-browser/api test -- kvdb-task.worker.spec.ts artifact-storage.service.spec.ts
```

## Risks and Assumptions
- 此阶段任务执行后先汇总基础结果；Rule/LLM 分层验证将在 `TASK-019` 注入 `KvdbTaskWorker`。

## Status
`DONE`
