# DECISIONS.md — 核心技术决策记录（ADR）

本文档记录 AI Browser API 项目的关键技术选型与架构边界决策，作为所有编码与测试任务的权威依据。

> **状态说明**：`ADR-001` ~ `ADR-015` 已确认为 `ACCEPTED`，作为当前项目架构与演进的权威技术基线。

---

## 决策总览

| 编号 | 决策主题 | 核心方案 | 影响范围 | 状态 |
|---|---|---|---|---|
| **ADR-001** | 跨语言引擎通信 | API 内部队列调度 + 语言无关 HTTP Engine Adapter 契约（无状态传图/结果） | API 与所有引擎 Worker | `ACCEPTED` |
| **ADR-002** | Docker 权限隔离 | 仅 `browser-manager` 通过受限 `docker-socket-proxy` 操作带标签容器与受管持久化目录 | 基础设施与容器编排 | `ACCEPTED` |
| **ADR-003** | 统一数据与队列底座 | 全量采用 `kvdb-sdk`（Multi-Driver + MultiKey + Queue/Worker + Lock + Blob + Watch + RateLimiter + Idempotent） | 全数据层与任务调度 | `ACCEPTED` |
| **ADR-004** | 全异步 API 契约 | `POST /tasks` 立即返回 `202 Accepted`，支持高效轮询、队列统计、SSE 与可选 Webhook | 任务 API 与执行器 | `ACCEPTED` |
| **ADR-005** | 并发控制与人机接管 | `kvdb` Chrome 排他锁 + 非阻塞延迟重入队 + `takeover/release` + `resume/approve/reject` | API、Chrome 锁与 Web UI | `ACCEPTED` |
| **ADR-006** | 配置单一事实来源 | `kvdb` 为运行时唯一事实来源；`config/engines.yml` 仅作静态基础设施端点种子 | 模型与引擎配置 | `ACCEPTED` |
| **ADR-007** | 分层验证与分块产物存储 | `ResultAnalyzer`（`rule`/`llm`/`hybrid`）+ `kvdb-sdk` `putBlob`/`getBlob` 统一存储产物 | 验证器与产物存储 | `ACCEPTED` |
| **ADR-008** | 鉴权与 Web BFF 会话 | API Bearer Key + Web 端 `httpOnly` Cookie BFF 代理 + `kvdb` TTL 表管理单次 VNC Ticket | 鉴权与管理后台 | `ACCEPTED` |
| **ADR-009** | 内部 CDP 转发、传输隔离与刷盘 | `cdp-proxy.py` 内部 CDP 转发 + 引擎严禁发送远端 `Browser.close` + `browser-manager` 停机前同步刷盘 + `Singleton*` 锁清理 | `chrome-base`、`browser-manager` 与各引擎 | `ACCEPTED` |
| **ADR-010** | 三层网络隔离与内部令牌 | `control` / `data` / `browsers` 三层网络隔离防 Chrome SSRF + 全内部服务校验 `X-Internal-Token` | Compose 网络与全部内部服务 | `ACCEPTED` |
| **ADR-011** | 项目目录 `./data` 统一持久化 | 全部持久化数据（SQLite、PostgreSQL 与多浏览器 Profile/Downloads）统一落在项目根目录 `./data/`，替代 Docker Named Volumes | 基础设施、`chrome-base` 与 `browser-manager` | `ACCEPTED` |
| **ADR-012** | 统一 AI API Key 与三级路由 | `/api/v1/models` 与 `/api/v1/ai-keys` 统一管理官方（含 NVIDIA NIM）与自定义兼容端点；支持 Profile 绑定与 `任务 -> Profile -> 全局` 三级路由 | `contracts`、`api`、`browser-use-worker`、`web` | `ACCEPTED` |
| **ADR-013** | 图形化浏览器 AI 操作控制台 | Web 后台 `/chromes/:id` 将 live noVNC 远程桌面与 AI Browser Operator 面板集成，支持可视化派发、实时轮询与内联人工干预 | `services/web` | `ACCEPTED` |
| **ADR-014** | 生产级高可用自愈、配额与人机恢复上下文 | 启动/周期对账解锁僵尸 `ai_busy`/孤儿任务；Takeover 防并发覆盖；`resumeContext` 透传双引擎；容器内存/CPU/PID 硬配额与生产密钥防呆 | 全服务与编排 | `ACCEPTED` |
| **ADR-015** | Prompt 快捷模板与受管 Downloads 访问 | `kvdb` 持久化内置与自定义 Prompt 模板（共享 `{{var}}` 纯文本渲染）；`browser-manager` 受控暴露 Chrome 下载目录列表与下载 | `contracts`、`api`、`browser-manager`、`web` | `ACCEPTED` |

