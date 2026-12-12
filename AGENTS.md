# AGENTS.md — AI Browser API 项目开发规范

本文件是仓库的强制工程规则与开发事实来源入口。所有在本仓库工作的 AI 编程代理与协作者必须严格遵守本文件及 [`docs/AI_AGENT_PROMPT.md`](docs/AI_AGENT_PROMPT.md) 中的全部要求。

---

## 1. 事实来源（Source of Truth）

开始任何任务前，必须按顺序读取以下文档：

1. 本文件：[`AGENTS.md`](AGENTS.md)
2. 完整开发流程规范：[`docs/AI_AGENT_PROMPT.md`](docs/AI_AGENT_PROMPT.md)
3. 项目总目标：[`docs/AI/GOAL.md`](docs/AI/GOAL.md)
4. 任务索引：[`docs/AI/TASK_INDEX.md`](docs/AI/TASK_INDEX.md)
5. 上次交接状态：[`docs/AI/SESSION_STATE.md`](docs/AI/SESSION_STATE.md)
6. 系统架构设计：[`docs/AI/ARCHITECTURE.md`](docs/AI/ARCHITECTURE.md)
7. 关键技术选型与决策：[`docs/AI/DECISIONS.md`](docs/AI/DECISIONS.md)
8. 当前任务说明：`docs/AI/tasks/TASK-xxx.md`

---

## 2. 不可违背的核心红线

- **单任务聚焦**：一次只处理一个 Goal 和一个当前 Task；一个 session 默认最多完成一个 Task。
- **严格范围控制**：不实现当前 Task 之外的功能；不修改 `Allowed Files` 之外的无关文件；发现额外工作时，新建 Task 或记录在 `DECISIONS.md` / `SESSION_STATE.md`，不要顺手实现。
- **保护用户修改**：不删除、覆盖或回滚用户已有修改；不执行 `git reset`、`git checkout --`、递归删除等破坏性操作。
- **禁止擅自发布/提交**：除非用户明确要求，不主动 `git commit`、`git push`、发布或修改生产环境。
- **依赖最小化**：不擅自添加依赖，除非当前 Task 明确需要且现有功能无法满足。
- **基于事实报告**：所有结论必须基于实际读取或实际运行结果；没有运行过的测试、构建或命令不得声称通过。
- **阻塞即停**：若核心架构决策（标记为 `PROPOSED` 且影响当前 Task）尚未确认、缺少关键外部条件或依赖未满足，停止编码并报告阻塞原因，不得猜测或跳过依赖。
- **安全红线**：
  - 严禁将 Chrome CDP 端口（`9222`）或原始 VNC 端口（`5900`/`6080`）映射到宿主机公网/非受限网络。
  - 严禁在 API 服务（`services/api`）直接挂载 `/var/run/docker.sock`；容器编排仅限 `services/browser-manager` 通过受限 `docker-socket-proxy` 访问，且仅可操作带 `ai-browser.managed=true` 标签的资源。
  - 严禁将 `chrome-*` 浏览器容器接入控制面/数据面网络（`ai-browser-control` / `ai-browser-data`），防止恶意网页 JS 通过 SSRF 访问 `docker-socket-proxy` 或底层数据库；所有内部服务（`browser-manager` 与各 Engine Worker）必须强制校验 `X-Internal-Token`。
  - 严禁在数据库、日志或 API 响应中明文暴露 LLM API Key。
  - 严禁设计或实现绕过验证码（CAPTCHA）、MFA 或网站风控的机制；相关场景必须进入人工等待/接管流程。

---

## 3. 每次 Session 强制启动流程

1. 确认当前工作目录为项目根目录 `/ssd0/git/AI-Browser-API`。
2. 运行 `git status --short` 检查仓库状态。
3. 读取 `AGENTS.md`、`docs/AI/GOAL.md`、`docs/AI/TASK_INDEX.md`、`docs/AI/SESSION_STATE.md` 和 `docs/AI/DECISIONS.md`。
4. 若存在 `IN_PROGRESS` Task，优先恢复；否则选取第一个所有依赖均为 `DONE` 的 `TODO` Task。
5. 读取该 `TASK-xxx.md` 以及直接相关的源代码、测试和配置，核实仓库现状与 Task 假设一致。
6. 在修改任何代码之前，严格按 `docs/AI_AGENT_PROMPT.md` 第 7 节格式输出**修改前计划**。

---

## 4. 代码与验证标准

- **目录与模块隔离**：
  - `packages/contracts`：跨服务共享契约（Zod Schema、状态枚举与错误码）。
  - `services/api`：NestJS 控制面网关、基于 `kvdb-sdk` 的多驱动持久化与队列/锁/限流/幂等/Blob 存储、结果验证器、VNC 鉴权代理。
  - `services/browser-manager`：独立 Chrome & Profile 生命周期管理服务（通过 `docker-socket-proxy` 调度容器）。
  - `services/playwright-worker`：独立结构化执行引擎（通过 CDP 附着执行，严禁关闭持久化 Chrome）。
  - `services/browser-use-worker`：独立 Python FastAPI + Browser Use 自然语言引擎（通过 HTTP Engine Adapter 与 API 通信）。
  - `services/web`：Next.js Web 管理后台。
  - `browser/chrome-base`：带 Xvfb + noVNC + 内部 CDP 转发的 Chrome 基础镜像。
- **Task 拆分约束**：单个 Task 默认 30–90 分钟完成，不超过 5 个实现文件和 3 个测试文件。
- **验证要求**：先运行最窄相关单元测试，再运行类型检查/静态检查/构建/集成测试；文档修改必须检查链接、格式、必填字段与一致性。
- **Session 收尾**：必须更新 `docs/AI/SESSION_STATE.md`、`docs/AI/TASK_INDEX.md` 和对应 `TASK-xxx.md` 状态，并严格按 `docs/AI_AGENT_PROMPT.md` 第 12 节格式输出交接报告。
