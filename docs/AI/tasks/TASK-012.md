# TASK-012

## Objective
在 `services/api` 中实现基于 `kvdb-sdk` TTL 表的短时 noVNC 会话 Ticket 服务与鉴权 WebSocket 代理网关 `/ws/vnc/:chromeId`，使管理后台安全访问内部 Chrome 容器远程桌面而不暴露内部 VNC 端口。

## Scope
- 实现 `VncTicketService`：为已运行的 Chrome 签发随机 60 秒单次有效 Ticket（通过 `kvdb` `vnc_tickets` 表设置 `ttlMs: 60_000`），并在校验时使用原子 `updateRecord` / 删除保证单次消费防重放。
- 实现 `VncController`：`POST /api/v1/chromes/:id/vnc-session` 返回 `{ ticket, wsPath, expiresAt }`。
- 实现 `VncProxyGateway`（基于 `ws` / HTTP upgrade 钩子）：在升级握手时校验 `?ticket=...` 与目标 `chromeId` 匹配，并双向转发二进制 WebSocket 帧至目标 Chrome 容器内部 `websockify`（`ws://<containerName>:6080`）。
- 注册 `VncModule` 并编写基于内存 SQLite 的 Ticket 生命周期与防重放单元测试。

## Allowed Files
- `services/api/src/vnc/vnc-ticket.service.ts`（新建）
- `services/api/src/vnc/vnc.controller.ts`（新建）
- `services/api/src/vnc/vnc-proxy.gateway.ts`（新建）
- `services/api/src/vnc/vnc.module.ts`（新建）
- `services/api/src/app.module.ts`（修改）
- `services/api/test/vnc-ticket.service.spec.ts`（新建测试）

## Dependencies
- `TASK-006`
- `TASK-011`

## Inputs and Outputs
- **Inputs**：`ChromesModule`、`KvdbModule`（`vnc_tickets` TTL 表）、`chrome-base` 6080 端口约定。
- **Outputs**：安全可控的 noVNC 远程桌面访问链路。

## Acceptance Criteria
1. 未启动的 Chrome 调用 `POST /api/v1/chromes/:id/vnc-session` 返回 `409 Conflict` / `CHROME_UNAVAILABLE`。
2. 签发的 Ticket 具有 `ttlMs: 60_000`，且消费一次后立即删除/失效（二次重放被拒绝）。
3. WebSocket 握手缺失 Ticket、Ticket 过期或 `chromeId` 不匹配时立即拒绝连接（关闭/401）。
4. 单元测试与编译通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/api build
pnpm --filter @ai-browser/api test -- vnc-ticket.service.spec.ts
```

## Risks and Assumptions
- WebSocket 二进制子协议需透传 `binary`（noVNC 使用 RFB over WebSocket），代理需正确处理两端异常断连与资源释放。

## Status
`DONE`
