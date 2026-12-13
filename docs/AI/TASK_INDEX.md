# TASK_INDEX.md — 全局任务索引

> 所有任务均遵守单任务范围（预计 30–90 分钟，不超过 5 个实现文件与 3 个测试文件）。  
> 状态流转：`TODO -> IN_PROGRESS -> REVIEW -> DONE`（阻塞时可转 `BLOCKED`）。

## 状态汇总

- **当前活跃任务**：无（`TASK-001` ~ `TASK-052` 已全部 `DONE`）
- **总任务数**：52 个（`TASK-001` ~ `TASK-052` 已 100% `DONE`）
- **下一步推荐任务**：无（已完成 M10 交付、Tab 清理/单 Chrome 空闲重启及多代理隔离管理全部任务）

---

## M1：工程骨架、共享契约与 `kvdb-sdk` 底座

| Task ID | 标题 | 模块 | 依赖 | 状态 | 文档 |
|---|---|---|---|---|---|
| `TASK-001` | 初始化 pnpm Monorepo 工作区与根工程配置 | root | 无 | `DONE` | [TASK-001.md](tasks/TASK-001.md) |
| `TASK-002` | 创建共享契约包 `packages/contracts`（全异步 DTO、Action DSL 与错误码） | `packages/contracts` | `TASK-001` | `DONE` | [TASK-002.md](tasks/TASK-002.md) |
| `TASK-003` | 搭建 3 层隔离基础设施 Compose（Docker Socket Proxy 与可选 PG）与引擎种子 | infra / config | `TASK-001` | `DONE` | [TASK-003.md](tasks/TASK-003.md) |
| `TASK-004` | 初始化 `services/api` NestJS 骨架与 `/api/v1/health` 接口 | `services/api` | `TASK-001`, `TASK-002` | `DONE` | [TASK-004.md](tasks/TASK-004.md) |
| `TASK-005` | 实现 API 异常过滤器、Zod 管道、Bearer 鉴权、`/auth/verify` 与 `kvdb` 限流 | `services/api` | `TASK-002`, `TASK-004`, `TASK-006` | `DONE` | [TASK-005.md](tasks/TASK-005.md) |
| `TASK-006` | 集成 `kvdb-sdk` 多驱动引擎与 Multi-Key 物理索引表（`KvdbModule`） | `services/api` | `TASK-002`, `TASK-004` | `DONE` | [TASK-006.md](tasks/TASK-006.md) |

## M2：Chrome 基础镜像与生命周期管理

| Task ID | 标题 | 模块 | 依赖 | 状态 | 文档 |
|---|---|---|---|---|---|
| `TASK-007` | 构建 `browser/chrome-base` 镜像（Chromium + Xvfb + noVNC + 内部 CDP） | `browser/chrome-base` | `TASK-003` | `DONE` | [TASK-007.md](tasks/TASK-007.md) |
| `TASK-008` | 初始化 `services/browser-manager` Docker Proxy 客户端、卷管理与内部鉴权 | `services/browser-manager` | `TASK-001`, `TASK-003`, `TASK-007` | `DONE` | [TASK-008.md](tasks/TASK-008.md) |
| `TASK-009` | 实现 `services/browser-manager` Chrome 容器与 CDP 标签页控制接口 | `services/browser-manager` | `TASK-008` | `DONE` | [TASK-009.md](tasks/TASK-009.md) |
| `TASK-010` | 实现 `services/api` Profile 管理模块与 `BrowserManagerClient` | `services/api` | `TASK-005`, `TASK-006`, `TASK-009` | `DONE` | [TASK-010.md](tasks/TASK-010.md) |
| `TASK-011` | 实现 `services/api` Chrome 实例、标签页与人工接管控制接口 | `services/api` | `TASK-010` | `DONE` | [TASK-011.md](tasks/TASK-011.md) |
| `TASK-012` | 实现基于 `kvdb` TTL 表的短时 VNC Ticket 服务与鉴权 WebSocket 代理 | `services/api` | `TASK-006`, `TASK-011` | `DONE` | [TASK-012.md](tasks/TASK-012.md) |

