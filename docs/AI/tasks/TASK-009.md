# TASK-009

## Objective
在 `services/browser-manager` 中实现 Chrome 容器完整生命周期接口（创建/启动/停止/重启/删除/状态探活）及基于 CDP 的标签页（Tab）查询、新建与关闭内部接口。

## Scope
- 实现 `chrome-lifecycle.ts`：创建挂载受管 Named Volume（`ai-browser-profile-<profileId>` -> `/data/profile`，`ai-browser-downloads-<chromeId>` -> `/data/downloads`）的 `chrome-base` 容器，**仅接入 `ai-browser-browsers` 网络**；支持启动、停止、重启、删除（默认保留 Profile 卷）；启动后轮询 `/json/version` 等待 CDP 就绪。
- 实现 `cdp-client.ts`：封装对目标容器内部 HTTP/WS CDP 接口的调用（`GET /json/list`、`PUT /json/new`、`GET /json/close/:targetId`、`GET /json/version`）。
- 实现内部 HTTP 路由 `routes/chromes.ts` 并挂载至 `server.ts`：
  - `POST /internal/profiles/:profileId/ensure` / `DELETE /internal/profiles/:profileId`
  - `POST /internal/chromes`、`GET /internal/chromes/:id/status`、`POST /internal/chromes/:id/{start,stop,restart}`、`DELETE /internal/chromes/:id`
  - `GET/POST /internal/chromes/:id/tabs`、`DELETE /internal/chromes/:id/tabs/:tabId`
- 编写基于 Mock Docker/CDP 的单元测试。

## Allowed Files
- `services/browser-manager/src/chrome-lifecycle.ts`（新建）
- `services/browser-manager/src/cdp-client.ts`（新建）
- `services/browser-manager/src/routes/chromes.ts`（新建）
- `services/browser-manager/src/server.ts`（修改）
- `services/browser-manager/test/cdp-client.spec.ts`（新建测试）
- `services/browser-manager/test/chrome-routes.spec.ts`（新建测试）

## Dependencies
- `TASK-008`

## Inputs and Outputs
- **Inputs**：`browser-manager` 基础模块、`chrome-base` 镜像约定。
- **Outputs**：完整的 Chrome 容器及 CDP Tab 控制内部 REST API。

## Acceptance Criteria
1. 创建 Chrome 容器时不向宿主机发布 `9222` 或 `5900`/`6080` 端口，仅加入 `ai-browser-browsers` 网络（严禁加入 `control` 或 `data` 网络）并设置 `--shm-size=2g`。
2. 启动 Chrome 前校验对应 Profile 卷未被其他运行中容器占用，并等待 `/json/version` 返回有效 `webSocketDebuggerUrl`。
3. 删除 Chrome 容器不删除对应 Profile Named Volume。
4. Tab 接口能正确列举页面类型目标（过滤非 page target）、新建标签页并返回 `targetId`、关闭指定标签页。

## Verification Commands
```bash
pnpm --filter @ai-browser/browser-manager typecheck
pnpm --filter @ai-browser/browser-manager test
```

## Risks and Assumptions
- 容器挂载宿主机数据路径时需处理 Docker-in-Docker / Bind Mount 宿主机路径映射环境变量（如 `HOST_DATA_DIR`）。

## Status
`DONE`
