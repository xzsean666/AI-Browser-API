# SESSION_STATE.md — 跨 Session 恢复状态

## 当前 Goal
完成多代理隔离管理与 Docker 构建/运行态代理拆分（`TASK-048` ~ `TASK-052`），衔接 `TASK-046` / `TASK-047`。

## 当前 Task
`TASK-048` ~ `TASK-052` —— 已完成

## 当前状态
`DONE`（`TASK-001` ~ `TASK-052` 全部 `DONE`）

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

7. **全面工程审计、缺陷修复与高性价比体验增强（2026-12-12 审计加固）**：
   - **Chrome 下载目录打通 & BFF 下载修复**：在 [browser/chrome-base/Dockerfile](../../browser/chrome-base/Dockerfile) 配置 Chromium Managed Policy（`DownloadDirectory: /data/downloads`、`PromptForDownloadLocation: false`）与 `entrypoint.sh` `~/Downloads` 软链；修复 Web BFF `validateProxyPathSegments` 对含空格/括号/中文文件名的误拦截，并透传 `Content-Disposition`（含 RFC 5987 `filename*`）、`Content-Length` 与 `X-Content-Type-Options`。
   - **稳定性、契约校验与取消响应加固**：`cdp-proxy.py` 先判定 WebSocket 升级再对普通 HTTP 请求/响应强制 `Connection: close` 防连接池复用断连；`ChromesService.stopChrome`/`restartChrome` 自动清理残留 `ai_busy`（保留 `human_takeover`）；`VncProxyGateway` 增加 5s 上游连接超时与提前断连清理；`KvdbTaskWorker` 对账超时改用 `TASK_TIMEOUT` 且缺失已删除模型时明确报错 `MODEL_ERROR`；`playwright-worker` `executeActionSequence` 支持执行中 `AbortSignal` 即时中断阻塞操作；`browser-use-worker` 防止无效 cancel 堆积 `_CANCELLED_TASKS` 并在多模态回退重跑时扣减已耗时；`CreateTaskSchema`/`CreateModelSchema` 补充 `tabStrategy: "target"` 需 `tabId` 与 `openai_compatible` 需 `baseUrl`（无 `sourceModelId` 时）校验；`services/api/Dockerfile` 增加 `git config --global http.version HTTP/1.1` 提升容器构建稳定性。
   - **高性价比功能与 UI 体验完善**：新增 `POST /api/v1/tasks/:id/retry`（`202 Accepted`）与 `GET /api/v1/tasks?limit=1..200`；抽出共享 `HumanInterventionCard` 为 `/chromes/:id` 与 `/tasks/:id` 补齐可选 `Operator note` 透传 `resumeContext.humanNote` 及一键 `Retry`；`/tasks` 新增运行中任务自动刷新开关；为 Chrome/Profile/Model/Template/Download 删除按钮补充二次确认；修复 `PromptTemplateBar` 结构化 JSON 回退、`/models` 连通性失败红色告警与 `/chromes/:id` 切换任务触发全量重加载问题。
8. **第二轮全面去冗、高性价比功能补齐与文档清理（2026-12-12 第二轮优化）**：
   - **冗余代码与镜像瘦身**：清理 `services/browser-manager` 已废弃的 Docker Named Volume 旧实现（`ManagedVolumeSummary`、`DockerVolumeOps`、`*ManagedVolume*`、`chromeDownloadsVolumeName`、`profileVolumeName`），统一复用 Bind Mount 模式；移除 `browser/chrome-base/Dockerfile` 中已被 `cdp-proxy.py` 替代的未用 `socat` 包；将下载文件名校验收敛至 `@ai-browser/contracts` 浏览器安全的 `parseSafeDownloadFilename`，审计日志写入收敛至 `KvdbService.recordAuditLog(actor, action, targetId, detail)` 并从 `@Req() req.clientActor` 真实记录操作者；抽取共享 `DEFAULT_ACTIONS_JSON` 消除 Web 表单重复。
   - **高性价比新功能（无过度设计）**：
     - API 新增 `GET /api/v1/tasks/:id/history`（查看 `taskEvents` 完整状态变更时间线）、`GET /api/v1/audit-logs`（查看全局安全操作审计流）、`DELETE /api/v1/tasks/:id`（仅终态任务可删，同步清理关联事件，运行中/队列中返回 `409`）与 `POST /api/v1/tasks/cleanup`（批量清理超过 N 天的终态历史任务）。
     - `UnifiedTaskResultSchema` 补充可选 `instruction` / `actions` 字段，便于在 `/tasks/:id` 回看任务参数并一键生成可复制命令。
     - Web 控制台完善：`/tasks/:id` 新增 **Copy API cURL**、**Delete** 按钮与 **Lifecycle Timeline** 事件时间线；`/tasks` 新增 **Cleanup (>7d)** 与终态任务行级删除按钮；`/` Overview 新增 **Recent Audit Trail** 表格；单测补充 `buildTaskCurlCommand` 校验。
   - **文档清理与同步**：删除未被引用的多余草稿文件 `docs/Frontend-Design-Skill.md`；更新 [README.md](../../README.md)（修正 `cdp-proxy.py` 与 Bind Mount 目录说明）、[docs/api.md](../api.md) 与 [docs/AI/ARCHITECTURE.md](ARCHITECTURE.md) 中的新增任务/审计接口与架构描述。
