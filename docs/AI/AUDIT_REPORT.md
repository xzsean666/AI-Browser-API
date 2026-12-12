# AI Browser API — V1 安全与架构审计报告 (`AUDIT_REPORT.md`)

**审计日期**：2026-12-12  
**审计范围**：`packages/contracts`、`services/api`、`services/browser-manager`、`services/playwright-worker`、`services/browser-use-worker`、`services/web`、`browser/chrome-base`、`docker-compose.yml`、`scripts/*`、`tests/{e2e,security}/*`  
**发布判定（Go / No-Go）**：**GO（V1 可部署交付）** — 无未关闭 P0/P1 安全与持久化阻塞项；遗留低/中风险项与离线环境检查限制已在第 5 节显式记录并给出缓解与上线前核查清单。

---

## 1. 安全红线逐项核查结果

| 安全红线 | 实现与验证依据 | 实测结论 |
|---|---|---|
| **禁止暴露 CDP / VNC / PG / Docker Proxy 端口** | `scripts/check-infra.sh` 与 `tests/security/audit.spec.ts` 解析 `docker compose --profile '*' config --format json` | **PASS**：`9222`、`5900`、`6080`、`5432`、`2375` 均未发布到宿主机，仅暴露 `web:3000` 与 `api:3001` |
| **API 容器严禁直挂 `docker.sock`** | `docker-compose.yml` 仅 `docker-socket-proxy` 挂载 `/var/run/docker.sock:ro`；`browser-manager` 通过受限代理 `http://docker-socket-proxy:2375` 操作带 `ai-browser.managed=true` 资源；代理禁用 `EXEC`/`IMAGES`/`SWARM`/`BUILD`/`COMMIT`/`SECRETS` | **PASS**：经 `scripts/check-infra.sh` 静态校验通过 |
| **三层网络隔离防 Chrome SSRF** | `chrome-*` 仅接入 `ai-browser-browsers`；`ai-browser-data` 与 `ai-browser-control` 均配置 `internal: true`；内部 Worker 与 `browser-manager` 强制校验 `X-Internal-Token` | **PASS**：`tests/security/audit.spec.ts` 从运行中 `chrome-*` 容器内实测探测 `docker-socket-proxy:2375`、`postgres:5432` 不可达，未授权调用内部服务返回 `401/403` |
| **API 鉴权与路径/参数边界** | 全局 `ApiAuthGuard` 使用 `timingSafeEqual` 对比 `SHA-256` 摘要并接入 `kvdb.db.rateLimiter()`；Web BFF 使用 `AES-256-GCM` `httpOnly` Cookie + `validateProxyPathSegments()` | **PASS**：无 Token 访问 `/api/v1/{auth/verify,profiles,chromes,tasks,models,engines}` 与 `/api/backend/chromes` 均返回 `401`；`../escape` 在 Profiles / Artifacts / Web BFF 均返回 `400` |
| **模型 API Key 加密存储与零明文泄露** | `CryptoService` 使用 `AES-256-GCM` 加密落盘并生成 `apiKeyMasked`；`ModelsService` 仅返回脱敏 DTO | **PASS**：注入探针密钥 `sk-audit-sentinel-secret-9988776655`，实测 `/data/kvdb/ai-browser.sqlite` 落盘文件、`POST/GET /api/v1/models` 响应及 `docker compose logs api` 均无明文出现 |
| **禁止绕过 CAPTCHA / MFA，严禁关闭持久化 Chrome** | `playwright-worker` 仅使用 `await browser.close()` 断开 `connectOverCDP` 的 `chromeTransport`；`RuleDetector` 与 `browser-use-worker` 识别登录/验证码/MFA/敏感动作返回 `needs_human` | **PASS**：`tests/security/audit.spec.ts` 与 `tests/e2e/integration-flows.spec.ts` 验证 `actions` 与 `natural` 任务前后目标 Chromium 主 PID 不变 |

---

## 2. 审计发现与修复闭环记录

