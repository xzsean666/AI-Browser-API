# TASK-024

## Objective
在 `services/web` 中实现 Profile 管理页、Chrome 实例管理页（启停/重启/删除）、标签页列表管理、内嵌鉴权 noVNC 远程桌面查看器以及人工接管/释放（`Takeover / Release`）界面。

## Scope
- 实现 `src/app/profiles/page.tsx`（创建空白 Profile、查看绑定状态、删除未绑定 Profile）。
- 实现 `src/app/chromes/page.tsx` 与 `src/components/ChromeForm.tsx`（创建 Chrome：新建 Profile 或选择已有 Profile；启停/重启/删除，默认保留 Profile 提示）。
- 实现 `src/app/chromes/[id]/page.tsx`（Chrome 详情、实时标签页查看/打开/关闭、`Takeover` / `Release` 按钮）。
- 实现 `src/components/VncViewer.tsx`（通过 BFF 请求 `POST /api/backend/chromes/:id/vnc-session` 获取短时 Ticket，并通过 noVNC / `@novnc/novnc` 连接 `/ws/vnc/:id?ticket=...` 渲染实时真实浏览器画面用于人工登录和接管）。
- 编写组件逻辑或状态渲染单元测试。

## Allowed Files
- `services/web/src/app/profiles/page.tsx`（新建）
- `services/web/src/app/chromes/page.tsx`（新建）
- `services/web/src/app/chromes/[id]/page.tsx`（新建）
- `services/web/src/components/ChromeForm.tsx`（新建）
- `services/web/src/components/VncViewer.tsx`（新建）
- `services/web/test/chrome-ui.spec.ts`（新建测试）

## Dependencies
- `TASK-011`
- `TASK-012`
- `TASK-023`

## Inputs and Outputs
- **Inputs**：`services/api` Chrome/Profile/Tab/VNC 接口、`services/web` BFF 会话。
- **Outputs**：管理员可直接通过浏览器可视化创建 Chrome、远程桌面手动登录网站及人工接管 AI。

## Acceptance Criteria
1. 创建 Chrome 表单清晰区分“新建空白 Profile”与“绑定已有 Profile”。
2. 点击“打开远程桌面”时动态获取短时 Ticket 并连接 WebSocket，不向前端硬编码任何长期 Token 到 URL 参数。
3. 界面清楚展示当前 `controlMode`（`idle` / `ai_busy` / `paused_waiting_human` / `human_takeover`）并提供直观的接管/释放操作。
4. TypeScript 编译与组件测试通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/web typecheck
pnpm --filter @ai-browser/web test -- chrome-ui.spec.ts
```

## Risks and Assumptions
- `@novnc/novnc` 在 Next.js SSR 环境下需采用客户端动态导入（`dynamic(..., { ssr: false })` 或 `useEffect` 内加载）避免 `window is not defined`。

## Status
`DONE`
