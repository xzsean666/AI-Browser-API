# ARCHITECTURE.md — AI Browser API 系统架构设计（事实来源）

**版本：** 1.2  
**状态：** 已实现基线（关键决策见 `docs/AI/DECISIONS.md`）

---

## 1. 核心架构原则：简单、全异步、易用、高扩展

1. **统一持久化与调度底座（`kvdb-sdk`）**：
   - 采用 `/ssd0/git/kvdb-nodejs`（`kvdb-sdk`）作为控制面唯一的数据、队列、分布式锁、幂等、限流、TTL 票据、事件订阅与大对象分块存储底座。
   - 通过环境变量 `KVDB_DRIVER` 与 `KVDB_URL` 无缝支持 `sqlite`（Node.js 24 原生 `node:sqlite`，单机轻量开发开箱即用，默认落盘 `./data/kvdb/ai-browser.sqlite`）与 `postgresql`（生产级持久化部署，落盘 `./data/postgres/`）。
   - 使用 `MultiKeySchema` 自动维护物理列与 B-Tree 索引，支持运行期调用 `addKey()` / `addIndex()` 动态扩展查询字段。
2. **100% 全异步 API 契约 + 图形化实时控制台**：
   - 任务提交接口 `POST /api/v1/tasks` 完全非阻塞：校验请求与幂等键、解析 AI API Key 路由、写入初始记录并推入持久化队列后，立即返回 **`202 Accepted`**（含 `taskId`、`statusUrl`、`resultUrl`、`eventsUrl`）。
   - 既支持外部系统通过 REST/SSE/Webhook 编程调用，也支持管理员通过 Web 控制台（`services/web`）直接在内嵌 noVNC 远程桌面旁下发自然语言/动作指令、实时观测步骤日志与截图，并内联处理人工接管与审批。
   - 后台消费通过 `Worker` 自动心跳（`autoHeartbeat`）支撑长耗时任务；当目标 Chrome 繁忙或处于人工接管态时，采用指数退避非阻塞延迟重排（含排队超时熔断），避免队列队头阻塞与写库风暴；启动与周期巡检自动对账释放无锁 `ai_busy` 并恢复孤儿任务；进入 `waiting_*` 人工挂起态后立即释放执行槽位，等待 `/resume` 或 `/approve` 携带 `resumeContext` 重新入队接续执行。
3. **无状态跨语言引擎契约**：
   - `services/api` 通过语言无关的内部 HTTP Engine Adapter 契约调用 `playwright-worker`（Node/Fastify）与 `browser-use-worker`（Python/FastAPI）。
   - 引擎执行产生的截图与页面快照随执行结果直接返回给 `api` 并存入 `kvdb` 分块 Blob，使引擎 Worker 保持 100% 无状态、易水平扩缩与独立升级。
4. **统一 AI API Key 管理与三级路由**：
   - `/api/v1/models` 与 `/api/v1/ai-keys` 统一管理官方 Provider（OpenAI、DeepSeek、Gemini、Qwen、NVIDIA NIM）与自定义兼容端点（`openai_compatible`），所有密钥采用 `AES-256-GCM` 加密落盘。
   - 支持将 AI API Key 绑定至指定 `Profile`（`defaultModelId`），并在任务派发时遵循 **`任务显式指定 (model/modelId) -> Chrome 绑定 Profile (defaultModelId) -> 全局默认 Key (isDefault)`** 三级优先级自动解析。
5. **三层网络隔离 + `./data/` 统一项目目录持久化闭环**：
   - `chrome-*` 容器仅接入 `ai-browser-browsers` 网络，与 `ai-browser-control`（`docker-socket-proxy`）和 `ai-browser-data`（数据库）物理隔离，阻断恶意网页 JS 通过 SSRF 横向攻击控制面或数据库；所有内部服务强制校验 `X-Internal-Token`。
   - 取消 Docker Named Volumes，全部持久化数据统一存放在项目根目录 `./data/`：`./data/kvdb/`（SQLite）、`./data/postgres/`（PostgreSQL 18）与 `./data/browsers/<browserType>/{profiles,downloads}/`（Chrome 及可扩展其他浏览器）。容器停止/重启/删除前由 `browser-manager` 发送 CDP `Browser.close` 同步刷盘 Cookie 与 Profile 状态，启动前在 `chrome-base` `entrypoint.sh` 自动清理残留 `Singleton*` 锁文件。