## M3：多模型管理与 Playwright 引擎

| Task ID | 标题 | 模块 | 依赖 | 状态 | 文档 |
|---|---|---|---|---|---|
| `TASK-013` | 实现 AES-256-GCM 密钥加密服务与模型配置 CRUD 接口 | `services/api` | `TASK-005`, `TASK-006` | `DONE` | [TASK-013.md](tasks/TASK-013.md) |
| `TASK-014` | 实现多 Provider LLM 适配器与模型连通性测试接口 | `services/api` | `TASK-013` | `DONE` | [TASK-014.md](tasks/TASK-014.md) |
| `TASK-015` | 实现无状态 `services/playwright-worker` 执行引擎（Action DSL + CDP） | `services/playwright-worker` | `TASK-002`, `TASK-007` | `DONE` | [TASK-015.md](tasks/TASK-015.md) |

## M4：全异步任务调度、锁控与结果验证中心

| Task ID | 标题 | 模块 | 依赖 | 状态 | 文档 |
|---|---|---|---|---|---|
| `TASK-016` | 实现 `EnginesModule` 注册表、`queue.schedule` 巡检与调度客户端 | `services/api` | `TASK-003`, `TASK-005`, `TASK-006` | `DONE` | [TASK-016.md](tasks/TASK-016.md) |
| `TASK-017` | 实现全异步 `TasksModule`（`202` 入队、幂等守护、轮询状态/统计、SSE 与取消） | `services/api` | `TASK-011`, `TASK-014`, `TASK-016` | `DONE` | [TASK-017.md](tasks/TASK-017.md) |
| `TASK-018` | 实现 `KvdbTaskWorker`、非阻塞 Chrome 锁、`putBlob` 产物存储与人工恢复接口 | `services/api` | `TASK-015`, `TASK-017` | `DONE` | [TASK-018.md](tasks/TASK-018.md) |
| `TASK-019` | 实现 `ResultAnalyzer` 分层验证器与统一错误码映射 | `services/api` | `TASK-014`, `TASK-018` | `DONE` | [TASK-019.md](tasks/TASK-019.md) |

## M5：Browser Use 自然语言引擎

| Task ID | 标题 | 模块 | 依赖 | 状态 | 文档 |
|---|---|---|---|---|---|
| `TASK-020` | 初始化无状态 `services/browser-use-worker` Python FastAPI 服务与契约 | `services/browser-use-worker` | `TASK-002`, `TASK-003` | `DONE` | [TASK-020.md](tasks/TASK-020.md) |
| `TASK-021` | 集成 Browser Use CDP 执行、多模型路由与人工介入信号检测 | `services/browser-use-worker` | `TASK-007`, `TASK-020` | `DONE` | [TASK-021.md](tasks/TASK-021.md) |

## M6：Web 可视化管理后台

| Task ID | 标题 | 模块 | 依赖 | 状态 | 文档 |
|---|---|---|---|---|---|
| `TASK-022` | 初始化 `services/web` Next.js 后台外壳与强类型 API 客户端 | `services/web` | `TASK-002`, `TASK-004` | `DONE` | [TASK-022.md](tasks/TASK-022.md) |
| `TASK-023` | 实现 Web BFF `httpOnly` Cookie 会话认证、`/login` 与 `/api/backend` 代理 | `services/web` | `TASK-005`, `TASK-022` | `DONE` | [TASK-023.md](tasks/TASK-023.md) |
| `TASK-024` | 实现 Web 后台 Chrome/Profile/Tab 管理页、内嵌 noVNC 与接管控制 | `services/web` | `TASK-011`, `TASK-012`, `TASK-023` | `DONE` | [TASK-024.md](tasks/TASK-024.md) |
| `TASK-025` | 实现 Web 后台全异步任务中心、产物/日志查看与模型/引擎配置页面 | `services/web` | `TASK-014`, `TASK-016`, `TASK-019`, `TASK-023` | `DONE` | [TASK-025.md](tasks/TASK-025.md) |

