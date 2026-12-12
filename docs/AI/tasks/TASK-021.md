# TASK-021

## Objective
在 `services/browser-use-worker` 中集成 `browser-use` 真实 CDP 附着执行器、多模型路由工厂（OpenAI、DeepSeek、Qwen、Gemini、OpenAI-compatible）、敏感操作/风控暂停信号检测与任务产物收集。

## Scope
- 实现 `app/llm_factory.py`：根据单次请求下发的临时解密 `model` 参数动态构建 LangChain / Browser-Use LLM 客户端（支持 `baseUrl`、`apiKey`、`modelName`），绝不落盘或打印 `apiKey`。
- 实现 `app/artifacts.py`：收集执行步骤截图与页面文本摘要并编码为无状态 `artifacts` 载荷（`type`, `mimeType`, `filename`, `contentBase64`）随执行响应回传，不依赖宿主机共享卷。
- 实现 `app/agent_runner.py`：通过 `cdp_url` 附着到运行中的 Chrome（**禁止启动新本地浏览器，禁止退出时杀死远程 Chrome**），执行自然语言任务；支持取消标志检查；识别登录失效/CAPTCHA/MFA/敏感操作钩子并返回 `needs_human`。
- 更新 `app/main.py` 将 `POST /v1/execute` 与 `/cancel` 接入 `agent_runner`。
- 编写基于 Mock LLM/CDP 的 `llm_factory` 与 `agent_runner` 单元测试。

## Allowed Files
- `services/browser-use-worker/app/llm_factory.py`（新建）
- `services/browser-use-worker/app/artifacts.py`（新建）
- `services/browser-use-worker/app/agent_runner.py`（新建）
- `services/browser-use-worker/app/main.py`（修改）
- `services/browser-use-worker/tests/test_llm_factory.py`（新建测试）
- `services/browser-use-worker/tests/test_agent_runner.py`（新建测试）

## Dependencies
- `TASK-007`
- `TASK-020`

## Inputs and Outputs
- **Inputs**：`browser-use-worker` 骨架、`chrome-base` CDP 协议、`ADR-009`。
- **Outputs**：完整的自然语言 AI 浏览器自动化独立 Worker。

## Acceptance Criteria
1. `llm_factory` 正确映射 `openai`、`deepseek`、`qwen`、`gemini` 与 `openai_compatible`，且日志/异常中不泄露 `apiKey`。
2. `agent_runner` 连接到传入 `cdpWsUrl` 后，在成功、失败、超时或取消时均仅关闭自身 Agent/Playwright CDP 客户端会话，目标 Chrome 容器进程持续存活。
3. 触发敏感操作提示或检测到验证码/登录态失效时，能返回 `executionStatus = "needs_human"` 与对应 `humanReason`。
4. pytest 单元测试全部通过。

## Verification Commands
```bash
cd services/browser-use-worker && python3 -m pytest tests/
```

## Risks and Assumptions
- `browser-use` 开源版本迭代较快，实施本任务时必须先查阅锁定的 `browser-use` 版本的 `BrowserConfig(cdp_url=...)` 与 `Agent(...)` 真实 API 签名，严禁凭记忆猜测 API。

## Status
`DONE`