---

## 2. 系统拓扑图

```text
                       外部调用方 / 管理员浏览器
                                  |
                         HTTPS / WSS (Edge)
                                  |
            +---------------------+---------------------+
            |                                           |
            v                                           v
   +-----------------+                         +-----------------+
   |  services/web   | -- BFF httpOnly REST -> |  services/api   |
   |  (Next.js UI:   | <-- WSS (noVNC Proxy) - |  (NestJS Core:  |
   |   AI Operator,  |                         |   REST/SSE/WS,  |
   |   AI Keys, VNC) |                         |   Key Routing,  |
   +-----------------+                         |   ResultAnalyzer|
                                               +--------+--------+
                                                        |
               +----------------------------------------+--------------------+
               | [ai-browser-data]                      | [ai-browser-       | [ai-browser-browsers]
               v                                        |  browsers]         v
   +---------------------------+                        |           +---------------+
   |  kvdb-sdk 统一数据与队列底座 |                        |           | Engine Workers|
   |  - SQLite (./data/kvdb)   |                        v           | (无状态 HTTP + |
   |  - 或 PostgreSQL 18       |               +----------------+   | X-Internal-   |
   |    (./data/postgres)      |               | browser-manager|   |  Token Auth)  |
   |  (MultiKey / Queue / Lock |               | (X-Internal-   |   | - playwright  |
   |   TTL / Blob / Idempotent)|               |  Token Auth,   |   | - browser-use |
   +---------------------------+               |  ./data:/app/  |   +-------+-------+
               ^                               |   data)        |           |
               | (data-init 初始化目录属主)     +-------+--------+           |
                                                       |                    |
                                                       | [ai-browser-control]
                                                       v                    |
                                              +-----------------+           |
                                              | docker-socket-  |           |
                                              | proxy (scoped)  |           |
                                              +--------+--------+           |
                                                       | (create/start/stop)|
                                                       v                    |
                       ========================= ai-browser-browsers =================
                       |  chrome-001 (Xvfb + Openbox + x11vnc + websockify + cdp-proxy)|
                       |  - CDP 9222 (internal only) <--- Engine Worker & BM attach   |
                       |  - WS  6080 (internal only) <--- API noVNC Proxy connects    |
                       |  - Bind Mounts: ./data/browsers/<type>/{profiles,downloads}  |
                       |  - Isolated from control & data networks                     |
                       ================================================================
```

---

## 3. 代码仓库与模块边界

```text
ai-browser-api/
├── AGENTS.md                     # 工程红线与 Session 流程规范
├── package.json                  # pnpm workspace root
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── eslint.config.mjs
├── docker-compose.yml            # 全栈容器编排（data-init + ./data/ 绑定挂载 + 三层隔离网络）
├── .env.example
├── config/
│   └── engines.yml               # 静态引擎注册表（内部 URL 与能力种子）
├── data/                         # 运行时统一持久化根目录（Git 忽略）
│   ├── kvdb/                     # SQLite 数据库文件（ai-browser.sqlite / -wal / -shm）
│   ├── postgres/                 # PostgreSQL 18 数据目录（--profile postgres）
│   └── browsers/<browserType>/   # 默认 chrome，可扩展其他浏览器类型
│       ├── profiles/<profileId>/ # 浏览器 Profile 持久化目录（挂载至 /data/profile）
│       └── downloads/<chromeId>/ # 浏览器下载目录（挂载至 /data/downloads）
├── packages/
│   └── contracts/                # 跨 TS 服务共享 Zod Schemas、Enums、DTO
├── services/
│   ├── api/                      # NestJS 主控制面（kvdb-sdk 存储/队列/锁/Blob、Key 路由、ResultAnalyzer、VNC Proxy）
│   ├── browser-manager/          # Fastify + Dockerode 浏览器生命周期、./data 宿主机绑定与 CDP Browser.close 刷盘
│   ├── playwright-worker/        # Node.js + Playwright 无状态结构化动作执行 Worker
│   ├── browser-use-worker/       # Python + FastAPI + Browser Use 无状态自然语言 Worker
│   └── web/                      # Next.js App Router 控制台（BFF httpOnly 会话、GUI AI 操作台、统一 AI Keys、noVNC）
├── browser/
│   └── chrome-base/              # Chromium + Xvfb + Openbox + x11vnc + websockify + cdp-proxy.py
├── scripts/
│   ├── check-infra.sh            # Compose 隔离、端口红线与 ./data 绑定挂载检查
│   └── security-check.sh         # ESLint / Typecheck / Ruff / Bandit / Secret 扫描门禁
├── tests/
│   ├── e2e/                      # 异步冒烟与全链路集成测试
│   └── security/                 # 运行时安全穿透与落盘加密审计测试
└── docs/
    ├── api.md                    # 完整 HTTP / SSE / WebSocket 接口文档
    ├── deployment.md             # 环境变量、密钥生成、部署与引擎扩展指南
    ├── AI_AGENT_PROMPT.md
    └── AI/                       # ARCHITECTURE / DECISIONS / GOAL / AUDIT_REPORT / TASK_INDEX / SESSION_STATE
```