## M7：全栈集成、测试护城河、安全审计与文档

| Task ID | 标题 | 模块 | 依赖 | 状态 | 文档 |
|---|---|---|---|---|---|
| `TASK-026` | 编写 Node/Web 核心服务生产镜像 Dockerfile（支持 SQLite 与 PostgreSQL 驱动） | `services/*/Dockerfile` | `TASK-019`, `TASK-021`, `TASK-024`, `TASK-025` | `DONE` | [TASK-026.md](tasks/TASK-026.md) |
| `TASK-027` | 集成全栈 `docker-compose.yml`（3 层隔离网络与无状态 Worker）并执行异步 E2E 冒烟 | infra / e2e | `TASK-026` | `DONE` | [TASK-027.md](tasks/TASK-027.md) |
| `TASK-028` | 编写并执行全链路集成测试（Browser Use、VNC、Takeover、幂等、Web 登录） | tests / e2e | `TASK-027` | `DONE` | [TASK-028.md](tasks/TASK-028.md) |
| `TASK-029` | 配置并执行静态代码质量检查、SAST 安全扫描与依赖 CVE 审计 | security / lint | `TASK-028` | `DONE` | [TASK-029.md](tasks/TASK-029.md) |
| `TASK-030` | 执行运行时安全穿透检查与全面代码/架构审计并产出 `AUDIT_REPORT.md` | security / audit | `TASK-029` | `DONE` | [TASK-030.md](tasks/TASK-030.md) |
| `TASK-031` | 完善 API 手册、部署指南与项目 `README.md` | docs | `TASK-030` | `DONE` | [TASK-031.md](tasks/TASK-031.md) |

## M8：持久化数据规范化与多浏览器目录隔离

| Task ID | 标题 | 模块 | 依赖 | 状态 | 文档 |
|---|---|---|---|---|---|
| `TASK-032` | 统一 `./data` 项目目录持久化底座与多浏览器 Profile/Downloads 目录管理 | contracts / infra / `browser-manager` / `api` | `TASK-031` | `DONE` | [TASK-032.md](tasks/TASK-032.md) |
| `TASK-033` | 更新 Web UI、持久化文档规范（`ADR-011`）并完成全栈重建与 E2E/安全复测 | `web` / docs / e2e | `TASK-032` | `DONE` | [TASK-033.md](tasks/TASK-033.md) |

## M9：图形化浏览器 AI 操作与统一 AI API Key 管理

| Task ID | 标题 | 模块 | 依赖 | 状态 | 文档 |
|---|---|---|---|---|---|
| `TASK-034` | 统一 AI API Key 管理 API（官方/NVIDIA/自定义）、Profile 绑定 Key 与任务路由 | contracts / `api` / `browser-use-worker` | `TASK-033` | `DONE` | [TASK-034.md](tasks/TASK-034.md) |
| `TASK-035` | 图形化浏览器 AI 操作台、统一 AI Key 管理界面与全栈验证 | `web` / docs / e2e | `TASK-034` | `DONE` | [TASK-035.md](tasks/TASK-035.md) |

## M10：生产级高可用加固、Prompt 快捷模板与人机协同升级