9. **第三轮稳定性、竞态修复与高性价比优化（2026-12-12 第三轮优化）**：
   - **任务调度与锁竞态加固**：`KvdbTaskWorker.processJob` 为 `getCdpWsUrl`/`decryptApiKey`/`saveInlineArtifacts`/`analyzer.analyze` 补齐异常恢复兜底，确保中段异常不会让 Chrome 滞留 `ai_busy`；在 LLM 验证完成后落盘前二次校验任务是否已被并发取消；将 `sendWebhook` 移出 Chrome 排他锁（在 `lock.release()` 之后投递），消除慢回调阻塞同 Chrome 后续任务；`TasksService.cleanupTasks` 按 `createdAtMs` 升序清理最旧终态任务，`recordTaskEvent` 支持复用内存 DTO 省去额外 KV 读取，`cancelTask` 对 `engineDispatcher.cancel` 使用 `Promise.resolve(...).catch(...)` 兜底；`ChromesService` 抽取 `saveChromeRecord` 去除 5 处重复索引写入。
   - **双引擎边缘修复**：`playwright-worker` `CdpTaskRunner.run` 在 `connectOverCDP`/`resolveTargetPage` 阶段被中止时正确返回 `TASK_CANCELLED`；`browser-use-worker` `create_llm` 为携带 `/openai` 中转 `baseUrl` 的 Gemini 配置对齐 `ChatOpenAI` 路由，`AgentRunner` 在纯文本模型未生成对话内截图时通过 `browser._screenshot` 兜底最终截图并按实际图片魔数输出 `image/jpeg` 或 `image/png`。
   - **Web 运行时配置与轮询/错误处理优化**：`GET /api/auth` 按需返回运行时 `NEXT_PUBLIC_API_WS_URL`，使 `VncViewer` 在 Docker 预构建镜像中也可运行时配置同源/自定义 WS 端点；`/tasks` 自动刷新拆分为仅轮询 `listTasks` + `getTaskStats`，降低 2/3 BFF 请求量以规避全局 IP 限流误伤；`/models` 为 `Set Default` / `Delete` 补充失败告警提示。
10. **实时执行观测、Profile 定时任务与 AI 列表 UX 升级（2026-12-12 功能增强）**：
   - **运行中任务实时进度与在线观测**：`playwright-worker`（`GET /v1/tasks/:taskId/progress`）与 `browser-use-worker`（`GET /v1/tasks/{task_id}/progress`，读取 `agent._reports.rec`）实时上报步骤与执行日志，`KvdbTaskWorker` 执行期间每 1.5s 轮询更新 `progress`、`currentStep` 与 `executionLog`；Web `/` 与 `/tasks` 增加 **Live & Active Tasks** 面板，`/tasks/[id]` 增加进度条与可折叠内嵌 **Watch Browser Live (`VncViewer`)**。
   - **Profile + AI 定时任务（`SchedulesModule`）**：新增共享契约 `CreateScheduledTaskSchema` / `UpdateScheduledTaskSchema` / `ScheduledTaskDtoSchema`、`kvdb.scheduledTasks` 表与 `kvdb.scheduledTaskQueue`（复用 `kvdb-sdk` `queue.schedule` 的间隔/5 段 Cron 调度），提供 `/api/v1/schedules` CRUD + `POST /api/v1/schedules/:id/run` 立即触发与 `autoStartChrome` 选项；同时扩展 `POST /api/v1/tasks` 支持按 `profileId` 自动解析绑定 Chrome，并同步更新 [docs/api.md](../api.md)；Web 新增 `/schedules` 管理页面与侧边栏入口。
   - **AI 列表 / Key 复用体验升级**：`/models`（`/ai-keys`）更名为 **AI List & API Keys**，复用已有密钥下拉按 `keyFingerprint` 去重归组，展示测试失败原因 `lastTestError`，并在全站任务/Profile/定时任务模型选择器中通过 `formatModelOptionLabel` 统一展示 `AI 别名 (provider/modelName · Key #...)`。

