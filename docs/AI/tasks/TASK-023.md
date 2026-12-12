# TASK-023

## Objective
在 `services/web` 中实现 Next.js BFF 会话认证（`httpOnly` + `SameSite=Lax` Cookie）、`/login` 登录页与 `/api/backend/[...path]` 服务端代理，使管理后台开箱可用且不在前端暴露长期 API Token。

## Scope
- 实现 `src/app/api/auth/route.ts`：`POST` 校验输入的管理员 API Token（调用 `GET /api/v1/auth/verify`）并签发加密 `httpOnly` 会话 Cookie；`DELETE` 登出清除 Cookie；`GET` 返回当前登录状态（不含明文 Token）。
- 实现 `src/app/api/backend/[...path]/route.ts`：校验会话 Cookie 后解密取出 Token，附加 `Authorization: Bearer ...` 转发至内部 `API_INTERNAL_URL`（禁止路径穿越或 SSRF 任意跳转）。
- 实现 `src/app/login/page.tsx`：管理员登录页及未登录重定向提示。
- 更新 `src/lib/api-client.ts` 对接 `/api/backend/...` 与 `/api/auth`。
- 编写 BFF 鉴权、Cookie 加解密与路径转发安全单元测试。

## Allowed Files
- `services/web/src/lib/session.ts`（新建，服务端 `httpOnly` Cookie 加解密与路径白名单校验共享工具）
- `services/web/src/app/api/auth/route.ts`（新建）
- `services/web/src/app/api/backend/[...path]/route.ts`（新建）
- `services/web/src/app/login/page.tsx`（新建）
- `services/web/src/lib/api-client.ts`（修改）
- `services/web/test/auth-proxy.spec.ts`（新建测试）

## Dependencies
- `TASK-005`
- `TASK-022`

## Inputs and Outputs
- **Inputs**：`services/api` `/api/v1/auth/verify`、`WEB_SESSION_SECRET`、`services/web` 基座。
- **Outputs**：安全可用的 Web 控制台登录会话与服务端透明代理。

## Acceptance Criteria
1. 浏览器端 `document.cookie` 与 `localStorage` 均无法读取明文 API Token。
2. 未登录访问 `/api/backend/*` 返回 `401`；传入含 `..` 或外域协议的转发路径被拒绝返回 `400`。
3. 正确 Token 登录后可透传调用 `services/api` 并获取数据。
4. 单元测试与 TypeScript 检查通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/web typecheck
pnpm --filter @ai-browser/web test -- auth-proxy.spec.ts
```

## Risks and Assumptions
- WebSocket noVNC 连接通过 `POST /api/backend/chromes/:id/vnc-session` 获取一次性 60 秒 Ticket 后直连 `NEXT_PUBLIC_API_WS_URL/ws/vnc/:id?ticket=...`，避免 Next.js Route Handler 代理长连接 WebSocket 的局限。

## Status
`DONE`