| Task ID | 标题 | 模块 | 依赖 | 状态 | 文档 |
|---|---|---|---|---|---|
| `TASK-036` | 扩展共享契约（`resumeContext`、Prompt 模板 DTO 与渲染工具、Downloads DTO） | `packages/contracts` | `TASK-035` | `DONE` | [TASK-036.md](tasks/TASK-036.md) |
| `TASK-037` | 加固任务调度高可用（崩溃对账自愈、Takeover 竞态保护、退避重排、健康负载均衡、SSE 心跳） | `services/api` | `TASK-036` | `DONE` | [TASK-037.md](tasks/TASK-037.md) |
| `TASK-038` | 打通人机恢复上下文、Verifier 严格降级、Webhook 防重放与 `/metrics` 指标 | `services/api` | `TASK-037` | `DONE` | [TASK-038.md](tasks/TASK-038.md) |
| `TASK-039` | 升级双引擎支持 `resumeContext` 人工恢复上下文与审批防死循环 | `browser-use-worker` / `playwright-worker` | `TASK-036`, `TASK-038` | `DONE` | [TASK-039.md](tasks/TASK-039.md) |
| `TASK-040` | 实现 Chrome 容器资源硬配额、日志轮转与 Downloads 内部管理接口 | `services/browser-manager` | `TASK-036` | `DONE` | [TASK-040.md](tasks/TASK-040.md) |
| `TASK-041` | 加强 API 生产密钥防呆、可信代理限流与 Chrome Downloads 对外接口 | `services/api` | `TASK-040` | `DONE` | [TASK-041.md](tasks/TASK-041.md) |
| `TASK-042` | 实现 Prompt 快捷模板后端模块（内置预设 + `{{var}}` 渲染 + CRUD） | `services/api` | `TASK-036`, `TASK-041` | `DONE` | [TASK-042.md](tasks/TASK-042.md) |
| `TASK-043` | 升级 Web 远程桌面（同源 VNC、缩放/全屏/剪贴板）、Downloads 面板与轮询容错 | `infra` / `services/web` | `TASK-041`, `TASK-042` | `DONE` | [TASK-043.md](tasks/TASK-043.md) |
| `TASK-044` | 上线 Web Prompt 快捷模板（`PromptTemplateBar` + `/templates`）与任务高级参数复用 | `services/web` | `TASK-042`, `TASK-043` | `DONE` | [TASK-044.md](tasks/TASK-044.md) |
| `TASK-045` | 补充 E2E 集成测试、同步运维/API 文档并执行全栈安全与回归验证 | docs / e2e / security | `TASK-039`, `TASK-044` | `DONE` | [TASK-045.md](tasks/TASK-045.md) |
| `TASK-046` | 实现任务完成后自动关闭新建 Tab（方案 A）与 `closeTabOnComplete` 控制 | contracts / api / workers / web | `TASK-045` | `DONE` | [TASK-046.md](tasks/TASK-046.md) |
| `TASK-047` | 实现单 Chrome 实例空闲自动重启（`autoRestartOnIdle`）以释放内存 | contracts / api / web / docs | `TASK-045` | `DONE` | [TASK-047.md](tasks/TASK-047.md) |
| `TASK-048` | 拆分 Docker 构建代理与运行态代理，升级 `browser-manager` 单 Chrome 代理与容器无损重建 | contracts / `browser-manager` / infra | `TASK-047` | `DONE` | [TASK-048.md](tasks/TASK-048.md) |
| `TASK-049` | 实现 `services/api` `ProxiesModule`、`kvdb.proxies` 表与连通性探测 | `services/api` | `TASK-048` | `DONE` | [TASK-049.md](tasks/TASK-049.md) |
| `TASK-050` | 接入 `ProxiesModule` 与 `ChromesService` 单 Chrome 代理绑定/热切换 | `services/api` | `TASK-049` | `DONE` | [TASK-050.md](tasks/TASK-050.md) |
| `TASK-051` | 上线 Web `/proxies` 独立代理管理页面与导航入口 | `services/web` | `TASK-050` | `DONE` | [TASK-051.md](tasks/TASK-051.md) |
| `TASK-052` | 接入 Chrome 创建/列表/详情代理切换 UI 并同步文档与全栈验证 | `services/web` / docs | `TASK-051` | `DONE` | [TASK-052.md](tasks/TASK-052.md) |
