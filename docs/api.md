# AI Browser API — V1 接口文档

本文档严格依据 [`packages/contracts`](../packages/contracts/src/schemas.ts) 与 [`services/api`](../services/api/src/tasks/tasks.controller.ts) 实际代码实现编写，所有业务 REST 接口均挂载在 `/api/v1` 前缀下。

---

## 1. 认证、限流与通用错误格式

### 1.1 鉴权方式
- 除 `GET /api/v1/health` 外，所有 `/api/v1/*` 接口必须携带请求头：
  ```http
  Authorization: Bearer <API_TOKEN>
  ```
- Web 管理后台（`services/web`）不暴露长效 Bearer Token 给浏览器前端：用户在 `/login` 提交 Token 经 `/api/auth` 校验后写入 `AES-256-GCM` 加密的 `httpOnly` Cookie（`ai_browser_session`），由 BFF `/api/backend/*` 代理转发并自动附加 `Authorization: Bearer ...`；`DELETE /api/auth` 退出登录。
- 全局限流基于 `kvdb.db.rateLimiter()` 按客户端 IP（`X-Forwarded-For` 或连接 IP）控制，默认每分钟 `240` 次（`API_RATE_LIMIT_PER_MIN`），超限返回 `429 Too Many Requests`。

### 1.2 标识符规则（`SafeIdentifierSchema`）
自定义的 `profileId`、`chromeId`、`modelId` 以及下载时的 `artifactId` 均需满足正则 `/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,62}$/`（长度 2–63，字母或数字开头，仅允许字母、数字、`_`、`-`），非法或路径穿越载荷统一返回 `400 VALIDATION_ERROR`。