11. **任务后 Tab 自动清理（方案 A，`TASK-046`）与单 Chrome 空闲自动重启（`TASK-047`）**：
   - **契约与 API 扩展**：`CreateTaskSchema` 与 `EngineExecuteRequestSchema` 新增可选 `closeTabOnComplete?: boolean`；`CreateChromeSchema`、`ChromeDtoSchema` 与新增 `UpdateChromeSchema`（`PUT /api/v1/chromes/:id`）支持单实例 `autoRestartOnIdle`（默认 `false`）。
   - **双引擎方案 A Tab 清理**：`playwright-worker`（`CdpTaskRunner.run`）与 `browser-use-worker`（`AgentRunner.execute` 前后快照 `/json/list`）在非 `needs_human` 结束时默认自动关闭本次任务新建的 Tab；`closeTabOnComplete: true` 时连同复用 Tab 一起清理（仅剩 1 个 Tab 时打开/跳转 `about:blank` 防止 Chromium 进程退出）；`needs_human` 与 `closeTabOnComplete: false` 保留现场。
   - **单 Chrome 空闲自动重启**：`KvdbTaskWorker` 在持有 `chrome:<id>` 排他锁完成任务收尾后，若该 Chrome `status === "running"`、`autoRestartOnIdle === true`、`controlMode === "idle"`（绝不中断 `human_takeover` / `paused_waiting_human`）且**该 Chrome** 无其他 `queued`/`running`/`verifying`/`waiting_*` 任务时，仅重启该 Chrome 实例并记录 `chrome.auto_restart_idle` 审计日志（绝不波及其他 Chrome）。
   - **Web 控制台与 Lint 修复**：`TaskAdvancedFields` 增加 `Tab Cleanup on Complete` 下拉框；`ChromeForm`、`/chromes` 列表与 `/chromes/[id]` 详情页支持配置和一键切换单实例 `Idle Auto-Restart`；更新 `docs/api.md`，并在 `eslint.config.mjs` 忽略运行时 `data/**` 与 `tmp/**`。

12. **单 Chrome 多代理隔离管理与 Docker 构建代理分离（`TASK-048` ~ `TASK-052`）**：
   - **构建与运行态分离**：`docker-compose.yml` 与 `.env.example` 引入独立 `BUILD_HTTP_PROXY` / `BUILD_HTTPS_PROXY` / `BUILD_NO_PROXY` 仅供 `docker compose build` 安装依赖使用；运行时 Chrome 代理不再依赖 `.env` 写死。
   - **容器级代理注入与无损切换**：`browser-manager` `createChrome` 支持显式 `proxyUrl: null` 强制直连；新增 `recreateChrome`（CDP `gracefulCloseBrowser` 刷盘保留 Profile/Downloads 后仅重建该容器）与 `POST /internal/proxies/test` TCP 探测接口。
   - **API 代理中心与 Chrome 绑定**：新增 `kvdb.proxies` 表与 `/api/v1/proxies`（`local_port` 模式仅传端口如 `1080`/`1081` 自动拼成 `http://host.docker.internal:<port>`，`custom_url` 账密采用 `AES-256-GCM` 加密存库并脱敏输出）；`CreateChromeSchema` 默认 `proxyId: null`（直连），`PUT /api/v1/chromes/:id` 切换 `proxyId` 时在非 `ai_busy` 下自动无损重建容器。
   - **Web 控制台**：新增 `/proxies` 独立管理页与侧边栏入口，支持快速添加本地端口、Test 连通性探测及使用计数；`ChromeForm`、`/chromes` 列表与 `/chromes/[id]` 详情页支持单实例随时切换直连或任意 Proxy。

