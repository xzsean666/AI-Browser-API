# SESSION_STATE.md — 跨 Session 恢复状态

## 当前 Goal
完成 M10 生产级高可用加固、Prompt 快捷模板与人机协同升级（`TASK-036` ~ `TASK-045`）。

## 当前 Task
`TASK-045`（补充 E2E 集成测试、同步运维/API 文档并执行全栈安全与回归验证）—— 已完成

## 当前状态
`DONE`（`TASK-001` ~ `TASK-045` 全部 `DONE`）

## 已完成内容
1. **共享契约与模板引擎基础（`TASK-036`）**：
   - 扩展 `packages/contracts/src/schemas.ts`：新增 `ResumeContextSchema`、`strictVerification` 与 `VerificationResult.degraded`、`PromptTemplate` CRUD/Render DTO、纯文本 `{{var}}` 模板变量提取与渲染工具（`extractTemplateVariables` / `renderPromptTemplate` / `renderActionTemplates`），以及 `ChromeDownloadFileSchema`。
2. **任务 API 高可用与无竞态人机接管（`TASK-037` ~ `TASK-039`）**：
   - `KvdbTaskWorker` 启动与周期对账 `reconcileOrphanedState()` + `ChromesService.reconcileChromeStatuses()`：自动解锁无活跃分布式锁的残留 `ai_busy` Chrome，并恢复/超时收敛孤儿 `running`/`verifying` 任务。
   - 修复 Takeover 竞态：`KvdbTaskWorker` 收尾恢复 `controlMode` 前校验最新 Chrome 状态，若已进入 `human_takeover` 则绝不覆盖。
   - `rescheduleLater` 改为指数退避（2s..30s）并引入排队上限熔断；可重试 `ENGINE_ERROR` 触发队列退避重试；`EnginesService` 按健康状态与负载率自动故障转移与均衡；SSE 增加每 15s `heartbeat` 保活。
   - 打通 `resumeContext` 至 `browser-use-worker` 与 `playwright-worker`，注入人工操作备注与 `approved` 授权上下文，消除自然语言任务恢复失忆与敏感审批死循环。
   - `ResultAnalyzerService` 标记 `degraded: true` 并支持 `strictVerification` 严格失败；Webhook 增加 DNS 解析私网防 Rebinding、禁重定向、`HMAC-SHA256` 签名与退避重试；新增 `GET /api/v1/metrics` Prometheus 文本指标。
3. **容器配额、安全防呆与 Chrome Downloads（`TASK-040` ~ `TASK-041`）**：
   - `browser-manager` 为受管浏览器容器注入 `Memory`、`MemorySwap`、`NanoCpus`、`PidsLimit`、Docker `json-file` 日志轮转（`20m` x `3`）及 `MAX_RUNNING_CHROMES` 并发上限保护。
   - 新增受控下载文件管理内部与外部接口（`GET/DELETE /api/v1/chromes/:id/downloads`、`GET .../downloads/:filename`），严格阻止路径穿越与符号链接逃逸。
   - `NODE_ENV=production` 启动校验强制拦截默认占位密钥；`ApiAuthGuard` 仅在 `TRUST_PROXY=true` 时采信 `X-Forwarded-For` 并记录 Token 摘要 `clientActor`。
4. **Prompt 快捷模板全栈上线与 Web 控制台升级（`TASK-042` ~ `TASK-044`）**：
   - 新增 `TemplatesModule`（`/api/v1/templates`），启动幂等播种 5 个内置高频模板并支持自定义 CRUD 与渲染。
   - 升级 `VncViewer`（移除 `docker-compose.yml` 中 `ws://localhost:3001` 硬编码默认，支持远端 IP 与 HTTPS 同源 `wss://` 自动路由、自适应缩放、全屏、远程剪贴板快贴）；`/chromes/[id]` 接入 Chrome Downloads 面板与轮询错误恢复；提取共用 `PromptTemplateBar`、`TaskAdvancedFields` 与 `buildCreateTaskPayload`（零逻辑冗余），并在 `/templates` 提供完整模板管理台。
5. **E2E、安全测试与文档同步（`TASK-045`）**：
   - 更新 `tests/e2e/integration-flows.spec.ts`、`docs/api.md`、`docs/deployment.md`、`README.md` 与 `docs/AI/{ARCHITECTURE,DECISIONS,GOAL,TASK_INDEX,SESSION_STATE}.md`（新增 `ADR-014`、`ADR-015`）。