### 1.3 统一错误响应（`ApiErrorResponse`）
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": {
      "issues": [{ "path": "instruction", "message": "instruction must be a non-empty string when mode is 'natural'" }]
    },
    "retryable": false
  },
  "statusCode": 400,
  "timestamp": "2026-12-12T01:00:00.000Z",
  "path": "/api/v1/tasks"
}
```

### 1.4 Canonical Error Codes（20 个规范错误码）
| 分类 | 错误码 | 常见 HTTP 状态 / 触发说明 |
|---|---|---|
| 认证与权限 | `LOGIN_EXPIRED` | 目标站点登录已过期（触发人工恢复） |
| | `LOGIN_REQUIRED` | 缺失 Bearer Token（`401`）或目标站点需要登录（触发 `waiting_login`） |
| | `PERMISSION_DENIED` | Bearer Token 无效（`401`）、限流超限（`429`）或业务权限拒绝（`403`） |
| 风控与人工 | `CAPTCHA_REQUIRED` | 检测到验证码（任务挂起 `waiting_verification`） |
| | `MFA_REQUIRED` | 检测到双因素/短信验证（任务挂起 `waiting_verification`） |
| | `SENSITIVE_ACTION_BLOCKED` | 命中敏感动作或确认规则（任务挂起 `waiting_human` 等待 `/approve`） |
| | `HUMAN_REJECTED` | 操作员调用 `/api/v1/tasks/:id/reject` 拒绝执行 |
| 网络与页面 | `NETWORK_ERROR` | 浏览器或站点网络请求异常 |
| | `PAGE_LOAD_FAILED` | 页面加载失败或非预期 HTTP 异常状态 |
| | `ELEMENT_NOT_FOUND` | 目标元素定位失败或 API 资源不存在（`404`，含 `TAB_NOT_FOUND`） |
| | `ACTION_FAILED` | 动作指令执行失败 |
| | `SITE_ERROR` | 目标站点返回 5xx 或业务异常页 |
| 调度与平台 | `TASK_TIMEOUT` | 执行超过 `limits.timeoutMs` |
| | `TASK_CANCELLED` | 任务被调用方 `/cancel` 中止 |
| | `TASK_GOAL_NOT_MET` | `ResultAnalyzer` 验证判断目标未达成 |
| | `CHROME_UNAVAILABLE` | 目标 Chrome 不存在（`404`）、未运行或 CDP 不可达（`409`） |
| | `ENGINE_ERROR` | 引擎 Worker 不可用、协议校验失败或返回异常（`502` / `400`） |
| | `MODEL_ERROR` | 未找到模型、未配置默认模型（`400`）或 LLM 调用异常 |
| | `VALIDATION_ERROR` | 参数校验失败（`400`）、资源冲突/状态机不允许（`409`）、产物超限（`413`） |
| | `UNKNOWN_ERROR` | 未预期内部异常或数据库不可用（`500` / `503`） |

---

## 2. 系统健康与认证接口

- **`GET /api/v1/health`**（`@Public()`，无需 Token）：返回控制面状态、版本号及 `kvdb-sdk` 运行指标（`provider`、`latencyMs`、`reads`、`writes`、`deletes`）。
- **`GET /api/v1/auth/verify`**（需 Token）：返回 `200 { "valid": true, "timestamp": "..." }`，用于校验 API Token 有效性。
- **`GET /api/v1/metrics`**（需 Token）：返回 Prometheus `text/plain` 格式运行指标（`ai_browser_kvdb_*`、`ai_browser_task_queue_jobs`、`ai_browser_chromes`）。

---

## 3. Profile 与 Chrome 实例管理

### 3.1 Profiles（`/api/v1/profiles`）
| 方法与路径 | 说明 | 状态码 |
|---|---|---|
| `POST /api/v1/profiles` | 创建持久化 Profile 及宿主机 `./data/browsers/<browserType>/profiles/<id>` 目录（Body: `{ id?, name, browserType?, defaultModelId?, notes? }`，默认 `browserType="chrome"`，可选绑定专属 AI API Key） | `201 Created` |
| `GET /api/v1/profiles` | 按创建时间升序列出全部 Profile（含 `defaultModelId`） | `200 OK` |
| `GET /api/v1/profiles/:id` | 获取单个 Profile 详情 | `200 OK` |
| `PUT /api/v1/profiles/:id` | 更新 Profile 名称、备注或绑定/解绑专属 AI API Key（Body: `{ name?, defaultModelId?, notes? }`，传 `null` 解绑） | `200 OK` |
| `DELETE /api/v1/profiles/:id` | 删除未绑定实例的 Profile 并清理对应目录（若已绑定返回 `409`） | `200 OK` |

### 3.2 Chromes、控制权与标签页（`/api/v1/chromes`）
| 方法与路径 | 说明 | 状态码 |
|---|---|---|
| `POST /api/v1/chromes` | 创建并（默认 `autoStart: true`）启动持久化浏览器实例（Body: `{ id?, name, browserType?, profileMode?: "new" \| "existing", profileId?, profileName?, autoStart?, autoRestartOnIdle?, proxyId? }`；`proxyId` 默认 `null` 直连） | `201 Created` |
| `GET /api/v1/chromes` | 列出全部 Chrome 实例及 `status` / `controlMode` / `autoRestartOnIdle` / `proxyId` / `proxyLabel` | `200 OK` |
| `GET /api/v1/chromes/:id` | 查询单个 Chrome 实例状态 | `200 OK` |
| `PUT /api/v1/chromes/:id` | 更新单个 Chrome 实例配置（Body: `{ name?, autoRestartOnIdle?, proxyId? }`；修改 `proxyId` 会在非 `ai_busy` 下先 CDP 刷盘并无损重建该容器；开启 `autoRestartOnIdle` 后，仅当该 Chrome 任务进入终态且自身无其他排队/运行/人工等待任务时自动重启释放内存） | `200 OK` |
| `POST /api/v1/chromes/:id/start` | 启动已停止的 Chrome 容器（自动清理残留 `Singleton*` 锁） | `201 Created` |
| `POST /api/v1/chromes/:id/stop` | 停止运行中的 Chrome 容器 | `201 Created` |
| `POST /api/v1/chromes/:id/restart` | 重启 Chrome 容器并保持绑定 Profile 目录 | `201 Created` |
| `DELETE /api/v1/chromes/:id` | 删除 Chrome 容器；默认**保留 Profile 目录**，传 `?deleteProfile=true` 一并清理关联 Profile 与目录 | `200 OK` |
| `POST /api/v1/chromes/:id/takeover` | 人工接管（将 `controlMode` 置为 `human_takeover`，阻塞同 Chrome 后续任务出队并记录审计日志） | `201 Created` |
| `POST /api/v1/chromes/:id/release` | 释放人工接管（将 `controlMode` 恢复为 `idle`，并记录审计日志） | `201 Created` |
| `GET /api/v1/chromes/:id/tabs` | 列出运行中 Chrome 当前打开的页面标签（`TabDto[]`） | `200 OK` |
| `POST /api/v1/chromes/:id/tabs` | 打开新标签页（Body: `{ url? }`） | `201 Created` |
| `DELETE /api/v1/chromes/:id/tabs/:tabId` | 关闭指定 `tabId` 标签页 | `200 OK` |
| `POST /api/v1/chromes/:id/window` | 控制运行中浏览器窗口状态（Body: `{ action: "maximize" \| "restore" \| "minimize" }`，可从最小化恢复并最大化） | `201 Created` |
| `GET /api/v1/chromes/:id/downloads` | 列出该 Chrome 下载目录（`./data/browsers/<type>/downloads/<id>`）中的文件元数据 | `200 OK` |
| `GET /api/v1/chromes/:id/downloads/:filename` | 安全流式下载指定文件（带 `Content-Disposition: attachment` 与路径穿越/符号链接拦截） | `200 OK` |
| `DELETE /api/v1/chromes/:id/downloads/:filename` | 删除指定下载文件 | `200 OK` |

`Chrome` 状态枚举：
- `status`：`created` \| `starting` \| `running` \| `stopping` \| `stopped` \| `error`
- `controlMode`：`idle` \| `ai_busy` \| `paused_waiting_human` \| `human_takeover`

### 3.3 鉴权 noVNC 远程桌面会话
1. 申请一次性短时 Ticket（有效期 `60s`，使用即销毁）：
   - **`POST /api/v1/chromes/:id/vnc-session`** -> `201 Created`：
     ```json
     {
       "ticket": "...",
       "wsPath": "/ws/vnc/chr_01...",
       "expiresAt": "2026-12-12T01:05:00.000Z"
     }
     ```
2. 通过 WebSocket 连接 API 网关代理（**注意**：VNC WebSocket 路径挂在根路径 `/ws/vnc/:id` 而非 `/api/v1` 前缀下）：
   ```text
   ws://<api-host>/ws/vnc/:id?ticket=<ticket>
   ```
   API 验证并原子删除 `vnc_tickets` 记录后，在内网转发至 `<containerName>:6080/websockify`（RFB/VNC 协议）。重放或过期 Ticket 将返回 `401 Unauthorized`。

### 3.4 出网代理管理（`/api/v1/proxies`）
| 方法与路径 | 说明 | 状态码 |
|---|---|---|
| `POST /api/v1/proxies` | 注册出网代理（`local_port` 模式仅传 `{ port: 1080 }` 即可生成 `Local HTTP :1080` -> `http://host.docker.internal:1080`；`custom_url` 支持远程/账密代理并采用 `AES-256-GCM` 加密存库） | `201 Created` |
| `GET /api/v1/proxies` | 列出已配置的代理（仅返回脱敏 `urlMasked`） | `200 OK` |
| `GET /api/v1/proxies/:id` | 查询单个代理详情 | `200 OK` |
| `PUT /api/v1/proxies/:id` | 更新代理名称、协议、端口、URL 或绕过列表 | `200 OK` |
| `DELETE /api/v1/proxies/:id` | 删除代理（若有 Chrome 正在使用该代理则返回 `409`） | `200 OK` |
| `POST /api/v1/proxies/:id/test` | 从 `browser-manager` 容器内网发起 TCP 连通性探测，返回可达性与耗时 | `201 Created` |