---

## ADR 详细记录

### ADR-001：语言无关的 Engine Adapter 协议与无状态 Worker
- **状态**：`ACCEPTED`
- **决策**：`services/api` 通过统一内部 HTTP 契约调用 `playwright-worker`（Node/Fastify）与 `browser-use-worker`（Python/FastAPI）；执行产生的截图/快照通过响应载荷回传 `api` 统一入库，Worker 自身完全无状态，便于横向扩缩容与独立升级回滚。

### ADR-002：通过 `docker-socket-proxy` 隔离 Docker Socket 权限
- **状态**：`ACCEPTED`
- **决策**：部署受限 `docker-socket-proxy`（开放 `CONTAINERS=1`、`VOLUMES=1`、`NETWORKS=1`、`INFO=1`、`POST=1`、`ALLOW_START=1`、`ALLOW_STOP=1`、`ALLOW_RESTARTS=1`，严格禁用 `EXEC=0`/`IMAGES=0`/`SWARM=0`/`BUILD=0`/`COMMIT=0`/`SECRETS=0`）；仅允许 `browser-manager` 访问，且所有受管容器/卷强制打标 `ai-browser.managed=true`。

### ADR-003：采用 `kvdb-sdk` 作为统一数据、队列与扩展底座
- **状态**：`ACCEPTED`
- **决策**：
  - 引入 `/ssd0/git/kvdb-nodejs`（`kvdb-sdk` Git + Commit Hash 锁定：`git+https://github.com/xzsean666/kvdb-nodejs.git#8607720f0182849214c72c9f1a91c63e0c069b1b`）。
  - 通过 `KVDB_DRIVER`（默认开发态 `sqlite`，生产态可切换 `postgresql` 等驱动）一键切换存储引擎，应用代码保持一致。
  - 利用 `MultiKeySchema` 自动创建物理表与 B-Tree 索引并支持零停机 `addKey` 演进。
  - 直接使用 SDK 内置的 `Queue`/`Worker`（含 `autoHeartbeat`、优先级、延迟、指数退避）、`acquireLock`、`idempotent`、`rateLimiter`、`watch`/`pubsub`、`queue.schedule`、`putBlob`/`getBlob` 与 `getMetrics`。
- **工程红线**：业务状态表配置 `autoBatch: false` 确保写后即读一致；日志与审计表开启 `autoBatch: true` 并在停机时执行 `db.close()`；严格遵守 `SKILL.md` 第 8 节保留字与 `BlobStorage` 不混用 `softDelete` 规范。

### ADR-004：全异步任务提交与轮询友好接口契约
- **状态**：`ACCEPTED`
- **决策**：
  - `POST /api/v1/tasks` 完成校验、幂等查重、`tasks` 表初始化和 `queue.push()` 后立即返回 **`202 Accepted`** 及 `{ taskId, status: "queued", statusUrl, resultUrl, eventsUrl }`。
  - 提供轻量 O(1) 状态接口 `GET /api/v1/tasks/:id`、队列统计 `GET /api/v1/tasks/stats`、统一结果接口 `GET /api/v1/tasks/:id/result`（含 `ready: boolean`）、SSE 流 `/events` 及可选 `webhookUrl`。
  - 人工介入挂起（`waiting_login` / `waiting_verification` / `waiting_human`）时释放队列 Worker 槽位；人工调用 `/resume` 或 `/approve` 时重新 `queue.push()` 恢复。