---

## 4. 核心子系统设计

### 4.1 `kvdb-sdk` 统一数据、队列与扩展底座

**依赖锁定规范**：按照 `/ssd0/git/kvdb-nodejs/docs/AI/SKILL.md` 规范，以 Git + Commit Hash 锁定依赖：
`"kvdb-sdk": "git+https://github.com/xzsean666/kvdb-nodejs.git#8607720f0182849214c72c9f1a91c63e0c069b1b"`

**核心能力映射**：

| 平台能力 | 使用的 `kvdb-sdk` 模块 | 工程落地要点 |
|---|---|---|
| 核心业务表 | `db.table(name, { schema: MultiKeySchema, autoBatch: false })` | 为 `profiles`、`chromes`、`models`、`engines`、`tasks` 建立物理二级索引（`status`、`chromeId`、`profileId`、`isDefault`、`priority` 等），实现 O(1) `getBy()` 点查与高性能 `findRecords()` |
| 高吞吐事件/审计日志 | `db.table(name, { schema, autoBatch: true })` | 利用 `WriteBatcher` 自动微批汇聚写入 `task_events` 与 `audit_logs`；停机时通过 `db.close()` 刷新缓冲区 |
| 全异步任务队列 | `db.queue("browser_tasks")` + `db.worker(...)` | 支持 `push()`（优先级 `priority`、延迟 `delayMs`、重试 `attempts` + `backoff`）、`autoHeartbeat: true` 防长任务租约过期、`getStats()` 查看队列统计 |
| Chrome 排他租约锁 | `db.acquireLock("chrome:<id>", { waitTimeoutMs: 0, autoHeartbeat: true })` | 获取失败时任务保持 `queued` 并 `push(..., { delayMs: 2000 })` 非阻塞重排，避免队头阻塞 |
| 幂等与限流保护 | `db.idempotent()` + `db.rateLimiter()` | 防止客户端重发重复建任务；保护 API/登录/模型探测接口防暴破 |
| noVNC 短时票据 | `db.table("vnc_tickets")` + `ttlMs: 60_000` | 原子读取并删除消费一次性 Ticket |
| 产物分块存储 | `artifactsTable.putBlob()` / `getBlob()` | 自动按 256KB 分块存入数据库并支持 `ttlMs` 自动清理（独立配置 `softDelete: false`） |
| 实时 SSE 与定时巡检 | `tasksTable.watch()` / `db.pubsub()` + `queue.schedule()` | 实时推送任务状态变化到 `/events` SSE；Cron 定期引擎健康巡检与历史任务清理（`queue.clean()`） |

> **Schema 规范红线**：所有 `MultiKeySchema` 的 `keys` 严禁使用保留字 `value`、`expires_at`、`_id`、`__proto__`、`constructor`、`prototype`；在默认 `timestamps: true` 时不使用 `created_at` / `updated_at` 作为自定义键名（统一使用驼峰 `createdAtMs` 或依赖内置时间戳列）。

