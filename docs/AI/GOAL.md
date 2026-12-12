# GOAL.md — AI Browser API 项目总目标

## 1. 终极目标

构建一个可容器化部署、可视化管理多个独立持久化 Chrome 浏览器实例的 **AI 浏览器自动化平台（AI Browser API）**。

业务系统可以通过全异步的 HTTP REST API 指定目标 `chromeId`（及可选 `tabId`）、执行模式（自然语言或结构化 JSON 指令）、模型与引擎，驱动 AI 或确定性引擎操作已登录的真实浏览器环境；同时操作员可以通过 Web 管理后台与嵌入式远程桌面（noVNC）创建/管理浏览器与 Profile、人工登录网站、接管 AI 正在执行的浏览器或处理登录失效/验证码/MFA/敏感操作确认。

---

## 2. 核心验收指标（V1 MVP）

1. **多 Chrome 与 Profile 隔离持久化**
   - 可独立创建、查看、更新、删除 `Profile`，以及创建、启动、停止、重启、删除 `Chrome` 实例。
   - 全部持久化数据统一落盘于项目根目录 `./data/`（替代 Docker Named Volumes），删除 `Chrome` 容器默认保留关联 `Profile` 目录，重启或重建容器后登录态（Cookie、LocalStorage 等）持久保留（支持按 `browserType` 扩展多浏览器目录）。
   - 具备容器停止/重建前 CDP `Browser.close` 同步刷盘及异常退出后 `Singleton*` 锁文件自动清理机制。
2. **可视化远程桌面、AI 图形操作台与人工接管**
   - Web 后台可查看 Chrome 与标签页状态，通过鉴权 WebSocket 代理打开内嵌 noVNC 远程桌面，并在同一控制台直接下发 AI 指令、观测执行日志与截图。
   - 支持人工接管（`Takeover`）与释放（`Release`），接管期间阻塞 AI 对同一 Chrome 下发操作，避免人机抢占焦点与输入。
3. **双模式任务执行与可插拔无状态引擎**
   - 支持 `actions`（JSON 指令 DSL，由 `playwright-worker` 执行）与 `natural`（自然语言任务，由 `browser-use-worker` 执行）。
   - 引擎作为无状态独立容器通过语言无关的 Engine Adapter HTTP 契约接入，支持独立升级、替换和回滚；执行结束仅断开 CDP 会话，保持持久化 Chrome 存活。
4. **统一 AI API Key 管理、Profile 绑定与安全存储**
   - 支持 OpenAI、DeepSeek、Google Gemini、Qwen、NVIDIA NIM 官方及自定义 OpenAI-compatible 端点配置、默认切换与连通性测试（`/api/v1/models` 与 `/api/v1/ai-keys`），支持为每个 `Profile` 绑定专属 Key 并在派发任务时按需指定。
   - API Key 在数据库中采用 AES-256-GCM 加密存储，接口返回脱敏显示，切换模型即时生效。
5. **全异步任务编排、结果验证与统一 JSON 输出**
   - `POST /api/v1/tasks` 全异步非阻塞，立即返回 `202 Accepted` 与 `taskId`，支持轻量轮询（`GET /api/v1/tasks/:id`、`/result`、`/stats`）、SSE 事件流或可选 Webhook 回调，从容应对长耗时任务与高并发排队。
   - 基于 `kvdb-sdk` 统一实现持久化多键表存储（支持 `sqlite` 单机开发与 `postgresql` 生产部署一键切换）、任务队列（`Queue`/`Worker`）、Chrome 排他锁（`acquireLock`）、幂等守护、限流与分块产物存储。
   - 支持分层结果验证（`rule` / `llm` / `hybrid`），自动分类登录失效、验证码、MFA、权限不足、元素未找到等错误码，并输出统一结构化 JSON。
   - 支持 `waiting_login` / `waiting_verification` / `waiting_human` 暂停与人工介入后的 `/resume`、敏感操作 `/approve` / `/reject`。
6. **轻量部署与安全审计就绪**
   - 开发态可基于 `sqlite` 单机运行，生产态通过 `docker-compose.yml` 编排，结合 3 层网络隔离与内部服务鉴权，具备可重复执行的集成与端到端冒烟验证。
   - 完成静态代码检查、依赖漏洞审计（SAST/CVE）与运行时安全穿透/架构审计报告，交付简单、易用、高扩展、安全可用的 V1 版本。