---

## 4. 统一 AI API Key、模型与引擎配置接口

### 4.1 AI API Keys & Models（`/api/v1/models` 与 `/api/v1/ai-keys` 等价互通）
支持官方 Provider 与自定义端点：`openai` \| `deepseek` \| `gemini` \| `qwen` \| `nvidia`（NVIDIA NIM 默认 `https://integrate.api.nvidia.com/v1`） \| `openai_compatible`（任意自定义兼容端点）。

| 方法与路径 | 说明 |
|---|---|
| `GET /api/v1/models`（或 `/api/v1/ai-keys`） | 列出所有 AI API Key 与模型配置（仅返回 `apiKeyMasked`，绝不返回明文 `apiKey`） |
| `GET /api/v1/models/:id`（或 `/api/v1/ai-keys/:id`） | 获取单个 AI API Key 脱敏详情 |
| `POST /api/v1/models`（或 `/api/v1/ai-keys`） | 新增 AI API Key 与模型配置组（Body: `{ id?, name, provider, modelName, baseUrl?, apiKey?, sourceModelId?, isDefault?, timeoutMs?, notes? }`；传 `apiKey` 时经 AES-256-GCM 加密存储，传 `sourceModelId` 可安全复用已有分组的加密密钥创建不同模型分组，返回含 `keyFingerprint` 标识同源密钥） |
| `PUT /api/v1/models/default`（或 `/api/v1/ai-keys/default`） | 设置全局默认 AI API Key（Body: `{ modelId }`） |
| `PUT /api/v1/models/:id`（或 `/api/v1/ai-keys/:id`） | 更新配置或轮换 `apiKey`（传空或省略 `apiKey` 时保留原密钥） |
| `DELETE /api/v1/models/:id`（或 `/api/v1/ai-keys/:id`） | 删除配置，并自动解绑引用该 Key 的 Profile `defaultModelId` |
| `POST /api/v1/models/:id/test`（或 `/api/v1/ai-keys/:id/test`） | 使用已存加密密钥真实向目标 Provider 发起一次最小连通性探测，返回 `{ modelId, ok, latencyMs, message, testedAt }` |