### Finding-01 [P1 - 已修复并复测通过] NestJS 非全局 `API_CONFIG` 作用域导致 `KvdbService` 静默退回 `:memory:`
- **问题描述**：审计检查运行中 `api` 容器 `/data/kvdb` 目录时，发现 `KVDB_DRIVER=sqlite` 与 `KVDB_URL=/data/kvdb/ai-browser.sqlite` 虽已注入环境变量，但 `/data/kvdb/ai-browser.sqlite` 文件未生成。排查 [`services/api/src/app.module.ts`](../../services/api/src/app.module.ts) 发现 `API_CONFIG` 定义在非 `@Global()` 的 `AppModule` 上，导致子模块 [`KvdbService`](../../services/api/src/kvdb/kvdb.service.ts) 通过 `@Optional() @Inject(Symbol.for("API_CONFIG"))` 注入时实际得到 `undefined`，进而在 `sqlite` 与 `postgresql` 模式下均静默回退为 `:memory:`，重启容器后状态将全部丢失。
- **修复措施**：
  1. 在 [`services/api/src/app.module.ts`](../../services/api/src/app.module.ts) 抽出 `@Global() ApiConfigModule` 提供并导出 `API_CONFIG`，由 `AppModule` 优先导入，使 `KvdbService`、`KvdbTaskWorker`、`ArtifactStorageService`、`ModelsModule`、`EnginesModule` 均正确获取经 Zod 校验的 `ApiConfig`。
  2. 在 [`services/api/src/kvdb/kvdb.service.ts`](../../services/api/src/kvdb/kvdb.service.ts) 增加非测试态（`NODE_ENV !== "test"`）环境变量 `KVDB_DRIVER` / `KVDB_URL` 兜底（优先使用 `explicitOptions` 与 `apiConfig`）。
  3. 在 [`services/api/test/kvdb.service.spec.ts`](../../services/api/test/kvdb.service.spec.ts) 新增集成单测验证 `AppModule` 向 `KvdbService` 全局传递 `KVDB_URL` 并真实落盘。
- **验证结果**：重建并重启 `ai-browser/api:dev` 后，`docker compose exec -T api ls -la /data/kvdb` 确认 `ai-browser.sqlite`、`ai-browser.sqlite-wal`、`ai-browser.sqlite-shm` 正常生成，`tests/security/audit.spec.ts` 校验文件非空且无明文密钥。

### Finding-02 [P2 - 已修复并复测通过] `ArtifactStorageService.getArtifact(id)` 缺少显式格式校验
- **问题描述**：[`ArtifactStorageService.getArtifact`](../../services/api/src/tasks/artifact-storage.service.ts) 虽然只做 KV 查询不涉及文件系统路径拼接，但未在查询前校验 `id` 格式，路径穿越类输入（如 `GET /api/v1/artifacts/..%2Fescape`）返回 `404` 而非明确拒绝的 `400 VALIDATION_ERROR`。
- **修复措施**：引入 `@ai-browser/contracts` 的 `SafeIdentifierSchema` 对 `id` 做前置校验；不合法 ID 立即抛出 `400 VALIDATION_ERROR`。并在 [`artifact-storage.service.spec.ts`](../../services/api/test/artifact-storage.service.spec.ts) 与 [`tests/security/audit.spec.ts`](../../tests/security/audit.spec.ts) 增加断言。

### 前序集成排障闭环摘要（`TASK-007` / `TASK-015` / `TASK-021` / `TASK-022`）
- `chrome-base`：`supervisord` 以 root 启动 PID 1 并在每个 `[program:*]` 设置 `user=chrome`，修复 `/dev/stdout` `EACCES` 权限错误。
- `playwright-worker`：核实 Playwright `1.58` `connectOverCDP` 语义，`browser.close()` 仅关闭 `chromeTransport` 且不杀远端 Chrome；移除错误的 `_connection.close()`，并在 `resolveTargetPage` 调用 `page.bringToFront()` 解决后台 Tab 截图挂起问题。
- `browser-use-worker`：`/v1/execute` 启用 `response_model_exclude_none=True`，避免 Pydantic `null` 字段与 Zod `.optional()` 冲突。

---

## 3. 静态质量、SAST 与依赖漏洞审计（CVE）

### 3.1 静态分析与 SAST 实测结果（`bash scripts/security-check.sh`）
| 检查项 | 命令 / 工具 | 结果 |
|---|---|---|
| TypeScript ESLint | `pnpm lint` (`eslint .`) | **PASS**（0 errors, 0 warnings） |
| Workspace 类型检查 | `pnpm -r --if-present typecheck` | **PASS**（`contracts` / `api` / `web` / `browser-manager` / `playwright-worker` 全部通过） |
| Python 代码检查 | `services/browser-use-worker/.venv/bin/ruff check ...` | **PASS**（`All checks passed!`） |
| Python 安全扫描 | `services/browser-use-worker/.venv/bin/bandit -r services/browser-use-worker/app` | **PASS**（884 LOC，0 issues，0 `#nosec`） |
| 仓库敏感信息扫描 | `scripts/security-check.sh` 正则扫描 `packages services browser config scripts` | **PASS**（`No hardcoded secrets found.`） |
| Python 依赖一致性 | `uv pip check --python services/browser-use-worker/.venv/bin/python` | **PASS**（77 packages compatible） |

### 3.2 `pnpm audit` 依赖 CVE 评估与豁免说明
运行 `pnpm audit --audit-level=high` 共检出 `11` 项告警（`6 moderate | 3 high | 2 critical`）；仅检查生产运行时依赖 `pnpm audit --prod --audit-level=high` 检出 `6` 项告警（`3 moderate | 3 high`，**0 critical**）：

