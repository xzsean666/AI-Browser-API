# TASK-038

## Objective
打通人工干预恢复上下文传递、修复 ResultAnalyzer 静默降级假阳性、加固 Webhook SSRF 与签名投递，并提供轻量 Prometheus `/api/v1/metrics` 观测接口。

## Scope
- `services/api/src/tasks/tasks.service.ts`：`resumeTask` 对 `actions` 模式同样保留 `pausedAtStep` 作为 `startFromStep`，并完整透传 `humanNote` / `resumeHint`。
- `services/api/src/tasks/kvdb-task.worker.ts`：
  - 构建 `EngineExecuteRequest.resumeContext`（包含 `humanNote`, `approved`, `pausedAtStep`, `finalUrl`），且仅向引擎下发尚未执行完毕的步骤上下文。
  - Webhook 增强：DNS 解析前后端校验禁止内网/环回 IP（防 DNS Rebinding）、`redirect: "error"` 禁止重定向绕过、支持最多 2 次指数退避重试、若配置 `WEBHOOK_SIGNING_SECRET` 则附带 `X-AI-Browser-Signature`（HMAC-SHA256）。
  - 传递 `strictVerification` 给 `ResultAnalyzerService`。
- `services/api/src/verifier/result-analyzer.service.ts`：LLM 返回畸形 JSON 或请求异常时标记 `verification.degraded = true`；当 `strictVerification === true` 时不静默放行成功，而是返回 `failed`（`TASK_GOAL_NOT_MET` / `MODEL_ERROR`）。
- `services/api/src/health/health.controller.ts`：新增 `GET /api/v1/metrics` 输出 Prometheus 文本格式指标（`kvdb` 读写/延迟、队列各状态任务数、Chrome 状态计数），受 Bearer 鉴权保护。

## Allowed Files
- `services/api/src/tasks/{tasks.service,kvdb-task.worker}.ts`
- `services/api/src/verifier/result-analyzer.service.ts`
- `services/api/src/health/health.controller.ts`
- `services/api/test/{result-analyzer.service,kvdb-task.worker,health.controller}.spec.ts`

## Dependencies
- `TASK-037`

## Inputs and Outputs
- **Inputs**：`TASK-036` 契约扩展、`TasksService`、`KvdbTaskWorker`、`ResultAnalyzerService`、`HealthController`。
- **Outputs**：安全可靠的 Webhook、严谨的严格验证模式、`resumeContext` 传递及 `/api/v1/metrics` 指标端点。

## Acceptance Criteria
1. `resumeTask` 与 `approveTask` 后派发给引擎的载荷包含准确的 `resumeContext`。
2. `strictVerification=true` 时 LLM 校验异常不再假阳性通过；非严格模式显式返回 `degraded: true`。
3. Webhook 拦截解析到私网 IP 的域名与 HTTP 重定向，支持退避重试与 HMAC 签名。
4. `GET /api/v1/metrics` 返回标准 Prometheus `text/plain` 格式监控指标。

## Verification Commands
```bash
pnpm --filter @ai-browser/api test
pnpm --filter @ai-browser/api typecheck
```

## Risks and Assumptions
- DNS 校验对 `ALLOW_PRIVATE_WEBHOOKS=true` 场景保持放行，确保本地测试与内网集成不受阻。

## Status
`DONE`