6. **同 API Key 多模型分组升级与真实环境 E2E 验证（2026-12-12 增量交付）**：
   - `CreateModelSchema` 与 `ModelsService` 支持通过 `sourceModelId` 复用已有分组的加密 API Key 创建多个不同模型分组，并通过 `CryptoService.fingerprintSecret()` 输出不可逆 `keyFingerprint` 标识同源密钥；`getRawModelRecord()` 扩展匹配 `id` / `name` / `modelName`。
   - `CreateTaskSchema`、`TasksService` 与 `KvdbTaskWorker` 支持按任务临时覆盖 `modelName`，并在状态/结果 DTO 返回 `modelId`。
   - 针对推理模型与纯文本模型完成真实环境适配：`testModelConnectivity` 提升至 `maxTokens: 512`、`ResultAnalyzerService` 提升至 `maxTokens: 4096` 并在遇到 HTTP 400 多模态不支持错误时自动回退纯文本重试；`browser-use-worker` `AgentRunner` 在遇到多模态不支持错误时自动回退 `use_vision=False` 重试，并补充 REPL 内置辅助函数指引。
   - Web `/models` 新增复用已有密钥下拉框与行内 `Add Model (Same Key)` 快捷克隆按钮、`Key #...` 指纹标识；`TaskAdvancedFields` 新增可选 `Model ID Override`。
   - 创建被 `.gitignore` 忽略的 `.env.e2e.local`（包含 NVIDIA NIM 与 `nvidia/nemotron-3.5-lightning-30b-a3b`），新增真实环境全链路测试 `tests/e2e/real-llm-flow.spec.ts` 与文档 [`docs/real-e2e-testing.md`](../real-e2e-testing.md)。

## 修改过的文件
- 契约与服务：`packages/contracts/src/schemas.ts`、`pnpm-workspace.yaml`、`services/api/src/{common/crypto.service,kvdb/schemas,models/model-client.service,models/models.service,tasks/tasks.service,tasks/kvdb-task.worker,verifier/result-analyzer.service}.ts`
- 引擎与容器管理：`services/browser-manager/src/{docker-client,chrome-lifecycle,profile-volumes,routes/chromes}.ts`、`services/playwright-worker/src/cdp-runner.ts`、`services/browser-use-worker/app/{schemas,agent_runner}.py`
- Web 与编排：`docker-compose.yml`、`services/web/src/{lib/api-client.ts,lib/ui-helpers.ts,components/VncViewer.tsx,components/PromptTemplateBar.tsx,components/TaskSubmitForm.tsx,app/models/page.tsx,app/chromes/[id]/page.tsx,app/templates/page.tsx}`
- 测试与文档：`packages/contracts/tests/schemas.spec.ts`、`services/api/test/*`、`services/browser-manager/test/*`、`services/playwright-worker/test/server.spec.ts`、`services/browser-use-worker/tests/test_agent_runner.py`、`services/web/test/*`、`tests/e2e/{integration-flows,real-llm-flow}.spec.ts`、`README.md`、`docs/{api,deployment,real-e2e-testing}.md`、`docs/AI/{ARCHITECTURE,DECISIONS,GOAL,TASK_INDEX,SESSION_STATE}.md`、`docs/AI/tasks/TASK-036.md` ~ `TASK-045.md`

## 已运行的验证命令及结果
- `pnpm build` / `pnpm lint` / `pnpm -r --if-present typecheck` / `pnpm test`：全部通过（`contracts` 7/7、`api` 33/33、`browser-manager` 9/9、`playwright-worker` 3/3、`web` 8/8）
- `services/browser-use-worker/.venv/bin/{ruff,bandit,python -m pytest}`：全部通过（9/9 tests，0 Bandit issues）
- `bash scripts/check-infra.sh` & `bash scripts/security-check.sh`：全部通过
- `docker compose up -d --build --wait` 全栈实机测试：
  - `pnpm test:e2e smoke.spec.ts`：PASS（1/1）
  - `pnpm test:e2e integration-flows.spec.ts`：PASS（4/4，涵盖 `/api/v1/templates`、`/api/v1/chromes/:id/downloads`、`/api/v1/metrics` 与 `/templates` 页面）
  - `pnpm test:security`：PASS（4/4）

## 未解决问题与风险假设
1. 遵循工程规范未执行 `git commit` / `git push`，所有变更保留在工作区等待确认。
2. 生产部署请在 `.env` 中设置 `NODE_ENV=production` 并替换全部默认密钥；启用 `TRUST_PROXY=true` 需确保仅信任前置反代。

## 下一步应该执行的 Task
无（全部 M1–M10 共 45 个 Task 已 `DONE`）。

## 下一次 session 应先读取的文件
`AGENTS.md`、`docs/AI/SESSION_STATE.md`、`docs/AI/TASK_INDEX.md`、`docs/AI/DECISIONS.md`
