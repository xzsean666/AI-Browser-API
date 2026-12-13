# AI Browser API — 部署与运维指南

本文档覆盖环境变量规范、密钥生成、Docker Compose 单机（SQLite）与生产级（PostgreSQL + HTTPS/WSS 反向代理）部署方法、安全加固检查，以及后续版本扩展新引擎（如 Skyvern）的接入方式。本机实际部署实例记录见 [`docs/deployment-details.md`](deployment-details.md)。

---

## 1. 环境变量清单（与 `.env.example` / `docker-compose.yml` 严格一致）

| 变量名 | 默认值（`.env.example`） | 所属服务 | 说明 |
|---|---|---|---|
| `NODE_ENV` | `development` | `api`, `browser-manager`, `playwright-worker`, `web` | `api` 设为 `production` 时将严格拒绝使用示例默认占位密钥启动（除非显式设置 `ALLOW_INSECURE_DEFAULTS=true`） |
| `API_PORT` | `3001` | `api` | 控制面 API 宿主机映射端口（容器内固定监听 `3001`） |
| `WEB_PORT` | `3000` | `web` | Web 管理后台宿主机映射端口 |
| `BROWSER_MANAGER_PORT` | `3002` | `browser-manager` | 内网服务端口（不对外暴露） |
| `PLAYWRIGHT_WORKER_PORT` | `3003` | `playwright-worker` | 内网 Playwright 引擎端口 |
| `BROWSER_USE_WORKER_PORT` | `8000` | `browser-use-worker` | 内网 Browser Use 引擎端口 |
| `KVDB_DRIVER` | `sqlite` | `api` | 持久化驱动：`sqlite` 或 `postgresql` |
| `KVDB_URL` | `./data/kvdb/ai-browser.sqlite` | `api` | SQLite 文件路径（挂载至 `./data/kvdb`）或 `postgres://...` 连接串 |
| `DATA_DIR` | `./data` | `browser-manager` | 宿主机/容器统一持久化根目录（Compose 内挂载 `./data:/app/data`） |
| `HOST_DATA_DIR` | `""`（空，自动探测） | `browser-manager` | 可选宿主机 `./data` 绝对路径覆盖；留空时由 `browser-manager` 通过容器挂载自检自动识别 |
| `POSTGRES_DB` | `ai_browser` | `postgres` | PostgreSQL 库名（启用 `--profile postgres` 时生效） |
| `POSTGRES_USER` | `ai_browser` | `postgres` | PostgreSQL 用户名 |
| `POSTGRES_PASSWORD` | `change-me-postgres-password` | `postgres` | PostgreSQL 密码（**上线前必须替换**） |
| `POSTGRES_HOST` | `postgres` | 参考配置 | Compose 内网服务名 |
| `POSTGRES_PORT` | `5432` | 参考配置 | PG 内部端口（**严禁映射至宿主机公网**） |
| `API_TOKENS` | `replace-with-strong-api-token` | `api` | 逗号分隔的一个或多个客户端 Bearer API Token（**上线前必须替换**） |
| `INTERNAL_SERVICE_TOKEN` | `replace-with-strong-internal-service-token` | `api`, `browser-manager`, `playwright-worker`, `browser-use-worker` | 控制面调用内部服务时携带的 `X-Internal-Token` 共享密钥（**>=8 字符，上线前必须替换**） |
| `WEB_SESSION_SECRET` | `replace-with-at-least-32-chars-session-secret` | `web` | Web BFF `httpOnly` 会话加密密钥（**>=32 字符，上线前必须替换**） |
| `APP_ENCRYPTION_KEY` | `0123456789abcdef...`（占位符） | `api` | 模型 API Key 落盘 `AES-256-GCM` 主密钥，必须表示 32 字节（64 位 Hex、`base64:<44位>` 或 32 位 UTF-8 字符串，**上线前必须替换**） |
| `BROWSER_MANAGER_URL` | `http://browser-manager:3002` | `api` | `browser-manager` 内部访问地址 |
| `PLAYWRIGHT_WORKER_URL` | `http://playwright-worker:3003` | `api` | Playwright Worker 地址 |
| `BROWSER_USE_WORKER_URL` | `http://browser-use-worker:8000` | `api` | Browser Use Worker 地址 |
| `API_INTERNAL_URL` | `http://api:3001` | `web` | Next.js BFF 转发请求至控制面的内网地址 |
| `NEXT_PUBLIC_API_WS_URL` | `""`（空，自动识别） | `web` | 留空时：HTTPS 反代自动走同源 `wss://<host>/ws/vnc/...`，HTTP 访问自动走 `<当前hostname>:<API_PORT>`；亦可显式设为 `same-origin` 或 `wss://api.example.com` |
| `DOCKER_HOST` | `tcp://docker-socket-proxy:2375` | `browser-manager` | 指向受限 Docker Socket Proxy |
| `CHROME_BASE_IMAGE` | `ai-browser/chrome-base:dev` | `browser-manager` | 创建受管 Chrome 容器使用的基础镜像名 |
| `CHROME_SHM_SIZE_BYTES` | `2147483648` | `browser-manager` | Chrome 容器 `/dev/shm` 大小（默认 2 GiB，防止页面崩溃） |
| `CHROME_MEMORY_BYTES` | `2147483648` | `browser-manager` | 单个 Chrome 容器内存硬上限（默认 2 GiB，禁 Swap 溢出） |
| `CHROME_CPU_CORES` | `2` | `browser-manager` | 单个 Chrome 容器 CPU 核数配额 |
| `CHROME_PIDS_LIMIT` | `512` | `browser-manager` | 单个 Chrome 容器最大进程数限制 |
| `MAX_RUNNING_CHROMES` | `20` | `browser-manager` | 同时运行中的受管 Chrome 容器最大数量上限 |
| `CHROME_BROWSERS_NETWORK` | `ai-browser-browsers` | `browser-manager` | 新建 Chrome 容器接入的隔离网络名称 |
| `BUILD_HTTP_PROXY` / `BUILD_HTTPS_PROXY` | `""`（空） | `docker compose build` | 可选镜像构建期代理（仅用于 `apt`/`pip`/`pnpm` 安装依赖，不影响运行时 Chrome 实例） |
| `CHROME_PROXY` | `""`（空，不启用代理） | `browser-manager` | 仅作未指定时的历史兜底代理；单 Chrome 代理路由已由 Web 控制台 `/proxies` 与 API `proxyId` 统一管理（新建 Chrome 默认直连） |
| `CHROME_PROXY_BYPASS` | `localhost,127.0.0.1,::1` | `browser-manager` | 兜底代理绕过列表（`CHROME_PROXY` 非空时生效） |
| `ENGINES_CONFIG_PATH` | `./config/engines.yml` | `api` | 静态引擎注册种子文件路径（Compose 容器默认挂载至 `/app/config/engines.yml`） |
| `TASK_WORKER_CONCURRENCY` | `4` | `api` | 异步任务消费者并发度（1–64） |
| `ARTIFACT_TTL_MS` | `604800000` | `api` | 截图/快照产物 TTL（毫秒，默认 7 天） |

