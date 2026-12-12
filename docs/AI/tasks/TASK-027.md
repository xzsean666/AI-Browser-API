# TASK-027

## Objective
将全套服务（`api`、`web`、`browser-manager`、`playwright-worker`、`browser-use-worker`、`docker-socket-proxy` 与可选 `postgres`）集成至 `docker-compose.yml`，并执行异步 E2E 冒烟验证。

## Scope
- 更新根目录 `docker-compose.yml` 接入全部业务服务容器、健康检查依赖顺序（`docker-socket-proxy` / `postgres` -> `browser-manager` -> `api` -> `workers` / `web`）、`config/engines.yml` 只读挂载及三层网络隔离（`edge`、`data`、`control`、`browsers`）。
- 编写本地离线可控的端到端冒烟测试 `tests/e2e/smoke.spec.ts` 与测试夹具 `tests/e2e/fixtures/mock-target.html`，验证完整异步闭环：
  1. `GET /api/v1/health` 正常（返回 `kvdb` 驱动状态与 metrics）；
  2. 创建空白 Profile -> 创建并启动 Chrome -> 查看 Tabs -> 新建 Tab；
  3. 提交 `actions` 模式任务并确认 `POST /api/v1/tasks` 立即返回 `202 Accepted`（`< 500ms`）；
  4. 轮询 `GET /api/v1/tasks/:id` 与 `GET /api/v1/tasks/:id/result` 直至 `ready: true` 且 `status: "success"`；
  5. 通过 `GET /api/v1/artifacts/:id` 下载 `kvdb` Blob 截图；
  6. 删除 Chrome 容器并验证 Profile 依然保留且可重新绑定启动。

## Allowed Files
- `docker-compose.yml`（修改）
- `tests/e2e/smoke.spec.ts`（新建测试）
- `tests/e2e/fixtures/mock-target.html`（新建测试夹具）

## Dependencies
- `TASK-026`

## Inputs and Outputs
- **Inputs**：全部构建完成的服务镜像与基础设施配置。
- **Outputs**：精简一键启动的全栈 Compose 编排与通过验证的异步 E2E 闭环。

## Acceptance Criteria
1. `docker compose config` 合法，各引擎 Worker 保持无状态运行，全栈容器健康就绪。
2. `tests/e2e/smoke.spec.ts` 全流程通过，验证 `202` 异步响应、轮询拿结果、Blob 下载与 Chrome 重建延续 Profile。
3. 全部工作区既有单元测试与类型检查依然通过。

## Verification Commands
```bash
docker compose config --quiet
docker compose up -d --build
pnpm test:e2e -- smoke.spec.ts
```

## Risks and Assumptions
- E2E 测试夹具服务需绑定至 `ai-browser-browsers` 网络，避免依赖外部互联网环境。

## Status
`DONE`