| 严重级别 | 包名与版本范围 | Advisory | 依赖路径 | 影响评估与缓解 / 豁免结论 |
|---|---|---|---|---|
| **Critical (2)** | `tinypool <=2.1.0` / `<2.1.2` | `GHSA-5gmw-xhrv-c9v3`, `GHSA-85c8-ppgw-ccpr` | `vitest > tinypool`（仅 `devDependencies`） | **可豁免**：仅用于本地/CI 测试执行，不打包进入任何生产 Docker 镜像（生产镜像仅安装运行时依赖） |
| **High (2)** | `postcss <=8.5.11` / `<=8.5.17` | `GHSA-6g55-p6wh-862q`, `GHSA-r28c-9q8g-f849` | `services/web > next > postcss` | **可豁免（受限构建期）**：Next.js 编译静态样式时使用，不处理任何外部不可信运行时 CSS 输入 |
| **High (1)** | `zod <4.6.6`（当前 `3.25.76`） | `GHSA-mrhx-c7xc-m3w5` | `contracts`, `api`, `browser-manager`, `playwright-worker` | **缓解中**：该漏洞涉及超大型受限集合内存耗尽；所有对外 API 字段（`idempotencyKey`、`maxSteps`、`description` 等）已设置严格 `max` 上限，且 NestJS/Express 默认请求体体积受限；升级 Zod v4 属于大版本破坏性变更，列入后续版本升级计划 |
| **Moderate (6)** | `postcss` (`<8.5.10`, `<=8.5.22`), `uuid` (`<11.1.1`), `vitest` / `@vitest/mocker` | `GHSA-qx2v-qp2m-jg93`, `GHSA-fxqj-rqcc-2cmp`, `GHSA-w5hq-g745-h8pq`, `GHSA-82fw-gwwq-j7x9`, `GHSA-qxg6-89mg-rqv8` | `next`, `dockerode`, `vitest` | `vitest` 仅开发测试；`dockerode > uuid` 不接收不可信外部 Buffer 输入；`postcss` 仅构建期使用 |

---

## 4. 自动化测试验证矩阵（修复后实测）

| 套件 | 执行命令 | 实测结果 |
|---|---|---|
| `@ai-browser/api` 单元测试 | `pnpm --filter @ai-browser/api test` | **PASS**（19 files, 31 tests passed，含 `AppModule` -> `KvdbService` 全局配置与路径校验新增单测） |
| 全栈基础设施合规检查 | `bash scripts/check-infra.sh` | **PASS**（网络隔离、端口暴露、Proxy 权限全部符合基线） |
| E2E 异步冒烟（Playwright + Profile 重建持久化） | `pnpm test:e2e smoke.spec.ts` | **PASS**（1 passed in 9.68s） |
| E2E 全链路集成（Browser Use + Mock LLM + Takeover + 审批 + noVNC + BFF） | `pnpm test:e2e integration-flows.spec.ts` | **PASS**（4 passed in 15.69s） |
| 运行时安全穿透套件 | `pnpm test:security` | **PASS**（4 passed in 5.22s，包含端口、鉴权/穿越、SQLite 加密落盘、SSRF 与 PID 存活检查） |

---

## 5. 已知限制、验证缺口与上线前加固清单

1. **Python `pip-audit` 离线缺口**：当前离线 `.venv` 未安装 `pip-audit` CLI，已完成 `uv pip check`（77 个包依赖一致性通过）与 `bandit`/`ruff` 静态扫描；建议在可访问 PyPI/OSV 的 CI 环境中定期补充 `pip-audit`。
2. **PostgreSQL Profile 实机运行声明**：本次全栈 E2E 与安全测试主要基于默认 `sqlite`（`/data/kvdb/ai-browser.sqlite`）运行（因宿主机 5432 端口被其他无关服务占用，`docker compose --profile '*' config --quiet` 已验证 Compose PG 配置语法与 `ai-browser-data` 内网隔离）。修复 Finding-01 后 `ApiConfigModule` 已保证 `KVDB_DRIVER=postgresql` 可被正确注入；建议切换生产环境启用 PostgreSQL 后，在目标环境先行验证一次 `smoke.spec.ts`。
3. **Webhook SSRF 防护增强建议（Low）**：`KvdbTaskWorker.isAllowedWebhookUrl()` 已拦截非 HTTP(S) 协议及本地/私网 IP 字面量和 `.internal` 域名（受 Bearer 鉴权保护）；若向非受信任调用方开放 `webhookUrl`，建议进一步在发起请求前增加 DNS 解析后二次网段校验防 DNS Rebinding。
4. **生产部署强制替密钥清单**：上线前务必替换 `.env` 中 `API_TOKENS`、`INTERNAL_SERVICE_TOKEN`、`WEB_SESSION_SECRET`（>=32 字符）、`APP_ENCRYPTION_KEY`（32 字节 Hex/Base64）与 `POSTGRES_PASSWORD`，并在前置反向代理（Nginx/Caddy/Traefik）启用 HTTPS/WSS。