### 4.2 Engines（`/api/v1/engines`）
| 方法与路径 | 说明 |
|---|---|
| `GET /api/v1/engines` | 列出已注册执行引擎及其健康状态、支持模式与并发数 |
| `GET /api/v1/engines/:id` | 查看单个引擎详情 |
| `PUT /api/v1/engines/default` | 为指定模式设置默认引擎（Body: `{ engineId, mode: "natural" \| "actions" }`，持久化于 `kvdb` 且重启保留） |

---

## 5. 全异步任务调度、Action DSL 与产物下载

### 5.1 提交异步任务（`POST /api/v1/tasks` -> `202 Accepted`）

**关键请求字段（`CreateTaskSchema`）**：
| 字段 | 类型与约束 | 默认值 / 说明 |
|---|---|---|
| `chromeId` | `string`（`chromeId` 与 `profileId` 至少填一项） | 目标运行中 Chrome ID |
| `profileId` | `SafeIdentifier`（可选） | 也可直接传持久化 `Profile` ID，API 自动解析其当前绑定的运行中 Chrome（未绑定或未运行返回 `409`） |
| `tabId` | `string`（可选） | 指定已打开标签页 `targetId`（不存在则返回 `404` 并包含 `TAB_NOT_FOUND`） |
| `tabStrategy` | `"active" \| "new" \| "target"` | 默认 `"active"` |
| `closeTabOnComplete` | `boolean`（可选） | 省略（默认）时采用方案 A：任务非 `needs_human` 结束后自动关闭任务期间新打开的 Tab（至少保留 1 个 Tab）；设为 `true` 同时关闭复用 Tab；设为 `false` 保留全部 Tab |
| `mode` | `"natural" \| "actions"`（必填） | `natural` 路由自然语言引擎；`actions` 路由 Playwright 引擎 |
| `instruction` | `string`（`natural` 模式必填非空） | 自然语言任务目标 |
| `actions` | `ActionDSL[]`（`actions` 模式必填非空） | 结构化动作指令列表（见 5.2） |
| `model` / `modelId` | `string`（可选） | 显式指定 AI Key/模型分组 ID、别名 `name` 或具体 `modelName`；省略时依次回退至目标 Chrome 关联 Profile 的 `defaultModelId`、全局默认配置 |
| `modelName` | `string`（可选） | 在已解析的 AI Key 分组上临时覆盖本次任务使用的具体模型 ID（例如同一 API Key 切换不同模型） |
| `engine` | `string`（可选） | 显式指定引擎 ID（例如 `"playwright"` / `"browser-use"`）；省略时取对应模式默认引擎 |
| `verificationMode` | `"rule" \| "llm" \| "hybrid"` | `actions` 默认 `"rule"`；`natural` 默认 `"hybrid"` |
| `extractionSchema` | `Record<string, unknown>`（可选） | 期望提取字段约束（用于抽取及规则/混合验证） |
| `sensitiveActions` | `string[]`（可选） | 自然语言敏感操作关键字（触发 `waiting_human` 审批） |
| `timeoutMs` | `int` (`1000..1800000`) | 默认 `120000` |
| `maxSteps` | `int` (`1..200`) | 默认 `40` |
| `priority` | `int` (`0..100`) | 默认 `5` |
| `delayMs` | `int` (`0..86400000`) | 默认 `0` |
| `strictVerification` | `boolean` | 默认 `false`；设为 `true` 时若 LLM 校验超时/异常/返回非法 JSON 则直接判定任务失败，避免假阳性放行 |
| `idempotencyKey` | `string` (`1..200`, 可选) | 幂等键：同一键值重放直接返回原已接收任务信息而不重复入队 |
| `webhookUrl` | `string` (`URL`, 可选) | 任务进入终态时回调（DNS 解析防私网 Rebinding + 禁重定向 + 最多 2 次退避重试 + 可选 `X-AI-Browser-Signature` HMAC-SHA256） |