### ADR-005：Chrome 排他锁与非阻塞延迟重排
- **状态**：`ACCEPTED`
- **决策**：默认采用 Chrome 实例级排他锁（`db.acquireLock("chrome:<id>")`）。若同一 Chrome 当前正忙或处于 `human_takeover`，新任务不阻塞 Worker 线程空等，而是重新入队并设置短暂延迟（`delayMs: 2000`，不消耗失败重试次数），确保其他 Chrome 的队列任务不受影响。

### ADR-006：配置单一事实来源
- **状态**：`ACCEPTED`
- **决策**：`kvdb-sdk` 管理的数据库为模型、Profile、Chrome 与任务配置的唯一运行时事实来源；`config/engines.yml` 仅在启动时注册/更新静态引擎端点，不覆盖管理员已设置的默认引擎选择。

### ADR-007：分层结果验证（Rule + LLM）与 `kvdb` Blob 产物存储
- **状态**：`ACCEPTED`
- **决策**：`ResultAnalyzer` 支持 `rule`（`actions` 默认）、`llm`、`hybrid`（`natural` 默认）；截图与快照通过 `kvdb-sdk` `putBlob()`/`getBlob()` 分块存库并配置 TTL 过期策略，经 `/api/v1/artifacts/:id` 鉴权下载。

### ADR-008：V1 鉴权模型（API Key + Web BFF `httpOnly` Cookie + VNC Ticket）
- **状态**：`ACCEPTED`
- **决策**：业务 API 使用 `API_TOKENS` Bearer 鉴权与 `db.rateLimiter()` 保护；Web 后台通过 `/login` 校验后写入加密 `httpOnly` Cookie 并经 `/api/backend/*` 代理；noVNC 使用存入 `kvdb`（`ttlMs: 60_000`）的单次有效 Ticket。

### ADR-009：内部 CDP 转发、“不断开即不关浏览器”、同步刷盘与锁清理
- **状态**：`ACCEPTED`
- **决策**：
  - `chrome-base` 通过 `/usr/local/bin/cdp-proxy.py` 在内部网络监听 `9222` 并重写 `Host` 与 `webSocketDebuggerUrl` 转发至 `127.0.0.1:9223`。
  - 引擎 Worker 严禁向远端 Chrome 发送关闭浏览器的指令（Playwright `connectOverCDP` 后调用 `browser.close()` 仅关闭本任务 CDP WebSocket 传输层）。
  - `browser-manager` 在执行 `stopChrome`/`restartChrome`/`deleteChrome` 前由 `CdpClient.gracefulCloseBrowser()` 发送 CDP `Browser.close` 促使 Chromium 同步刷盘 Cookie 与 Profile 状态；`chrome-base` `entrypoint.sh` 在启动 Chromium 前自动清理目录内残留 `Singleton*` 锁文件。

### ADR-010：三层网络隔离与内部服务 `X-Internal-Token`
- **状态**：`ACCEPTED`
- **决策**：划分 `ai-browser-control`（Proxy ↔ `browser-manager`）、`ai-browser-data`（数据库 ↔ `api`）、`ai-browser-browsers`（`chrome-*` ↔ Workers/`api`）三张隔离网络，阻断恶意网页 JS 通过 SSRF 访问控制面与数据库；`browser-manager`、`playwright-worker`、`browser-use-worker` 全部强制校验 `X-Internal-Token`。

### ADR-011：项目根目录 `./data` 统一持久化与多浏览器目录隔离
- **状态**：`ACCEPTED`（2026-12-12 由用户确认从 Docker Named Volume 规范化升级为项目根目录 `./data/` 绑定挂载）
- **决策**：
  - 取消 `docker-compose.yml` 中的顶层 Docker Named Volumes，所有持久化数据统一落在项目根目录 `./data/`：
    - `./data/kvdb/`：`kvdb-sdk` SQLite 数据库（`ai-browser.sqlite`）
    - `./data/postgres/`：PostgreSQL 18 数据目录（启用 `--profile postgres` 时）
    - `./data/browsers/<browserType>/profiles/<profileId>/`：浏览器 Profile 持久化目录（默认 `browserType="chrome"`，支持扩展其他浏览器类型），挂载至浏览器容器 `/data/profile`
    - `./data/browsers/<browserType>/downloads/<instanceId>/`：浏览器下载目录，挂载至浏览器容器 `/data/downloads`
  - `browser-manager` 挂载 `./data:/app/data`，通过 `HOST_DATA_DIR` 或容器自检（`resolveSelfBindSource`）自动解析宿主机绝对路径后绑定至新建浏览器容器，保留“删除容器不删 Profile 目录”约束，并在 `data-init` 中保障非 root 容器（uid `1000`）的目录读写权限。