### 4.2 Chrome 与多浏览器 Profile 持久化及生命周期管理

1. **实体分离与 Key 绑定**：
   - `Profile`：持久化浏览器配置实体（`id`, `name`, `browserType`, `volumeName`, `storagePath`, `boundChromeId`, `defaultModelId`, `status`, `notes`）。存储采用项目目录下受管宿主机目录 `./data/browsers/<browserType>/profiles/<profileId>`（默认 `browserType="chrome"`，挂载至容器内 `/data/profile`）；支持通过 `defaultModelId` 为每个 Profile 指定专属 AI API Key，且禁止跨 `browserType` 交叉绑定同一个 Profile。
   - `Chrome`：运行时容器实体（`id`, `name`, `browserType`, `profileId`, `containerId`, `containerName`, `status`, `controlMode`, `cdpHost`, `cdpPort`, `vncPort`）。
   - 删除 `Chrome`（`DELETE /api/v1/chromes/:id`）默认仅移除容器（并在下载目录为空时清理，非空则保留下载文件），保留 `Profile` 持久化目录（除非显式 `?deleteProfile=true` 且已确认解绑）。
2. **宿主机路径解析、同步刷盘与锁清理**：
   - `browser-manager` 挂载 `./data:/app/data`，通过显式 `HOST_DATA_DIR` 或 `resolveSelfBindSource()` 自检容器挂载源自动解析宿主机绝对路径后绑定至新建浏览器容器；`data-init` 确保 `./data/kvdb` 与 `./data/browsers` 对非 root 容器（uid `1000`）可读写。
   - **Cookie/状态同步刷盘**：由于 Chromium 默认每 30 秒异步提交 `SQLitePersistentCookieStore`，`browser-manager` 在执行 `stopChrome`、`restartChrome`、`deleteChrome` 停止容器前会先通过 CDP 发送 `Browser.close`（`CdpClient.gracefulCloseBrowser`），促使浏览器同步将 Cookie 与 LocalStorage 写入 `/data/profile`。
   - 启动前确认 `profileId` 未被其他运行中容器挂载；`chrome-base` `entrypoint.sh` 自动清理遗留 `SingletonLock`、`SingletonSocket`、`SingletonCookie`，随后轮询 `http://<container>:9222/json/version` 直至就绪。
3. **标签页（Tab）定位策略**：
   - 支持指定存活的 `tabId`（CDP `targetId`）、`tabStrategy: "active"`、`tabStrategy: "new"` 或 `tabStrategy: "target"`；指定不存在的 `tabId` 时快速失败返回 `ELEMENT_NOT_FOUND`（含 `TAB_NOT_FOUND`）。
4. **容器安全与网络隔离**：
   - Chromium 监听 `127.0.0.1:9223`，容器内 `cdp-proxy.py` 监听 `0.0.0.0:9222` 并重写 `Host` 与 `/json/*` 响应内的 `webSocketDebuggerUrl` 转发至 `127.0.0.1:9223`；容器**仅接入 `ai-browser-browsers` 网络**，绝不向宿主机暴露 `9222` 或 `5900`/`6080` 端口。

### 4.3 并发控制与人机接管状态机

| Chrome `controlMode` | 含义 | 允许操作 |
|---|---|---|
| `idle` | 空闲可用 | 可接收异步任务或开启人工接管 |
| `ai_busy` | 正在执行 AI 任务 | 持有 `kvdb` 排他锁；同 Chrome 新任务自动延迟重排；支持人工强制 `takeover` |
| `paused_waiting_human` | 任务暂停等待人工处理（登录/验证码/MFA/确认） | Worker 槽位已释放，AI 暂停操作；等待人工通过 noVNC 处理并调用 `/resume` 或 `/approve`/`/reject` 重新入队 |
| `human_takeover` | 人工主动接管浏览器 | 阻塞该 Chrome 上所有新任务出队执行，直至调用 `/release` |

