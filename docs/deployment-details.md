# 本机部署细节记录（`/ssd0/git/AI-Browser-API`）

本文档记录当前主机上 **AI Browser API** 全栈服务的实际部署配置、端口映射、运维命令与验证结果。通用部署与生产加固指南请参阅 [`docs/deployment.md`](deployment.md)。

---

## 1. 部署概览

- **部署目录**：`/ssd0/git/AI-Browser-API`
- **编排方式**：Docker Compose（[`docker-compose.yml`](../docker-compose.yml)，Compose 项目名 `ai-browser-api`）
- **环境配置文件**：`/ssd0/git/AI-Browser-API/.env`（文件权限 `600`，已在 `.gitignore` 中忽略，严禁提交至 Git）
- **运行模式**：`NODE_ENV=production`（启用强密钥启动校验，拒绝默认占位符）
- **数据持久化**：`KVDB_DRIVER=sqlite`，全部数据统一落盘于 `/ssd0/git/AI-Browser-API/data/`：
  - 控制面数据库：`./data/kvdb/ai-browser.sqlite`
  - 浏览器持久化 Profile：`./data/browsers/chrome/profiles/`
  - 浏览器下载目录：`./data/browsers/chrome/downloads/`

---

## 2. 端口映射与访问入口

部署前已通过 `ss -tlnp` 核实宿主机 `10300` 与 `10301` 端口未被占用。

### 2.1 对外暴露端口（宿主机）

| 服务 | 宿主机监听端口 | 容器内端口 | 环境变量 | 访问地址 / 用途 |
|---|---|---|---|---|
| `web` | `10300`（`0.0.0.0:10300`） | `3000` | `WEB_PORT=10300` | Web 管理后台：`http://localhost:10300`（局域网 `http://192.168.31.110:10300`） |
| `api` | `10301`（`0.0.0.0:10301`） | `3001` | `API_PORT=10301` | 控制面 REST API / SSE / noVNC WS 代理：`http://127.0.0.1:10301/api/v1/health` |

> **noVNC WebSocket 地址说明**：当前 `.env` 已将 `NEXT_PUBLIC_API_WS_URL` 留空，由 `web` 在运行时自动读取 `API_PORT=10301` 并跟随当前浏览器访问的主机名路由至 `ws://<当前访问主机名>:10301`（无论通过 `localhost`、`192.168.31.110` 或换到其他机器部署均无需硬编码 IP）。若前置 HTTPS/WSS 反向代理，可显式设为 `same-origin` 或 `wss://<domain>`。

> **浏览器出网代理说明**：当前 `.env` 已配置 `CHROME_PROXY=http://host.docker.internal:1080` 与 `CHROME_PROXY_BYPASS=localhost,127.0.0.1,::1`。`browser-manager` 仅在 `CHROME_PROXY` 非空时为新建浏览器容器注入 `host.docker.internal:host-gateway` 与 Chromium 托管代理策略（若宿主机无代理或迁移到直连网络机器，将 `.env` 中 `CHROME_PROXY=` 留空后重启 `browser-manager` 即可关闭代理）。

### 2.2 仅内网服务与端口（不对外暴露）

| 服务 / 资源 | 容器内端口 | 所属隔离网络 | 说明 |
|---|---|---|---|
| `browser-manager` | `3002` | `ai-browser-control`、`ai-browser-browsers` | 容器生命周期管理（校验 `X-Internal-Token`） |
| `playwright-worker` | `3003` | `ai-browser-control`、`ai-browser-browsers` | 结构化 `actions` 执行引擎（校验 `X-Internal-Token`） |
| `browser-use-worker` | `8000` | `ai-browser-control`、`ai-browser-browsers` | 自然语言 `natural` 执行引擎（校验 `X-Internal-Token`） |
| `docker-socket-proxy` | `2375` | `ai-browser-control`（`internal: true`） | 受限 Docker API 代理（禁 `EXEC`/`IMAGES`/`BUILD` 等高危权限） |
| 动态 `chrome-*` 容器 | `9222` / `5900` / `6080` | `ai-browser-browsers` | 仅限 Worker 与 API 内部代理访问，绝不映射宿主机 |

---

## 3. 安全凭证配置说明

`.env` 中所有密钥均已通过 `openssl rand -hex 32` 独立随机生成（未写入任何仓库追踪文件）：

- `API_TOKENS`：Web 后台 `/login` 登录凭证及外部 API Bearer Token
- `INTERNAL_SERVICE_TOKEN`：`api` 调用 `browser-manager` / `playwright-worker` / `browser-use-worker` 的 `X-Internal-Token`
- `WEB_SESSION_SECRET`：Next.js BFF `httpOnly` 会话 Cookie 加密密钥
- `APP_ENCRYPTION_KEY`：模型 API Key `AES-256-GCM` 落盘加密主密钥
- `WEBHOOK_SIGNING_SECRET`：任务 Webhook 回调签名密钥