### ADR-012：统一 AI API Key 管理与三级路由（官方 / NVIDIA / 自定义 + Profile 绑定）
- **状态**：`ACCEPTED`（2026-12-12 新增并落地；同日扩展同 Key 多模型分组与推理/纯文本模型兼容）
- **决策**：
  - 扩展 `ModelProvider` 支持 `nvidia`（NVIDIA NIM 默认端点 `https://integrate.api.nvidia.com/v1`）与自定义兼容端点 `openai_compatible`，统一由 `/api/v1/models` 与 `/api/v1/ai-keys` 管理并采用 `AES-256-GCM` 加密存储。
  - 支持通过 `sourceModelId` 复用已有配置组的加密 API Key 创建多个不同模型分组（返回非可逆 `keyFingerprint` 识别同源密钥），并在任务级支持 `modelName` 临时覆盖模型 ID。
  - 在 `Profile` 实体引入 `defaultModelId`（`PUT /api/v1/profiles/:id`），支持为不同业务 Profile 绑定独立 AI Key（删除 Key 时自动解绑关联 Profile）。
  - 任务派发遵循 `任务显式指定 model/modelId（匹配 id / name / modelName） -> Chrome 关联 Profile defaultModelId -> 全局默认 Key` 三级优先级解析。

### ADR-013：图形化浏览器 AI 操作控制台（Remote Desktop + AI Operator）
- **状态**：`ACCEPTED`（2026-12-12 新增并落地）
- **决策**：Web 后台 `/chromes/:id` 将 live noVNC 远程桌面与交互式 **AI Browser Operator** 面板集成在同一工作区，支持图形化选择 AI Key、下发自然语言/动作指令、实时观测步骤日志与截图，并内联执行 `Takeover/Release`、`Resume` 与 `Approve/Reject`。

### ADR-014：生产级高可用自愈、容器配额与人机恢复上下文
- **状态**：`ACCEPTED`（2026-12-12 M10 生产加固基线）
- **决策**：
  - `KvdbTaskWorker` 启动与周期巡检自动对账：释放无活跃分布式锁的残留 `ai_busy` 状态并恢复孤儿任务；任务收尾更新 `controlMode` 前检查是否已被管理员切换为 `human_takeover`，严禁覆盖人工接管态。
  - 锁等待重排采用指数退避与排队超时熔断；可重试 `ENGINE_ERROR` 走 `kvdb` 队列退避重试；SSE 定时发送 `heartbeat` 保活；Webhook 增加 DNS 解析私网过滤、禁止重定向、HMAC-SHA256 签名与重试。
  - `EngineExecuteRequest` 增加 `resumeContext`（`humanNote`, `approved`, `pausedAtStep`, `finalUrl`），确保人工登录/审批后双引擎能真正接续执行且不陷入重复审批死循环。
  - `browser-manager` 为所有浏览器容器强制设置 `Memory`、`NanoCpus`、`PidsLimit`、日志轮转与最大实例上限；`api` 在生产模式拦截默认占位密钥并支持 `TRUST_PROXY` 限流边界。

### ADR-015：Prompt 快捷模板与受管 Downloads 访问
- **状态**：`ACCEPTED`（2026-12-12 M10 增效能力）
- **决策**：
  - 通过 `/api/v1/templates` 管理并播种高频内置 Prompt/Action 模板，在 `@ai-browser/contracts` 统一实现纯文本 `{{var}}` 变量提取与渲染（零脚本执行、前后端共享零冗余），Web 端通过可复用组件 `PromptTemplateBar` 一键套用至 `/chromes/:id` 与 `/tasks`。
  - 利用既有 `./data/browsers/<type>/downloads/<chromeId>` 受管目录，通过 `browser-manager` 路径安全校验接口与 `/api/v1/chromes/:id/downloads` 对外提供下载文件浏览、下载与删除。