---

## 3. 里程碑规划

| 里程碑 | 名称 | 涵盖任务 | 预期可验证产物 |
|---|---|---|---|
| **M1** | 工程骨架、共享契约与 `kvdb-sdk` 底座 | `TASK-001` ~ `TASK-006` | `pnpm` workspace + 根工程配置、共享 Zod 契约包、3 层隔离基础 Compose、NestJS API 骨架、`KvdbModule` 多键物理表 |
| **M2** | Chrome 基础镜像与生命周期管理 | `TASK-007` ~ `TASK-012` | `chrome-base` 镜像、`browser-manager` 容器与 Named Volume 编排、Profile/Chrome/Tab API、鉴权 noVNC 代理 |
| **M3** | 多模型管理与 Playwright 引擎 | `TASK-013` ~ `TASK-015` | 加密模型管理、多 Provider 适配器、无状态 `playwright-worker` Action DSL 执行服务 |
| **M4** | 全异步调度、锁控与结果验证中心 | `TASK-016` ~ `TASK-019` | 引擎注册表与定时巡检、全异步 `TasksModule`（`202 Accepted`）、`KvdbTaskWorker`、Blob 产物存储、`ResultAnalyzer` 验证器 |
| **M5** | Browser Use 自然语言引擎 | `TASK-020` ~ `TASK-021` | Python FastAPI `browser-use-worker`、CDP 附着、多模型路由与人工介入信号检测 |
| **M6** | Web 可视化管理后台 | `TASK-022` ~ `TASK-025` | Next.js 管理后台（`httpOnly` BFF 会话认证、Chrome/Profile/noVNC/Takeover、异步 Task 中心、Model & Engine 配置） |
| **M7** | 全栈集成、测试、安全审计与文档 | `TASK-026` ~ `TASK-031` | 服务 Dockerfiles、全栈 `docker-compose.yml`、全链路集成与 E2E 测试、SAST/CVE 检查、运行时安全与代码审计报告、运维文档 |
| **M8** | 统一 `./data/` 持久化与多浏览器目录规范 | `TASK-032` ~ `TASK-033` | 取消 Named Volumes、统一 `./data/{kvdb,postgres,browsers/<type>}` 绑定挂载、`data-init`、CDP `Browser.close` Cookie 刷盘 |
| **M9** | 图形化 AI 操作台与统一 AI API Key 管理 | `TASK-034` ~ `TASK-035` | 官方/NVIDIA/自定义 AI Key 管理（`/models` & `/ai-keys`）、Profile 绑定 Key 与任务级路由、`/chromes/:id` GUI 操作台 |
| **M10** | 生产级高可用加固、Prompt 快捷模板与人机协同升级 | `TASK-036` ~ `TASK-045` | 状态对账自愈、Takeover 防覆盖、人机恢复上下文、容器配额、Downloads 管理、Prompt 快捷模板、同源 VNC、严格验证与 Metrics |

---

## 4. 明确的非目标（Out of Scope for V1）

以下能力在 V1 阶段不予实现：

- **风控/验证绕过**：不实现任何自动破解 CAPTCHA、绕过 MFA 或对抗网站风控的机制；遇到风控统一进入 `waiting_verification` 交由人工处理。
- **Skyvern Worker 集成**：V1 聚焦构建语言无关的 Engine Adapter 契约并实现 `playwright-worker` 与 `browser-use-worker`；Skyvern 作为扩展引擎保留在引擎注册表扩展接口中。
- **多租户细粒度 RBAC / 计费系统**：V1 采用单管理员控制台会话 + API Bearer Key 认证，不做复杂组织权限树与计费模块。
- **Kubernetes / 多节点跨机编排**：V1 聚焦单机 Docker / Docker Compose 编排，`browser-manager` 通过接口预留未来集群调度扩展点。
- **外部对象存储集成**：V1 使用 `kvdb-sdk` 内置 `putBlob`/`getBlob` 256KB 分块存储产物，并通过 `ArtifactStorage` 抽象接口预留未来扩展 S3/MinIO 的能力。