> 补充可选运行调优变量：`API_RATE_LIMIT_PER_MIN`（默认 `240`）、`TRUST_PROXY`（仅在前置可信 Nginx/Caddy 时设为 `"true"` 才采信 `X-Forwarded-For`）、`WEBHOOK_SIGNING_SECRET`（配置后 Webhook 请求附带 `X-AI-Browser-Signature: sha256=...`）、`BROWSER_USE_MAX_CONCURRENCY`（默认 `2`）、`ALLOW_PRIVATE_WEBHOOKS`（设为 `"true"` 可放行私网 Webhook 回调，默认严格禁止与防 DNS Rebinding）。

---

## 2. 强密钥生成步骤（上线前必做）

使用 `openssl` 生成所有高强度密钥并写入 `.env`：

```bash
cp .env.example .env

# 1. API Bearer Token & 内部服务共享令牌
openssl rand -hex 32   # 填入 API_TOKENS
openssl rand -hex 32   # 填入 INTERNAL_SERVICE_TOKEN

# 2. Web BFF Session Secret (>= 32 字符) & PostgreSQL 密码
openssl rand -hex 32   # 填入 WEB_SESSION_SECRET
openssl rand -base64 24 # 填入 POSTGRES_PASSWORD

# 3. 32 字节（64 Hex 字符）AES-256-GCM 主密钥
openssl rand -hex 32   # 填入 APP_ENCRYPTION_KEY
```