### 4.4 语言无关 Engine Adapter 契约（无状态设计）

`services/api` 的 `KvdbTaskWorker` 拿到任务与 Chrome 锁后，通过 `EngineDispatcherClient` 调用目标引擎服务（携带 `X-Internal-Token`）：

- `GET /health` -> `{ engineId, version, status, modes: ["actions"] | ["natural"], activeTasks, maxConcurrency }`
- `POST /v1/execute` -> 请求体包含 `taskId`, `mode`, `cdpWsUrl`, `targetId`, `tabStrategy`, `instruction` / `actions`, `extractionSchema`, `sensitiveActions`, `model`（临时解密的 Provider 与 `apiKey`）, `limits`（`timeoutMs`, `maxSteps`）。
- `POST /v1/tasks/:taskId/cancel` -> 协作式中止执行并清理上下文。

**强制契约约束**：
1. Engine Worker **绝不启动新浏览器**，也**绝不向远端 Chrome 发送 CDP `Browser.close`**（Playwright 在 `connectOverCDP` 后调用 `browser.close()` 仅关闭本任务 CDP 传输通道，不关闭远端 Chrome 进程）。
2. Engine Worker 返回原始执行结果，其中的截图与快照以结构化产物载荷返回（`artifacts: [{ type, mimeType, filename, contentBase64 }]`），由 `services/api` 统一写入 `kvdb` `putBlob()`，保持 Worker 100% 无状态。
3. 遇到敏感操作（付款、下单、删除、发送消息）或登录/验证码/MFA 时，返回 `executionStatus: "needs_human"` 与 `humanReason`，由 `api` 更新任务为 `waiting_*` 并保存恢复上下文。

### 4.5 结构化 JSON Action DSL（V1）

`mode: "actions"` 支持强类型原子指令集：`goto`、`click`（支持 `sensitive?`）、`fill`（支持 `sensitive?`）、`select`、`press`、`waitFor`、`scroll`、`extract`、`snapshot`、`screenshot`。

### 4.6 统一 AI API Key 管理、官方/自定义端点与密钥安全路由

- `models` 表存储加密密钥（`AES-256-GCM`，主密钥来自 `APP_ENCRYPTION_KEY`）与脱敏串 `apiKeyMasked`，支持备注字段 `notes`。
- 同时通过 `/api/v1/models` 与 `/api/v1/ai-keys` 路由暴露统一管理 API（增删改查、设默认、连通性探测 `POST .../test`）；删除 Key 时自动清空引用该 Key 的 `Profile.defaultModelId`。
- **支持 Provider**：
  - 官方直连：`openai`、`deepseek`、`gemini`、`qwen`、`nvidia`（NVIDIA NIM 默认端点 `https://integrate.api.nvidia.com/v1`）。
  - 自定义端点：`openai_compatible`（任意 OpenAI-compatible 代理、OneAPI、vLLM、Ollama、Mock LLM 等）或为官方 Provider 覆写自定义 `baseUrl`。
- **任务派发三级密钥路由**：
  1. `POST /api/v1/tasks` 显式传入 `model` 或 `modelId` -> 优先使用该指定 Key；
  2. 未显式指定时，读取目标 Chrome 关联 Profile 的 `defaultModelId`；
  3. Profile 未绑定时，回退至全局 `isDefault: true` 默认 Key。

### 4.7 全异步任务流、分层验证与统一错误码

#### 全异步执行与状态流转

```text
POST /api/v1/tasks (校验 + 幂等检查 + 三级 AI Key 解析 + 写入 tasks 表 + queue.push)
  └── 立即返回 202 Accepted { taskId, status: "queued", statusUrl, resultUrl, eventsUrl }

后台 KvdbTaskWorker 异步消费：
queued -> running -> verifying -> success
             |           |
             |           +------> failed
             |
             +--> waiting_login / waiting_verification / waiting_human (释放 Worker 槽位)
             |         |
             |         +-- (/resume or /approve -> queue.push) --> running
             |         +-- (/reject or /cancel)                --> cancelled / failed
             |
             +--> timeout / cancelled / failed
```