## 修改过的文件
- 镜像、契约与文档：`browser/chrome-base/Dockerfile`、`services/api/Dockerfile`、`docker-compose.yml`、`.env.example`、`eslint.config.mjs`、`packages/contracts/src/schemas.ts`、`packages/contracts/tests/schemas.spec.ts`、`README.md`、`docs/api.md`、`docs/deployment.md`、`docs/AI/ARCHITECTURE.md`、`docs/AI/TASK_INDEX.md`、`docs/AI/SESSION_STATE.md`、`docs/AI/tasks/{TASK-046..TASK-052}.md`
- 后端与 Worker：`services/api/src/{app.module,kvdb/kvdb.service,kvdb/schemas,browser-manager/browser-manager.client,chromes/chromes.controller,chromes/chromes.module,chromes/chromes.service,engines/engine-dispatcher.client,proxies/proxies.controller,proxies/proxies.module,proxies/proxies.service,schedules/schedules.controller,schedules/schedules.service,tasks/kvdb-task.worker,tasks/tasks.controller,tasks/tasks.module,tasks/tasks.service,vnc/vnc-proxy.gateway}.ts`、`services/browser-manager/src/{chrome-lifecycle,docker-client,profile-volumes,routes/chromes}.ts`、`services/playwright-worker/src/{action-executor,cdp-runner,server}.ts`、`services/browser-use-worker/app/{main,agent_runner,artifacts,llm_factory,schemas}.py`
- Web 控制台：`services/web/src/{lib/session.ts,lib/api-client.ts,lib/ui-helpers.ts,components/AppShell.tsx,components/ChromeForm.tsx,components/HumanInterventionCard.tsx,components/Icons.tsx,components/PromptTemplateBar.tsx,components/TaskSubmitForm.tsx,components/VncViewer.tsx,app/api/auth/route.ts,app/api/backend/[...path]/route.ts,app/page.tsx,app/chromes/page.tsx,app/chromes/[id]/page.tsx,app/models/page.tsx,app/profiles/page.tsx,app/proxies/page.tsx,app/schedules/page.tsx,app/tasks/page.tsx,app/tasks/[id]/page.tsx,app/templates/page.tsx}`
- 测试：`services/api/test/{chromes.service,kvdb-task.worker,proxies.service,schedules.service,tasks.service}.spec.ts`、`services/browser-manager/test/{chrome-routes,docker-client,profile-volumes}.spec.ts`、`services/playwright-worker/test/{action-executor,server}.spec.ts`、`services/browser-use-worker/tests/{test_agent_runner,test_llm_factory}.py`、`services/web/test/{api-client,auth-proxy,chrome-ui,task-ui}.spec.ts`、`tests/e2e/integration-flows.spec.ts`

## 已运行的验证命令及结果
- `pnpm test && pnpm typecheck && pnpm lint && pnpm build`：全部通过（`contracts` 7/7、`api` 37/37、`browser-manager` 9/9、`playwright-worker` 6/6、`web` 9/9，含 `/proxies` 静态页面构建通过）
- `services/browser-use-worker/.venv/bin/{python -m pytest,ruff,bandit}`：全部通过（11/11 pytest passed、`ruff` 无告警、`bandit` 0 issues）
- 上轮基础设施/安全脚本与全栈 Docker E2E 基线：`check-infra.sh`、`security-check.sh`、`smoke.spec.ts`（1/1）、`integration-flows.spec.ts`（4/4）、`tests/security/audit.spec.ts`（4/4）；本轮代码改动后尚未重新重建 Docker 镜像或重跑 Docker 全栈 E2E。

## 未解决问题与风险假设
1. 遵循工程规范未执行 `git commit` / `git push`，所有变更保留在工作区等待确认；当前宿主机运行中的 Docker 容器尚未重建，如需在 `192.168.31.110:10300` 生效需执行镜像重建与服务重启。
2. 本地宿主机的 `1080`/`1081` 等端口代理需开启“允许局域网连接（Allow LAN）”，容器内方可通过 `host.docker.internal:<port>` 连通（可在 `/proxies` 点击 `Test` 一键验证）。

## 下一步应该执行的 Task
无（`TASK-001` ~ `TASK-052` 已全部 `DONE`）。

## 下一次 session 应先读取的文件
`AGENTS.md`、`docs/AI/SESSION_STATE.md`、`docs/AI/TASK_INDEX.md`、`docs/AI/DECISIONS.md`
