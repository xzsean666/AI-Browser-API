# TASK-026

## Objective
为 `services/api`、`services/browser-manager`、`services/playwright-worker` 与 `services/web` 编写多阶段生产级 `Dockerfile` 与根目录 `.dockerignore`，全部容器以非 root 运行且 `api` 支持 `KVDB_DRIVER=sqlite|postgresql` 开箱运行。

## Scope
- 创建根目录 `.dockerignore`（排除 `node_modules`、`.git`、`data/`、`*.sqlite*`、`*.log`、Python 缓存等）。
- 编写 `services/api/Dockerfile`（编译安装 `kvdb-sdk` 及 Workspace 依赖，配置 `/data/kvdb` 挂载目录供 SQLite 持久化，非 root 运行）。
- 编写 `services/browser-manager/Dockerfile`。
- 编写 `services/playwright-worker/Dockerfile`（复用 `chrome-base` CDP，不内置浏览器二进制）。
- 编写 `services/web/Dockerfile`（Next.js `standalone` 精简运行产物）。

## Allowed Files
- `.dockerignore`（新建）
- `services/api/Dockerfile`（新建）
- `services/browser-manager/Dockerfile`（新建）
- `services/playwright-worker/Dockerfile`（新建）
- `services/web/Dockerfile`（新建）
- `services/web/next.config.mjs`（新建，启用 `output: "standalone"` 与 monorepo tracing）

## Dependencies
- `TASK-019`
- `TASK-021`
- `TASK-024`
- `TASK-025`

## Inputs and Outputs
- **Inputs**：各服务的 `package.json`、构建产物规范与 `packages/contracts` 依赖关系。
- **Outputs**：4 个 Node/Web 核心服务的独立可构建容器镜像定义。

## Acceptance Criteria
1. 所有 4 个服务通过上下文根目录执行 `docker build` 均可成功构建镜像。
2. 镜像内部仅安装运行必要依赖，使用非 root 用户运行，且不包含测试或临时文件。
3. `services/api` 镜像直接支持以 `sqlite` 或 `postgresql` 驱动启动并自动初始化表与物理索引。

## Verification Commands
```bash
docker build -f services/api/Dockerfile -t ai-browser/api:dev .
docker build -f services/browser-manager/Dockerfile -t ai-browser/browser-manager:dev .
docker build -f services/playwright-worker/Dockerfile -t ai-browser/playwright-worker:dev .
docker build -f services/web/Dockerfile -t ai-browser/web:dev .
```

## Risks and Assumptions
- `services/api` 构建阶段拉取 `kvdb-sdk` Git 依赖时容器网络需可达 GitHub（或在构建文档说明代理构建参数）。

## Status
`DONE`