---

## 3. Docker Compose 部署与运维

### 3.1 构建全部镜像（含 `chrome-base` 基础镜像）

```bash
docker compose build
# 若宿主机构建拉取依赖需走代理（例如 http://192.168.x.x:1080），可在 .env 设置 BUILD_HTTP_PROXY / BUILD_HTTPS_PROXY：
docker build --build-arg HTTP_PROXY="${BUILD_HTTP_PROXY:-}" --build-arg HTTPS_PROXY="${BUILD_HTTPS_PROXY:-}" -t ai-browser/chrome-base:dev ./browser/chrome-base
```

### 3.2 方式 A：轻量单机部署（SQLite 持久化）

```bash
docker compose up -d --wait
```
所有持久化数据统一落在当前项目 `./data/` 目录（不再使用 Docker Named Volumes）：
- `./data/kvdb/ai-browser.sqlite`：SQLite 控制面数据库（含任务、模型密文、队列、Blob 产物）
- `./data/browsers/chrome/profiles/<profileId>/`：Chrome Profile 持久化目录（Cookie、LocalStorage、登录态）
- `./data/browsers/chrome/downloads/<chromeId>/`：Chrome 下载目录（其他浏览器按 `./data/browsers/<browserType>/...` 隔离）

### 3.3 方式 B：生产部署（PostgreSQL 持久化）

在 `.env` 中设置：
```dotenv
KVDB_DRIVER=postgresql
KVDB_URL=postgres://ai_browser:<你的POSTGRES_PASSWORD>@postgres:5432/ai_browser
NEXT_PUBLIC_API_WS_URL=wss://api.example.com
```
启动含 `postgres` Profile 的完整栈：
```bash
docker compose --profile postgres up -d --wait
```
PostgreSQL 18 数据目录同样持久化于项目目录 `./data/postgres/`（挂载至容器 `/var/lib/postgresql`）。
> 切换生产环境前建议结合 [审计报告第 5 节](AI/AUDIT_REPORT.md) 在目标宿主机以 `--profile postgres` 运行一次 `pnpm test:e2e smoke.spec.ts` 完成实际 PG 联通验证。

---

## 4. HTTPS / WSS 反向代理参考配置（Nginx）

生产环境中建议仅对内或通过 TLS 反向代理暴露 `web`（`127.0.0.1:3000`）与 `api`（`127.0.0.1:3001`），并将 `X-Forwarded-Proto: https` 透传给 Next.js（以触发 `httpOnly; Secure` Cookie 标志）：

```nginx
server {
    listen 443 ssl http2;
    server_name browser-console.example.com;

    # TLS 证书配置省略...

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}

server {
    listen 443 ssl http2;
    server_name api.example.com;

    # 控制面 REST API 与 SSE 事件流
    location /api/v1/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header Connection "";
        proxy_http_version 1.1;
        proxy_buffering off; # 确保 /tasks/:id/events SSE 实时推送不被缓冲
    }

    # 鉴权 noVNC WebSocket 代理
    location /ws/vnc/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
    }
}
```

---

