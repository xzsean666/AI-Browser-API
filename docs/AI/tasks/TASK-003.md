# TASK-003

## Objective
建立基础架构层 `docker-compose.yml`（包含 `docker-socket-proxy`、可选 `postgres` 生产数据库服务与 3 层隔离网络）及静态引擎注册种子配置 `config/engines.yml`。

## Scope
- 创建根目录 `docker-compose.yml`，定义：`docker-socket-proxy`（仅授权 `CONTAINERS=1, VOLUMES=1, NETWORKS=1, INFO=1`，禁止 `EXEC/IMAGES/SWARM`）以及可选 `postgres`（健康检查 + 持久化卷，可通过 Compose profile 或默认开启）。
- 定义隔离网络：`ai-browser-edge`（外部 Web/API 交互）、`ai-browser-data`（数据库 <-> `api`，`internal: true`）、`ai-browser-control`（`docker-socket-proxy` <-> `browser-manager`，`internal: true`）、`ai-browser-browsers`（`chrome-*` <-> `browser-manager`/Workers/`api`）。
- 创建 `config/engines.yml`，声明 `playwright` 与 `browser-use` 的内部服务端点、支持模式和默认策略（预留 `skyvern` 注释示例）。
- 创建基础设施连通性检查脚本 `scripts/check-infra.sh`。

## Allowed Files
- `docker-compose.yml`（新建）
- `config/engines.yml`（新建）
- `scripts/check-infra.sh`（新建）

## Dependencies
- `TASK-001`

## Inputs and Outputs
- **Inputs**：`docs/AI/ARCHITECTURE.md` 第 2、3 节与 `ADR-002`、`ADR-003`、`ADR-010`。
- **Outputs**：三层网络隔离的 Compose 配置与引擎静态配置文件。

## Acceptance Criteria
1. `docker compose config` 无语法或引用错误。
2. `docker-socket-proxy` 未开启 `EXEC`、`IMAGES`、`SWARM`、`BUILD`、`COMMIT`、`SECRETS` 高危接口（注：在 `tecnativa/docker-socket-proxy` 中 `POST=1` 配合 `ALLOW_START/STOP/RESTARTS=1` 为容器/卷生命周期写操作所需，高危 `EXEC`/`IMAGES` 保持禁用），且仅加入 `ai-browser-control` 内部网络，不向宿主机暴露端口。
3. `postgres` 配置健康检查及命名持久化卷，仅加入 `ai-browser-data` 网络。
4. `config/engines.yml` 结构清晰并包含 `playwright`（`actions`）与 `browser-use`（`natural`）。

## Verification Commands
```bash
docker compose config --quiet && echo "compose valid"
bash -n scripts/check-infra.sh
```

## Risks and Assumptions
- 开发环境使用 `KVDB_DRIVER=sqlite` 时可完全不启动 `postgres` 容器，实现本地零依赖秒起。

## Status
`DONE`