查看当前有效的登录 / API Token：

```bash
grep '^API_TOKENS=' /ssd0/git/AI-Browser-API/.env
```

---

## 4. 部署变更记录

- 修正 [`docker-compose.yml`](../docker-compose.yml) 中 `api` 服务的内部监听环境变量为 `API_PORT: "3001"`（与 `ports: "${API_PORT:-3001}:3001"`、容器 `HEALTHCHECK` 及 `API_INTERNAL_URL=http://api:3001` 对齐），确保宿主机自定义端口 `10301` 可正常映射至容器内 `3001`；并为 `web` 传入 `API_PORT` 支持跨主机自动拼接 noVNC WebSocket 端口。
- 为 [`docker-compose.yml`](../docker-compose.yml) 内部服务与受管浏览器容器补充通用 `host.docker.internal:host-gateway` 映射；在 `browser-manager` 与 `chrome-base` 实现 `.env` `CHROME_PROXY` 按需代理开关、Openbox 去最小化标题栏以及 `POST /api/v1/chromes/:id/window` 窗口最大化/还原控制与 Web 端快捷按钮。
- 使用当前最新代码重新构建并启动全套服务（`docker build -t ai-browser/chrome-base:dev ./browser/chrome-base` 与 `docker compose build && docker compose up -d --wait`）。

---

## 5. 常用运维命令

所有命令均在 `/ssd0/git/AI-Browser-API` 目录下执行：

```bash
# 代码更新后一键重新构建、部署并执行健康检查（支持 --git-pull / --skip-chrome-base / --no-cache / --dry-run）
bash scripts/deploy.sh

# 查看容器运行与健康状态
docker compose ps

# 查看实时日志
docker compose logs -f api web browser-manager

# 修改 .env 后热更新生效
docker compose up -d --wait

# 重启单个服务（例如 web）
docker compose restart web

# 基础设施隔离与端口红线检查
bash scripts/check-infra.sh

# 停止全栈服务（保留 ./data 持久化数据）
docker compose down
```

### 5.1 开机自启说明

- **核心服务随机器开机自动启动**：本机 `docker.service` 与 `containerd.service` 已启用开机自启（`enabled`），[`docker-compose.yml`](../docker-compose.yml) 中 6 个核心常驻服务（`docker-socket-proxy`、`browser-manager`、`playwright-worker`、`browser-use-worker`、`api`、`web`，以及启用 `--profile postgres` 时的 `postgres`）均配置了 `restart: unless-stopped`。只要未手动执行 `docker compose down` 或 `docker compose stop`，机器重启后 Docker 会自动拉起全套核心服务（`data-init` 为一次性初始化容器，`restart: "no"`，退出码 `0` 属正常状态）。
- **动态 `chrome-*` 浏览器容器按需启动**：由 `browser-manager` 动态创建的受管浏览器容器默认策略为 `on-failure`（最多重试 3 次），宿主机正常关机重启后不会自动拉起，开机后由 `api` 对账同步为 `stopped` 状态；其 Profile 登录态保存在 `./data/browsers/chrome/profiles/` 不会丢失，可通过 Web 控制台、API `POST /api/v1/chromes/:id/start` 或带 `autoStartChrome: true` 的定时任务按需启动。

---

## 6. 部署验证结果

已完成以下实机验证（全部通过）：

1. `bash scripts/check-infra.sh`：通过网络隔离、禁止宿主机端口与 `docker-socket-proxy` 权限校验。
2. `docker compose ps`：`api`、`web`、`browser-manager`、`playwright-worker`、`browser-use-worker`、`docker-socket-proxy` 全部处于 `Healthy` / `Up` 状态，`data-init` 正常退出（`Exited (0)`）。
3. `ss -tlnp`：宿主机仅监听 `0.0.0.0:10300`、`[::]:10300`、`0.0.0.0:10301`、`[::]:10301`。
4. 接口实测：
   - `GET http://127.0.0.1:10301/api/v1/health` 返回 `200 OK`（`kvdb.ok: true`，`provider: "sqlite"`）
   - `GET http://127.0.0.1:10301/api/v1/auth/verify`（Bearer Token）返回 `{"valid":true}`
   - `GET http://127.0.0.1:10301/api/v1/engines` 返回 `playwright` 与 `browser-use` 均为 `healthy`
   - `GET http://127.0.0.1:10300/login` 返回 `200 OK`
   - `POST http://127.0.0.1:10300/api/auth` 登录校验返回 `{"authenticated":true}`
   - `POST http://127.0.0.1:10301/api/v1/chromes/chr_c05d1303a26a/window` 实测 `minimize` -> `maximize` 恢复最大化正常
   - 经 `CHROME_PROXY=http://host.docker.internal:1080` 下发 `goto https://www.google.com` 任务成功返回 `HTTP 200`（`title: "Google"`），Web UI 远程桌面 `Maximize`/`Restore`/`New Tab`/`Restart` 与 noVNC 渲染均实机验证正常
