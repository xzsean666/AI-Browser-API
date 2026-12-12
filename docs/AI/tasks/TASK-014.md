# TASK-014

## Objective
实现统一的多 Provider LLM 客户端适配器 `ModelClientService`（支持 OpenAI、DeepSeek、Qwen、Google Gemini 及通用 OpenAI-compatible 接口）并接入 `POST /api/v1/models/:id/test` 连通性测试接口。

## Scope
- 实现 `ModelClientService`：封装统一聊天补全接口 `chatCompletion(modelConfig, messages, options)`，统一处理：
  - `openai` / `deepseek` / `qwen` / `openai_compatible`（标准 `/chat/completions` HTTP 协议与预设默认 `baseUrl`）
  - `gemini`（支持 Google Gemini `generateContent` REST 协议或官方兼容端点，并在失败时规范化错误码为 `MODEL_ERROR`）
- 实现 `testModelConnectivity(id)` 并在 `ModelsController` 暴露 `POST /api/v1/models/:id/test`，测试后将 `lastTestStatus` 与 `lastTestedAt` 持久化至数据库。
- 编写基于 Mock HTTP 的多 Provider 请求构造与响应解析单元测试。

## Allowed Files
- `services/api/src/models/model-client.service.ts`（新建）
- `services/api/src/models/models.service.ts`（修改）
- `services/api/src/models/models.controller.ts`（修改）
- `services/api/src/models/models.module.ts`（修改）
- `services/api/test/model-client.service.spec.ts`（新建测试）

## Dependencies
- `TASK-013`

## Inputs and Outputs
- **Inputs**：`ModelsModule`（含解密接口）、`packages/contracts` `ModelProvider` 枚举。
- **Outputs**：可供模型测试接口和后续 `ResultAnalyzer` 复用的统一 LLM 调用组件。

## Acceptance Criteria
1. `ModelClientService` 能根据 Provider 正确拼装请求头、URL 和消息载荷，并在超时/401/429 时抛出脱敏后的 `MODEL_ERROR`（日志和错误中不得含 API Key）。
2. `POST /api/v1/models/:id/test` 成功与失败均更新数据库中的 `lastTestStatus` 与 `lastTestedAt`。
3. 单元测试覆盖 OpenAI-compatible、DeepSeek、Qwen 与 Gemini 四类路径及错误脱敏断言。

## Verification Commands
```bash
pnpm --filter @ai-browser/api build
pnpm --filter @ai-browser/api test -- model-client.service.spec.ts
```

## Risks and Assumptions
- 使用 Node 24 原生 `fetch` 实现轻量适配即可，无需额外引入重型第三方多语言 SDK 依赖。

## Status
`DONE`
