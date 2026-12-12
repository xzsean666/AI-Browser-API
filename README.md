# AI Browser API

可容器化部署、可视化管理多个独立持久化 Chrome 实例的 **AI 浏览器自动化平台**。业务系统可通过全异步 REST API 指定持久化 `chromeId`（及可选 `tabId`）、执行模式（`natural` 自然语言或 `actions` 结构化 JSON DSL）、模型与无状态引擎操作已登录浏览器环境；操作员可通过 Next.js 管理后台与嵌入式 noVNC 远程桌面进行人工登录、随时接管（`Takeover`）/释放（`Release`），以及处理登录失效、验证码/MFA 挂起或敏感操作审批。

---

## 核心特性

- **统一 `./data/` 项目目录与多浏览器持久化**：不使用 Docker Named Volumes，全部持久化数据集中于当前项目 `./data/`（`./data/kvdb`、`./data/postgres`、`./data/browsers/<browserType>/{profiles,downloads}`）；删除或重建浏览器容器默认保留 Profile 目录与 Cookie/LocalStorage 登录态，启动前自动清理 Chromium `Singleton*` 锁文件。
- **全异步 `202 Accepted` API 与 `kvdb-sdk` 统一底座**：基于 `kvdb-sdk` 实现 MultiKey 持久化表（一键切换 `sqlite` / `postgresql`）、任务队列与自动心跳、Chrome 排他锁（非阻塞延迟重排）、幂等键、限流、TTL 票据与 256KB 分块产物存储（Blob）。
- **图形化 AI 浏览器操作台、Prompt 快捷模板与统一 AI API Key 管理**：Web 管理后台（`/chromes/:id`）支持在增强版 noVNC 远程桌面（自适应缩放、全屏、剪贴板快贴）旁直接套用 **Prompt 快捷模板（`/templates`、`{{var}}` 变量渲染）** 下发 AI 自然语言或 Actions 指令、查看/下载浏览器下载文件（Downloads）、实时执行日志/截图与人工接管审批；`/models`（`/ai-keys`）统一管理官方（OpenAI / DeepSeek / Gemini / Qwen / NVIDIA NIM）与自定义兼容端点 Key，支持为不同 `Profile` 指定专属 Key 并在派发任务时按需覆盖。
- **生产级高可用调度与容器配额保护**：`KvdbTaskWorker` 具备启动/周期僵尸 `ai_busy` 自愈对账、Takeover 防并发覆盖、指数退避锁重排、可重试引擎错误队列退避、健康负载路由与 SSE 心跳保活；人工 `/resume` 与 `/approve` 自动透传 `resumeContext` 至双引擎避免失忆与审批死循环；`browser-manager` 对所有浏览器容器强制实施内存/CPU/PID 硬配额与日志轮转，并提供 `/api/v1/metrics` Prometheus 监控指标。
- **无状态跨语言引擎架构**：通过统一内部 HTTP Engine Adapter 契约调度 `playwright-worker`（Node.js + Fastify，`actions` 模式）与 `browser-use-worker`（Python + FastAPI + Browser Use，`natural` 模式）；引擎任务结束仅断开 CDP 会话，绝不关闭持久化 Chrome 主进程。
- **分层结果验证与人机接管闭环**：`ResultAnalyzer` 支持 `rule` / `llm` / `hybrid` 三种验证模式；支持检测登录失效、验证码/MFA 与敏感动作确认，自动暂停任务等待人工处理后再 `/resume`、`/approve` 或 `/reject`。
- **安全与三层网络隔离**：`chrome-*` 容器仅挂载 `ai-browser-browsers`，物理隔离 `ai-browser-control`（受限 `docker-socket-proxy`）与 `ai-browser-data`（数据库）；不向宿主机暴露 `9222`/`5900`/`6080`/`5432`/`2375`；模型 API Key 使用 AES-256-GCM 加密存储，Web 后台采用 `httpOnly` BFF 会话与单次有效 VNC Ticket。

---

## 架构简图

```text
                  External Callers / Operator Browser
                                   |
                +------------------+------------------+
                |                                     |
                v                                     v
       +------------------+                  +------------------+
       |   services/web   | --- BFF REST --> |   services/api   |
       |  Next.js (:3000) | <-- WS noVNC --- |  NestJS (:3001)  |
       +------------------+                  +--------+---------+
                                                      |
          +-------------------------------------------+--------------------+
          | [ai-browser-data]                         | [ai-browser-       | [ai-browser-browsers]
          v                                           |  control]          v
  +------------------+                                v             +---------------+
  | kvdb-sdk / PG    |                     +--------------------+   | Engine Workers|
  | sqlite or pg     |                     |  browser-manager   |   | - playwright  |
  +------------------+                     |  (:3002, X-Internal|   | - browser-use |
                                           |   Token)           |   +-------+-------+
                                           +---------+----------+           |
                                                     |                      |
                                                     v                      |
                                           +--------------------+           |
                                           | docker-socket-proxy|           |
                                           | (:2375, no EXEC)   |           |
                                           +---------+----------+           |
                                                     |                      |
                                                     v                      v
                           ================= ai-browser-browsers Network ===================
                           | chrome-<id> (Xvfb + Openbox + x11vnc + websockify + cdp-proxy)|
                           | - Internal CDP :9222, WS VNC :6080 (NOT exposed to host)      |
                           | - Bind Mount: ./data/browsers/chrome/{profiles,downloads}     |
                           =================================================================
```

---

## 目录结构

