# TASK-043

## Objective
升级 Web 端远程桌面（noVNC）真实网络可用性与人类操作台体验：修复远端/HTTPS 反代下 `ws://localhost:3001` 硬编码连接问题、增强 noVNC 缩放/全屏/剪贴板粘贴、接入 Chrome Downloads 文件下载/管理与轮询错误恢复。

## Scope
- `docker-compose.yml`：移除 `NEXT_PUBLIC_API_WS_URL` 默认硬编码 `ws://localhost:3001`（改为空默认，支持运行时按 `window.location` 自动匹配或 `same-origin` 反代），并清理 `api` 服务重复的 `./data/kvdb:/data/kvdb` 挂载。
- `services/web/src/lib/api-client.ts`：补充 Templates CRUD/Render、Chrome Downloads 列表/删除与 `/api/backend/metrics` 类型安全方法。
- `services/web/src/components/VncViewer.tsx`：
  - 优化 `buildVncWebSocketUrl`：支持显式配置、`same-origin`、HTTPS 自动 `wss://` 同源，以及直接 `:3000` 访问时自动路由到当前 `window.location.hostname:3001`。
  - 开启 `scaleViewport`、增加全屏切换、剪贴板文本快速发送助手、断线重连提示与“当前非接管态”醒目提醒。
- `services/web/src/app/chromes/[id]/page.tsx`：
  - 修复 `pollTask` 在请求异常时静默中止轮询的问题（改为退避重试）。
  - 增加 Chrome Downloads 文件列表卡片（直接通过 `/api/backend/chromes/:id/downloads/:file` 下载或删除）。

## Allowed Files
- `docker-compose.yml`
- `services/web/src/lib/api-client.ts`
- `services/web/src/components/VncViewer.tsx`
- `services/web/src/app/chromes/[id]/page.tsx`
- `services/web/test/{api-client,chrome-ui}.spec.ts`

## Dependencies
- `TASK-041`, `TASK-042`

## Inputs and Outputs
- **Inputs**：`TASK-041` Downloads 接口、`TASK-042` Templates 接口与现有 `VncViewer`。
- **Outputs**：在远端服务器、本地与 HTTPS 反代均开箱即用的增强远程桌面、Downloads 管理面板与稳定任务轮询。

## Acceptance Criteria
1. `buildVncWebSocketUrl` 在直连服务器 IP、localhost 与 HTTPS 同源反代模式下均可生成正确 WS/WSS 地址。
2. `VncViewer` 支持自适应缩放、全屏与剪贴板文本发送。
3. `/chromes/[id]` 可查看、下载和删除当前 Chrome 下载文件，且任务轮询遇到瞬时错误不会停死。
4. Web 单测与构建通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/web test
pnpm --filter @ai-browser/web typecheck
pnpm --filter @ai-browser/web build
```

## Risks and Assumptions
- 使用 `@novnc/novnc` RFB 的 `clipboardPasteFrom` 与 `scaleViewport` 能力，在部分不支持直连剪贴板的浏览器下提供安全 try/catch 提示。

## Status
`DONE`