#### 分层结果验证（`ResultAnalyzer`）
- `verificationMode: "rule" | "llm" | "hybrid"`（`actions` 默认 `rule`；`natural` 默认 `hybrid`）。
- Rule 层基于页面 URL、HTTP 状态、表单元素、风控关键字与可选 `extractionSchema` 快速拦截登录失效/验证码/MFA/页面异常；LLM 层结合 `finalUrl`、摘要、执行日志与截图评估目标是否达成。

#### 统一错误码（Canonical Error Codes）
- 认证与权限：`LOGIN_EXPIRED`、`LOGIN_REQUIRED`、`PERMISSION_DENIED`
- 风控与人工：`CAPTCHA_REQUIRED`、`MFA_REQUIRED`、`SENSITIVE_ACTION_BLOCKED`、`HUMAN_REJECTED`
- 网络与页面：`NETWORK_ERROR`、`PAGE_LOAD_FAILED`、`ELEMENT_NOT_FOUND`、`ACTION_FAILED`、`SITE_ERROR`
- 调度与平台：`TASK_TIMEOUT`、`TASK_CANCELLED`、`TASK_GOAL_NOT_MET`、`CHROME_UNAVAILABLE`、`ENGINE_ERROR`、`MODEL_ERROR`、`VALIDATION_ERROR`、`UNKNOWN_ERROR`

#### 统一查询结果格式（轮询友好）
`GET /api/v1/tasks/:id/result` 始终返回一致结构（未完成时 `ready: false`）：
```json
{
  "taskId": "tsk_01J...",
  "ready": true,
  "status": "success",
  "success": true,
  "chromeId": "chr_01J...",
  "tabId": "E8F3A1...",
  "mode": "natural",
  "model": "deepseek-chat",
  "engine": "browser-use",
  "summary": "已打开订单后台并提取最近 10 条订单编号与金额。",
  "data": { "orders": [] },
  "verification": { "mode": "hybrid", "passed": true, "confidence": 0.96, "reason": "...", "checks": [] },
  "error": null,
  "screenshot": "/api/v1/artifacts/art_01J...",
  "artifacts": [{ "id": "art_01J...", "type": "screenshot", "url": "/api/v1/artifacts/art_01J..." }],
  "executionLog": [],
  "createdAt": "2026-12-11T14:00:00.000Z",
  "startedAt": "2026-12-11T14:00:01.000Z",
  "completedAt": "2026-12-11T14:00:24.000Z"
}
```

### 4.8 Web 图形化管理后台与 BFF 安全代理（`services/web`）

- **BFF 会话隔离**：浏览器前端不持有长效 `API_TOKENS`；`/login` 提交 Token 经 `/api/auth` 校验后签发 `AES-256-GCM` 加密的 `httpOnly` Cookie（`ai_browser_session`），所有前端请求经 `/api/backend/*` 代理并做路径段穿越校验后转发至 `services/api`。
- **图形化 AI 浏览器操作台（`/chromes/:id`）**：将实时嵌入式 noVNC 远程桌面（使用 `60s` 一次性 Ticket 连接 `WS /ws/vnc/:id`）与 **AI Browser Operator** 面板并排集成——操作员可直接选择目标标签页与本次 AI Key 下发自然语言或 Action 指令，实时轮询查看步骤日志、截图与结构化结果，并在同一画面完成人工接管（`Takeover`/`Release`）、登录/验证码恢复（`Resume`）或敏感操作审批（`Approve`/`Reject`）。
- **统一 AI API Key 与 Profile 绑定台（`/models`、`/ai-keys`、`/profiles`、`/tasks`）**：支持官方预设（OpenAI / DeepSeek / Gemini / Qwen / NVIDIA NIM）与自定义兼容端点管理、连通性测试、Profile 列表行内绑定/切换专属 Key，以及在派发任务时展示并按需覆盖所属 Profile 的默认 Key。

---

## 5. 完整 HTTP API 与实时接口规范

所有业务接口位于 `/api/v1` 前缀下，需通过 `Authorization: Bearer <API_TOKEN>` 鉴权（`GET /api/v1/health` 除外）。