| 目录 | 说明 |
|---|---|
| `packages/contracts` | 跨 TypeScript 服务共享的 Zod Schema、状态枚举与错误码契约 |
| `services/api` | NestJS 控制面：REST/SSE/WS Proxy、基于 `kvdb-sdk` 的存储/队列/锁/Blob、加密模型管理与 `ResultAnalyzer` |
| `services/browser-manager` | Fastify + Dockerode：通过受限 `docker-socket-proxy` 管理 Chrome/多浏览器容器与 `./data/browsers/` 持久化目录 |
| `services/playwright-worker` | Node.js + Playwright 无状态结构化动作执行引擎（支持 10 类 Action DSL） |
| `services/browser-use-worker` | Python FastAPI + Browser Use 无状态自然语言执行引擎（多模型路由与人工干预检测） |
| `services/web` | Next.js App Router 管理后台（`httpOnly` BFF 会话代理、Chrome/Profile/Task/Model/Engine 管理、内嵌 noVNC） |
| `browser/chrome-base` | 持久化 Chrome 基础镜像（Chromium + Xvfb + Openbox + x11vnc + websockify + `cdp-proxy.py` 转发，下载落盘 `/data/downloads`） |
| `config/` | 静态引擎注册表种子配置 [`engines.yml`](config/engines.yml) |
| `scripts/` | 基础设施合规校验 [`check-infra.sh`](scripts/check-infra.sh) 与安全门禁 [`security-check.sh`](scripts/security-check.sh) |
| `tests/` | E2E 异步冒烟（`tests/e2e/smoke.spec.ts`）、全链路集成（`tests/e2e/integration-flows.spec.ts`）、真实 LLM 全链路（`tests/e2e/real-llm-flow.spec.ts`）与运行时安全穿透套件（`tests/security/audit.spec.ts`） |
| `docs/` | [API 参考手册](docs/api.md)、[部署与运维指南](docs/deployment.md)、[真实环境 E2E 测试指南](docs/real-e2e-testing.md)、[架构设计](docs/AI/ARCHITECTURE.md) 与 [V1 审计报告](docs/AI/AUDIT_REPORT.md) |

---

## 快速启动（Docker Compose 全栈）

> 前置要求：Docker Engine + Docker Compose v2，以及（仅当本地跑脚本/测试时）Node.js `>=22.13.0`、`pnpm >=9.0.0`。

### 1. 构建镜像并启动全栈（默认 SQLite 持久化）

```bash
cp .env.example .env
# 生产或共享环境请务必按 docs/deployment.md 修改 .env 中的所有密钥占位符！

docker compose build
docker compose up -d --wait
```

启动后访问：
- **Web 管理后台**：`http://localhost:3000`（使用 `.env` 中的 `API_TOKENS` 任意一枚 Token 登录）
- **控制面 API 健康检查**：`curl http://localhost:3001/api/v1/health`

如需切换生产级 **PostgreSQL 持久化**，在 `.env` 配置 `KVDB_DRIVER=postgresql`、`KVDB_URL=postgres://ai_browser:<password>@postgres:5432/ai_browser` 与强 `POSTGRES_PASSWORD` 后启动：

```bash
docker compose --profile postgres up -d --wait
```

更多生产加固与配置说明见 [`docs/deployment.md`](docs/deployment.md)，完整接口文档见 [`docs/api.md`](docs/api.md)。

---

## 本地开发、测试与安全检查命令

```bash
# 安装工作区依赖（Host 环境；Python worker 使用 services/browser-use-worker/.venv）
pnpm install

# 全量构建与 TypeScript 类型检查
pnpm build
pnpm typecheck

# 静态代码规范与 SAST / CVE 检查
pnpm lint
pnpm security:check

# 基础设施隔离与端口红线检查
bash scripts/check-infra.sh

# 运行全工作区 TS 单元测试（contracts / api / browser-manager / playwright-worker / web）
pnpm test

# 运行 Python Worker 单元测试、Ruff 与 Bandit 扫描
cd services/browser-use-worker
.venv/bin/ruff check app tests
.venv/bin/bandit -r app -c pyproject.toml
.venv/bin/python -m pytest tests/
cd ../..

# 运行针对运行中 Docker Compose 栈的 E2E 冒烟、全链路集成、真实 LLM 全链路与运行时安全穿透测试
pnpm test:e2e smoke.spec.ts
pnpm test:e2e integration-flows.spec.ts
pnpm test:e2e real-llm-flow.spec.ts
pnpm test:security
```

---

## 工程文档索引

- [`docs/api.md`](docs/api.md) — 完整 HTTP / SSE / WebSocket 接口规范、Action DSL 与状态机说明
- [`docs/deployment.md`](docs/deployment.md) — 环境变量、密钥生成、HTTPS/WSS 反向代理、PostgreSQL 与新增引擎扩展指南
- [`docs/real-e2e-testing.md`](docs/real-e2e-testing.md) — 基于真实 LLM（NVIDIA NIM 等）与 `.env.e2e.local` 的全流程端到端测试及同 Key 多模型分组指南
- [`docs/AI/AUDIT_REPORT.md`](docs/AI/AUDIT_REPORT.md) — V1 运行时安全与代码/依赖审计报告（Go/No-Go 结论）
- [`docs/AI/ARCHITECTURE.md`](docs/AI/ARCHITECTURE.md) & [`docs/AI/DECISIONS.md`](docs/AI/DECISIONS.md) — 架构设计与核心技术决策（`ADR-001` ~ `ADR-015`）
- [`docs/AI/TASK_INDEX.md`](docs/AI/TASK_INDEX.md) — 全部 45 个里程碑任务交付索引