**提交示例（Actions 模式）**：
```bash
curl -s -X POST http://localhost:3001/api/v1/tasks \
  -H "Authorization: Bearer <API_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "chromeId": "chr_demo01",
    "mode": "actions",
    "idempotencyKey": "demo-order-001",
    "actions": [
      { "type": "goto", "url": "https://example.com" },
      { "type": "extract", "selector": "h1", "key": "heading" },
      { "type": "screenshot" }
    ]
  }'
```

**响应（`202 Accepted`）**：
```json
{
  "taskId": "tsk_a1b2c3d4e5f601",
  "status": "queued",
  "statusUrl": "/api/v1/tasks/tsk_a1b2c3d4e5f601",
  "resultUrl": "/api/v1/tasks/tsk_a1b2c3d4e5f601/result",
  "eventsUrl": "/api/v1/tasks/tsk_a1b2c3d4e5f601/events",
  "createdAt": "2026-12-12T01:10:00.000Z"
}
```

### 5.2 Action DSL v1 原子指令集
| `type` | 必填字段 | 可选字段 |
|---|---|---|
| `goto` | `url` | `waitUntil?: "load" \| "domcontentloaded" \| "networkidle"`, `timeoutMs?` |
| `click` | `selector` | `button?: "left" \| "right" \| "middle"`, `clickCount?: 1..3`, `sensitive?`, `description?`, `timeoutMs?` |
| `fill` | `selector`, `value` | `clear?`, `sensitive?`, `description?`, `timeoutMs?` |
| `select` | `selector`, `values` (`string \| string[]`) | `timeoutMs?` |
| `press` | `key` | `selector?`, `timeoutMs?` |
| `waitFor` | `selector` 或 `durationMs`（至少一项） | `state?: "attached" \| "detached" \| "visible" \| "hidden"`, `timeoutMs?` |
| `scroll` | 无 | `selector?`, `x?`, `y?`, `direction?: "up" \| "down" \| "left" \| "right"`, `amount?: 1..20000` |
| `extract` | 无 | `selector?`, `attribute?`, `key?`, `multiple?` |
| `snapshot` | 无 | `fullPage?`, `includeText?`, `includeHtml?`, `filename?` |
| `screenshot` | 无 | `fullPage?`, `selector?`, `filename?` |