### 系统健康与认证校验
- `GET /api/v1/health` — 返回 API、`kvdb-sdk` 驱动与运行指标（`db.getMetrics()`）、`browser-manager` 健康状态（`@Public()`）
- `GET /api/v1/auth/verify` — 校验 Bearer API Token 有效性（供 Web BFF 登录验证）
- `GET /api/v1/metrics` — 返回 Prometheus `text/plain` 格式运行指标（`kvdb` 读写、队列状态与 Chrome 计数）

### Profile 管理与 AI Key 绑定
- `POST /api/v1/profiles`（支持 `browserType`、`defaultModelId`）、`GET /api/v1/profiles`、`GET /api/v1/profiles/:id`、`PUT /api/v1/profiles/:id`（更新名称/备注或绑定/解绑 `defaultModelId`）、`DELETE /api/v1/profiles/:id`

### Chrome 实例、VNC 与人工接管
- `POST /api/v1/chromes`、`GET /api/v1/chromes`、`GET /api/v1/chromes/:id`
- `POST /api/v1/chromes/:id/start`、`POST /api/v1/chromes/:id/stop`、`POST /api/v1/chromes/:id/restart`、`DELETE /api/v1/chromes/:id`
- `POST /api/v1/chromes/:id/vnc-session`、`WS /ws/vnc/:id?ticket=...`
- `POST /api/v1/chromes/:id/takeover`、`POST /api/v1/chromes/:id/release`

### 标签页与下载文件管理
- `GET /api/v1/chromes/:id/tabs`、`POST /api/v1/chromes/:id/tabs`、`DELETE /api/v1/chromes/:id/tabs/:tabId`
- `GET /api/v1/chromes/:id/downloads`、`GET /api/v1/chromes/:id/downloads/:filename`、`DELETE /api/v1/chromes/:id/downloads/:filename`

### Prompt 快捷模板（`/api/v1/templates`）
- `GET /api/v1/templates`、`GET /api/v1/templates/:id`、`POST /api/v1/templates`、`PUT /api/v1/templates/:id`、`DELETE /api/v1/templates/:id`、`POST /api/v1/templates/:id/render`

### 全异步任务中心
- `POST /api/v1/tasks` — **立即返回 `202 Accepted`**（支持 `model` / `modelId` 显式覆盖、`idempotencyKey`、`priority`、`delayMs`、`webhookUrl`）
- `GET /api/v1/tasks` — 分页/按状态/按 `chromeId` 查询任务队列列表
- `GET /api/v1/tasks/stats` — 查询队列各状态统计计数（`waiting` / `active` / `delayed` / `completed` / `failed` / `pausedOrHuman`）
- `GET /api/v1/tasks/:id` — 轻量查询任务当前状态与进度
- `GET /api/v1/tasks/:id/result` — 获取统一结果 JSON（含 `ready` 标记）
- `GET /api/v1/tasks/:id/history` — 查询任务状态流转事件历史（`task_events`）
- `GET /api/v1/tasks/:id/events` — SSE 实时订阅任务状态与步骤变更
- `POST /api/v1/tasks/:id/cancel`、`POST /api/v1/tasks/:id/resume`、`POST /api/v1/tasks/:id/approve`、`POST /api/v1/tasks/:id/reject`、`POST /api/v1/tasks/:id/retry`
- `DELETE /api/v1/tasks/:id`、`POST /api/v1/tasks/cleanup`、`GET /api/v1/audit-logs`

### 统一 AI API Keys、模型、引擎与产物下载
- `GET/POST /api/v1/models`、`GET/PUT/DELETE /api/v1/models/:id`、`PUT /api/v1/models/default`、`POST /api/v1/models/:id/test`
- 等价路由别名：`/api/v1/ai-keys`、`GET/PUT/DELETE /api/v1/ai-keys/:id`、`PUT /api/v1/ai-keys/default`、`POST /api/v1/ai-keys/:id/test`
- `GET /api/v1/engines`、`GET /api/v1/engines/:id`、`PUT /api/v1/engines/default`
- `GET /api/v1/artifacts/:id` — 流式读取 `kvdb-sdk` Blob 产物（截图/快照）
