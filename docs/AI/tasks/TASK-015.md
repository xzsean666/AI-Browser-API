# TASK-015

## Objective
实现独立无状态的 `services/playwright-worker` 服务（Fastify + TypeScript + Playwright），实现语言无关的 Engine Adapter HTTP 接口与 Action DSL v1 执行器，通过 CDP 附着目标 Chrome 执行任务并将产物以结构化载荷返回给 API。

## Scope
- 初始化 `services/playwright-worker/package.json` 与 `tsconfig.json`（`fastify`、`playwright-core`、`@ai-browser/contracts`）。
- 实现 `cdp-runner.ts`：通过 `chromium.connectOverCDP(cdpWsUrl)` 附着运行中 Chrome，定位目标页面（`exact targetId`、`active` 或 `new`），执行完毕后**仅断开 CDP 连接而不调用 `browser.close()`**；支持按 `taskId` 注册 `AbortController` 协同取消。
- 实现 `action-executor.ts`：完整执行 Action DSL v1（`goto`, `click`, `fill`, `select`, `press`, `waitFor`, `scroll`, `extract`, `snapshot`, `screenshot`），遇到标记 `sensitive: true` 且在 `sensitiveActions` 策略中的动作时中断并返回 `needs_human (sensitive_action)`，并将截图/快照编码为 `artifacts: [{ type, mimeType, filename, contentBase64 }]` 返回（不依赖宿主机共享盘）。
- 实现 `server.ts` 暴露 `GET /health`、`POST /v1/execute` 与 `POST /v1/tasks/:taskId/cancel`，并对 `/v1/*` 强制校验 `X-Internal-Token` 防止内网 SSRF 越权调用。
- 编写 Action 执行器、无状态产物打包与敏感动作拦截单元测试。

## Allowed Files
- `services/playwright-worker/package.json`（新建）
- `services/playwright-worker/tsconfig.json`（新建）
- `services/playwright-worker/src/cdp-runner.ts`（新建）
- `services/playwright-worker/src/action-executor.ts`（新建）
- `services/playwright-worker/src/server.ts`（新建）
- `services/playwright-worker/test/action-executor.spec.ts`（新建测试）
- `services/playwright-worker/test/server.spec.ts`（新建测试）

## Dependencies
- `TASK-002`
- `TASK-007`

## Inputs and Outputs
- **Inputs**：`packages/contracts`（EngineExecuteRequest/Response、ActionDSL）、`chrome-base` CDP 协议。
- **Outputs**：独立无状态的结构化浏览器执行 Worker 服务。

## Acceptance Criteria
1. 使用 `playwright-core`（避免在 Worker 内重复下载完整浏览器二进制，复用外部 Chrome 容器）。
2. `cdp-runner.ts` 退出或异常时绝不调用会导致远程 Chrome 进程退出的关闭操作，仅清理任务级连接/新建临时标签（如适用）。
3. 支持全部 10 种 Action DSL 指令，记录逐步 `executionLog`，并将截图/快照作为 `artifacts` 载荷返回（零共享磁盘依赖）。
4. 遇到 `sensitive: true` 动作时立即停留在操作前页面并返回 `executionStatus: "needs_human", humanReason: "sensitive_action"`；缺失 `X-Internal-Token` 返回 `401`。
5. 单测与类型检查通过。

## Verification Commands
```bash
pnpm install
pnpm --filter @ai-browser/playwright-worker typecheck
pnpm --filter @ai-browser/playwright-worker test
```

## Risks and Assumptions
- 已实测确认：在 `playwright-core`（1.5x）的 `connectOverCDP` 模式下，`await browser.close()` 仅调用 `chromeTransport.closeAndWait()` 断开当前任务的 CDP WebSocket 会话，不会向远程 Chrome 发送 `Browser.close`；绝不可调用 `browser._connection.close()`（会破坏 Playwright 进程内全局 RPC 通道并导致后续任务报错 `Task detached`）。

## Status
`DONE`