### 5.3 任务查询、实时流、暂停恢复与审批接口
| 方法与路径 | 说明 |
|---|---|
| `GET /api/v1/tasks` | 列出任务摘要（按 `createdAtMs` 降序，默认 100 条；支持查询参数 `?status=...&chromeId=...&limit=1..200`） |
| `GET /api/v1/tasks/stats` | 返回队列统计：`{ waiting, active, delayed, completed, failed, pausedOrHuman }` |
| `GET /api/v1/tasks/:id` | O(1) 轻量状态查询（含 `status`、`progress`、`currentStep`、`humanReason`） |
| `GET /api/v1/tasks/:id/result` | 获取统一结果格式（未进入终态时 `ready: false`，执行期间实时更新 `progress`、`currentStep` 与 `executionLog`；完成后含 `success`、`summary`、`data`、`verification`、`screenshot`、`artifacts`） |
| `GET /api/v1/tasks/:id/history` | 获取任务完整生命周期事件流（`task_events`，按时间升序） |
| `GET /api/v1/tasks/:id/events` | SSE 事件流（`text/event-stream`），推送 `status`（含执行期间实时 `progress`/`currentStep`）、`update`、`result` 与每 15s `heartbeat` 保活事件 |
| `POST /api/v1/tasks/:id/cancel` | 取消尚未结束的任务；若运行中同步向引擎发送 `/v1/tasks/:taskId/cancel` |
| `POST /api/v1/tasks/:id/resume` | 人工在 noVNC 完成登录/验证码/MFA 后恢复等待态任务（支持 `waiting_login` / `waiting_verification` / `waiting_human`，Body: `{ note? }`） |
| `POST /api/v1/tasks/:id/approve` | 批准处于 `waiting_human` 状态的敏感动作任务（记录审计日志，清除对应步 `sensitive` 标记或设置 `resumeHint.approved=true` 并重新入队，Body: `{ note? }`） |
| `POST /api/v1/tasks/:id/reject` | 拒绝处于 `waiting_*` 状态的任务，写入终态 `failed`（`error.code = "HUMAN_REJECTED"`）并释放 Chrome 控制权为 `idle`（Body: `{ note? }`） |
| `POST /api/v1/tasks/:id/retry` | 基于既有任务配置克隆并重新入队新任务，立即返回 `202 Accepted`（不复用原 `idempotencyKey`） |
| `DELETE /api/v1/tasks/:id` | 删除已处于终态（`success` / `failed` / `timeout` / `cancelled`）的任务及其事件与产物 Blob |
| `POST /api/v1/tasks/cleanup` | 批量清理早于 `olderThanDays` 天（默认 `7`，范围 `0..365`）的终态任务及关联产物 |
| `GET /api/v1/audit-logs` | 查询操作审计日志（支持 `?action=...&targetId=...&limit=1..200`） |
| `GET /api/v1/artifacts/:id` | 校验 `SafeIdentifierSchema` 后从 `kvdb` Blob 分块流式下载产物（单产物上限 25MB，默认 TTL 7 天） |

