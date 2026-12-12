# TASK-028

## Objective
编写并执行全链路集成测试，补齐除 `playwright-worker` 主路径外的关键运行链路验证：`browser-use-worker`（Mock-LLM + 真实 Chrome CDP）、noVNC Ticket/WS 代理、人机接管锁与审批状态流、以及 Web 后台登录与页面可访问性。

## Scope
- 编写 `tests/e2e/integration-flows.spec.ts`（与轻量化 Mock OpenAI HTTP 夹具 `tests/e2e/fixtures/mock-llm-server.mjs`）覆盖：
  1. **自然语言引擎全链路**：添加指向 Mock LLM 的模型配置 -> 运行 `natural` 模式任务 -> `browser-use-worker` 通过真实 CDP 附着 Chrome 并返回结果 -> 验证结束后 Chrome 仍存活；
  2. **并发锁、幂等与 Takeover / Approve 链路**：验证重复 `idempotencyKey` 提交返回同一 `taskId`；触发 `takeover` 阻塞并发任务，以及触发 `sensitive: true` 动作进入 `waiting_human` 后通过 `/approve` 与 `/reject` 正确完成或拒绝；
  3. **noVNC 鉴权闭环**：请求 `/vnc-session` 签发 Ticket -> 验证 WebSocket 代理握手成功 -> 验证二次重放同一 Ticket 被拒绝；
  4. **Web UI 冒烟**：验证 `services/web` `/login` 登录写 `httpOnly` Cookie 后可通过 `/api/backend/chromes` 正常获取数据。

## Allowed Files
- `tests/e2e/integration-flows.spec.ts`（新建测试）
- `tests/e2e/fixtures/mock-llm-server.mjs`（新建测试夹具）
- `package.json`（修改，补充集成测试脚本入口如需要）

## Dependencies
- `TASK-027`

## Inputs and Outputs
- **Inputs**：运行中的全栈 Compose 服务与 `smoke.spec.ts` 基础设施。
- **Outputs**：覆盖全平台核心功能的自动化集成测试护城河。

## Acceptance Criteria
1. 在无外网付费 LLM Key 的条件下，`browser-use-worker` + 真实 Chrome CDP + `ResultAnalyzer` 集成测试稳定通过。
2. `takeover`、`waiting_human` 审批、VNC Ticket 防重放及 Web BFF 登录集成用例全部通过。

## Verification Commands
```bash
pnpm test:e2e -- integration-flows.spec.ts
```

## Risks and Assumptions
- `browser-use` 在接入 Mock OpenAI server 时需模拟标准 Tool/JSON 响应格式，必要时查看当前锁定版本的 prompt 输出解析格式。

## Status
`DONE`
