# TASK-019

## Objective
实现 `ResultAnalyzer` 分层结果验证器（`rule`、`llm`、`hybrid`）与统一错误码分类器，并将其集成到 `KvdbTaskWorker` 完成最终统一 JSON 结果输出。

## Scope
- 实现 `rule-detector.ts`：基于 URL 路径、HTTP 状态、DOM 文本特征、验证码/MFA 关键字及 `extractionSchema`（使用 Zod/Ajv）识别 `LOGIN_EXPIRED`、`LOGIN_REQUIRED`、`CAPTCHA_REQUIRED`、`MFA_REQUIRED`、`PERMISSION_DENIED`、`PAGE_LOAD_FAILED`、`SITE_ERROR` 等确定性信号。
- 实现 `result-analyzer.service.ts`：
  - `verificationMode = "rule"`：仅运行规则检测（`actions` 模式默认）；
  - `verificationMode = "llm"` / `"hybrid"`：规则通过后（或无拦截态时）调用 `ModelClientService` 进行多模态/文本目标达成评估；
  - 若发现登录/验证码信号，优先输出规范错误码并支持联动更新状态为 `waiting_login` / `waiting_verification` 或 `failed`。
- 创建 `VerifierModule` 并将其接入 `KvdbTaskWorker` 与 `app.module.ts`。
- 编写规则检测与混合验证器单元测试。

## Allowed Files
- `services/api/src/verifier/rule-detector.ts`（新建）
- `services/api/src/verifier/result-analyzer.service.ts`（新建）
- `services/api/src/verifier/verifier.module.ts`（新建）
- `services/api/src/tasks/kvdb-task.worker.ts`（修改）
- `services/api/src/app.module.ts`（修改）
- `services/api/test/rule-detector.spec.ts`（新建测试）
- `services/api/test/result-analyzer.service.spec.ts`（新建测试）

## Dependencies
- `TASK-014`
- `TASK-018`

## Inputs and Outputs
- **Inputs**：`ModelClientService`、`KvdbTaskWorker`、`packages/contracts` `UnifiedTaskResult`。
- **Outputs**：自动鉴别真假成功与规范化错误归因的统一结构化结果。

## Acceptance Criteria
1. 当页面落入登录页或验证码页即使浏览器操作本身没报错，`ResultAnalyzer` 也能准确拦截并给出 `LOGIN_REQUIRED`/`CAPTCHA_REQUIRED` 而非误判 `success: true`。
2. `verificationMode: "rule"` 绝不发起任何外部 LLM HTTP 调用。
3. LLM 返回非法 JSON 或调用异常时有安全降级（记录原因而不崩溃任务进程）。
4. `GET /api/v1/tasks/:id/result` 返回完整符合 `UnifiedTaskResultSchema` 的数据。

## Verification Commands
```bash
pnpm --filter @ai-browser/api build
pnpm --filter @ai-browser/api test -- rule-detector.spec.ts result-analyzer.service.spec.ts
```

## Risks and Assumptions
- 不同业务网站的登录/风控文案差异较大，规则检测需保留清晰可维护的特征配置表避免误报正常页面。

## Status
`DONE`