### 5.4 任务状态机与人工接管流程
```text
POST /api/v1/tasks ──(202)──> queued
                                |
           (Chrome 忙或处于 human_takeover -> 延迟 2s 重新入队，不丢重试计数)
                                v
                             running ──(风控/登录/敏感操作)──> waiting_login / waiting_verification / waiting_human
                                |                                   |
                                |                          操作员通过 noVNC 处理或确认
                                |                             ├── POST /resume or /approve ──> queued ──> running
                                |                             └── POST /reject or /cancel  ──> failed(HUMAN_REJECTED) / cancelled
                                v
                            verifying ──> success / failed
```

---

## 6. Prompt 快捷模板（`/api/v1/templates`）

系统启动自动播种 5 个内置模板（`tpl_extract_page`、`tpl_check_login`、`tpl_fill_form`、`tpl_table_scrape`、`tpl_action_snapshot`），支持 `{{var}}` 变量提取与纯文本安全渲染（无脚本执行）。

| 方法与路径 | 说明 |
|---|---|
| `GET /api/v1/templates` | 列出所有模板（支持 `?mode=natural\|actions&category=...`） |
| `GET /api/v1/templates/:id` | 获取单个模板详情与解析出的 `variables[]` |
| `POST /api/v1/templates` | 创建自定义模板（Body: `{ id?, name, category?, description?, mode, instruction?, actionsJson?, defaultVariables?, sensitiveActions?, verificationMode? }`） |
| `PUT /api/v1/templates/:id` | 更新模板配置 |
| `DELETE /api/v1/templates/:id` | 删除模板 |
| `POST /api/v1/templates/:id/render` | 使用 `{ variables: { ... } }` 渲染模板，返回可直接用于 `POST /api/v1/tasks` 的 `instruction` / `actions` 与 `unresolvedVariables` |

---

## 7. 定时任务调度（`/api/v1/schedules`）

支持程序性后台或 Web UI 通过 `Profile + AI` 创建周期性定时任务（基于 `kvdb-sdk` 分布式间隔/5 段 Cron 调度），每次到点触发后自动解析该 Profile 当前绑定的 Chrome 并异步入队执行。

| 方法与路径 | 说明 | 状态码 |
|---|---|---|
| `GET /api/v1/schedules` | 列出全部定时任务（含 `nextRunAt`、`lastRunAt`、`lastTaskId`、`lastError`、`runCount`） | `200 OK` |
| `GET /api/v1/schedules/:id` | 获取单个定时任务详情 | `200 OK` |
| `POST /api/v1/schedules` | 创建定时任务（Body: `{ id?, name, profileId, modelId?\|model?, modelName?, mode, instruction?\|actions?, engine?, verificationMode?, sensitiveActions?, timeoutMs?, maxSteps?, strictVerification?, webhookUrl?, scheduleType: "interval"\|"cron", everyMinutes?, cron?, enabled?, autoStartChrome? }`） | `201 Created` |
| `PUT /api/v1/schedules/:id` | 更新定时任务配置、切换 AI/Profile 或启停（`enabled: true/false`） | `200 OK` |
| `DELETE /api/v1/schedules/:id` | 取消调度并删除定时任务 | `200 OK` |
| `POST /api/v1/schedules/:id/run` | 立即手动触发一次该定时任务，返回 `202 Accepted` 及 `TaskAcceptedResponse` | `202 Accepted` |

**创建定时任务示例（指定 Profile 与 AI 别名，每日 09:00 执行并在浏览器停止时自动拉起）**：
```bash
curl -s -X POST http://localhost:3001/api/v1/schedules \
  -H "Authorization: Bearer <API_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Daily Orders Sync",
    "profileId": "prof_orders_01",
    "model": "AI1",
    "mode": "natural",
    "instruction": "Open the orders page and extract today summary as JSON",
    "scheduleType": "cron",
    "cron": "0 9 * * *",
    "autoStartChrome": true,
    "webhookUrl": "https://backend.example.com/webhooks/ai-browser"
  }'
```
