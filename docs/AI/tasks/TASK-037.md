# TASK-037

## Objective
加固任务调度与控制面高可用性：实现启动/周期僵尸状态自愈对账、修复 `human_takeover` 并发竞态覆盖、为锁等待重排引入指数退避与排队超时熔断、启用可重试引擎异常的队列退避重试、优化引擎健康负载均衡与 SSE 心跳保活。

## Scope
- `services/api/src/tasks/kvdb-task.worker.ts`：
  - 启动时执行 `reconcileOrphanedState()`：释放无活跃锁的残留 `ai_busy` Chrome，将孤儿 `running`/`verifying` 任务重新入队或超时收敛。
  - 任务收尾更新 `controlMode` 前校验最新 Chrome 状态，若已进入 `human_takeover` 则严禁覆盖为 `idle`。
  - `rescheduleLater` 改为指数退避（`2s -> 4s -> 8s -> 16s -> 30s`）并检查任务排队等待上限（超过排队预算自动失败并清理），避免无限写库死循环。
  - `engineDispatcher.execute` 抛出可重试 `AppHttpException`（`retryable === true`）且未耗尽 `job.maxAttempts` 时直接上抛交由 `kvdb.taskQueue` 退避重试，而非立即判死。
- `services/api/src/chromes/chromes.service.ts`：新增 `reconcileChromeStatuses()`（从 `browser-manager` 同步真实容器存活状态）并在 `takeoverChrome` 支持显式保留接管态。
- `services/api/src/engines/engines.service.ts`：`resolveEngineForTask` 校验 `enabled`，默认自动路由优先选择 `status === "healthy"` 且负载率（`activeTasks / maxConcurrency`）最低的引擎实例。
- `services/api/src/tasks/tasks.service.ts`：`streamTaskEvents` 增加每 15s 一次 `heartbeat` SSE 保活事件。

## Allowed Files
- `services/api/src/tasks/{kvdb-task.worker,tasks.service}.ts`
- `services/api/src/chromes/chromes.service.ts`
- `services/api/src/engines/engines.service.ts`
- `services/api/test/{kvdb-task.worker,tasks.service,engines.service}.spec.ts`

## Dependencies
- `TASK-036`

## Inputs and Outputs
- **Inputs**：`KvdbTaskWorker`、`ChromesService`、`EnginesService`、`TasksService`。
- **Outputs**：具备崩溃自愈、无竞态 Takeover、智能退避重试、健康负载均衡与长连接保活的任务调度核心。

## Acceptance Criteria
1. `api` 重启后，无活跃锁的 `ai_busy` Chrome 自动恢复为 `idle`，孤儿 `running` 任务自动恢复处理。
2. AI 任务执行期间管理员触发 `takeover` 后，任务结束不会将 `controlMode` 覆盖回 `idle`。
3. 锁等待重排采用指数退避并在超时后收敛；可重试 `ENGINE_ERROR` 触发队列重试而非直接失败；SSE 定时输出心跳事件。
4. 单元测试与类型检查全部通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/api test
pnpm --filter @ai-browser/api typecheck
```

## Risks and Assumptions
- 启动对账需保证幂等与并发安全，避免多实例同时对账产生错误回滚（仅对未持有分布式锁的记录执行恢复）。

## Status
`DONE`