## 5. 安全加固核查清单

1. **三层网络隔离验证**：上线后执行 `bash scripts/check-infra.sh` 确保 `9222`/`5900`/`6080`/`5432`/`2375` 均未暴露到宿主机，`ai-browser-control` 与 `ai-browser-data` 为 `internal: true`，且 `docker-socket-proxy` 关闭 `EXEC`、`IMAGES`、`SWARM`、`BUILD`、`COMMIT`、`SECRETS`。
2. **密钥轮换**：若需变更 `APP_ENCRYPTION_KEY`，务必在变更前先通过 API 重新保存或迁移 `models` 表内密文记录（`APP_ENCRYPTION_KEY` 直接用于 `AES-256-GCM` 加解密模型密钥）。
3. **禁止公开暴露控制面测试口**：切勿在公网防火墙开放 `3002`、`3003`、`8000`；所有内部调用均受 `INTERNAL_SERVICE_TOKEN`（`X-Internal-Token`）保护。
4. **静态与运行时定期复检**：定期执行 `pnpm security:check`、`uv pip check` 及 `pnpm test:security`，关注 `Zod` 等核心依赖补丁更新。

---

## 6. 扩展接入指南：新增无状态引擎（以 Skyvern 为例，V1 后扩展）

> **注意**：Skyvern **未在 V1 中内建运行**，下述流程描述如何在保持现有 `services/api` 核心代码不变的前提下，通过统一 Engine Adapter HTTP 契约接入自定义无状态引擎。

### 第 1 步：实现无状态 Engine Adapter HTTP 契约
新建独立服务（例如 `services/skyvern-worker`），校验请求头 `X-Internal-Token` 匹配 `INTERNAL_SERVICE_TOKEN`，并实现以下 3 个接口（完整字段契约见 [`packages/contracts/src/schemas.ts`](../packages/contracts/src/schemas.ts)）：

1. **`GET /health`**：返回 `{ engineId: "skyvern", version, status: "ok", modes: ["natural"], activeTasks, maxConcurrency }`。
2. **`POST /v1/execute`**：接收 `EngineExecuteRequest`（含 `taskId`, `mode`, `cdpWsUrl`, `targetId`, `tabStrategy`, `instruction`, `extractionSchema`, `sensitiveActions`, `model`, `limits`），通过 `cdpWsUrl` 附着已运行 Chrome 完成执行（**禁止调用 `browser.close()` 关闭远端浏览器**），并将截图/快照通过 Base64 `artifacts[]` 回传 `EngineExecuteResponse`。遇到登录/验证码/敏感动作时返回 `executionStatus: "needs_human"` 与对应 `humanReason`。
3. **`POST /v1/tasks/:taskId/cancel`**：协作式中止指定 `taskId` 任务。

### 第 2 步：接入双层隔离网络
在 `docker-compose.yml` 注册服务，**仅接入控制交互网与浏览器网**（严禁挂载 `docker.sock` 或接入 `ai-browser-data`）：
```yaml
  skyvern-worker:
    build: ./services/skyvern-worker
    environment:
      INTERNAL_SERVICE_TOKEN: ${INTERNAL_SERVICE_TOKEN}
    networks:
      - ai-browser-control
      - ai-browser-browsers
    security_opt:
      - no-new-privileges:true
```

### 第 3 步：在 `config/engines.yml` 注册引擎端点
取消注释并启用 [`config/engines.yml`](../config/engines.yml) 中的示例条目：
```yaml
  - id: skyvern
    name: Skyvern AI Worker
    url: http://skyvern-worker:8010
    modes:
      - natural
    defaultForModes: []
    maxConcurrency: 2
    enabled: true
```
重启 `api` 后即可在调用 `POST /api/v1/tasks` 时传 `"engine": "skyvern"` 使用，或在 Web 后台与 `PUT /api/v1/engines/default` 将其设为 `natural` 模式默认引擎。
