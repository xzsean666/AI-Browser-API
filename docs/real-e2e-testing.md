# Real-Environment E2E Testing & Multi-Model Key Grouping Guide

本文档说明如何基于 **真实 LLM 服务（如 NVIDIA NIM `nvidia/nemotron-3.5-lightning-30b-a3b`）** 与 **真实持久化 Chrome 容器栈** 执行全链路端到端（E2E）测试，以及如何使用「**同 API Key 多模型分组与按任务指定模型**」能力。

---

## 1. 环境文件配置（Git 忽略）

仓库根目录 [`.gitignore`](../.gitignore) 已忽略 `.env.*.local` 模式文件。请使用 `.env.e2e.local` 存放真实测试凭据（**严禁将真实 API Key 提交到 Git 仓库或写入测试源码**）：

```dotenv
# .env.e2e.local（已被 .gitignore 忽略）
E2E_API_URL=http://127.0.0.1:3001
E2E_WEB_URL=http://127.0.0.1:3000
E2E_API_TOKEN=<your-api-token>

# Real LLM Provider (NVIDIA NIM)
E2E_LLM_PROVIDER=nvidia
E2E_LLM_BASE_URL=https://integrate.api.nvidia.com/v1
E2E_LLM_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
E2E_LLM_API_KEY=nvapi-<your-nvidia-api-key>
E2E_LLM_TIMEOUT_MS=120000
```

> **安全提示**：`tests/e2e/real-llm-flow.spec.ts` 会自动读取 `.env.e2e.local`；若未提供 `E2E_LLM_API_KEY`，该测试套件会自动 `skip`，不会阻塞无密钥的常规 CI 回归。

---

## 2. 同 API Key 多模型分组与任务级指定

系统支持将一个 API Key 拆分为多个「**AI Key + 模型**」配置组，并允许在 Profile 或单个任务中精确指定使用哪一组或覆盖 `modelName`：

### 2.1 API 用法

1. **创建主配置组（输入 API Key）**：
   ```bash
   POST /api/v1/ai-keys
   {
     "name": "NVIDIA Nemotron 30B",
     "provider": "nvidia",
     "modelName": "nvidia/nemotron-3.5-lightning-30b-a3b",
     "baseUrl": "https://integrate.api.nvidia.com/v1",
     "apiKey": "nvapi-..."
   }
   ```
   响应仅返回脱敏串 `apiKeyMasked` 与不可逆密钥指纹 `keyFingerprint`（用于识别同 Key 分组）。

2. **基于同一 API Key 创建其他模型分组（无需重复传入明文 Key）**：
   通过 `sourceModelId` 引用已有配置组的 ID，后端使用主密钥解密并生成新的独立 AES-256-GCM 密文与随机 IV 落盘：
   ```bash
   POST /api/v1/ai-keys
   {
     "name": "NVIDIA Llama 70B",
     "provider": "nvidia",
     "modelName": "meta/llama-3.3-70b-instruct",
     "sourceModelId": "<primary-model-id>"
   }
   ```

3. **派发任务时指定模型分组或临时覆盖 `modelName`**：
   - **三级路由**：`POST /api/v1/tasks` 的 `model` / `modelId`（支持匹配分组 `id`、别名 `name` 或 `modelName`） -> Chrome 绑定 Profile 的 `defaultModelId` -> 全局默认配置 `isDefault`。
   - **临时模型覆盖**：也可在 `POST /api/v1/tasks` 传入 `modelName`（例如在备用分组上临时指定 `nvidia/nemotron-3.5-lightning-30b-a3b`），复用所选分组的 API Key 与 Endpoint。

### 2.2 Web 管理后台操作

- **`/models`（AI Keys / Models）**：
  - 表单顶部可通过 **Reuse Stored API Key (optional)** 下拉框复用已有配置组的加密密钥；
  - 列表每行提供 **Add Model (Same Key)** 按钮，一键继承当前行的 Provider、Base URL 与加密密钥，只需填写新分组别名与 `Model ID`；
  - 同密钥分组会显示相同的 `Key #<fingerprint>` 徽标便于识别。
- **`/tasks` 与 `/chromes/:id`（AI Browser Operator）**：
  - 下拉框可选择任意「AI Key + 模型」分组（格式：`<Alias> (<provider>/<modelName>)`）；
  - 展开 **Advanced Execution & Verification Options** 可选填 **Model ID Override (optional)** 临时覆盖 `modelName`。

---

## 3. 真实环境推理模型与文本模型适配说明

在实际接入 `nvidia/nemotron-3.5-lightning-30b-a3b` 的真机联调中，以下适配已内置于平台：

1. **推理模型 Token 预算**：`ModelsService.testModelConnectivity` 使用 `maxTokens: 512`，`ResultAnalyzerService` 使用 `maxTokens: 4096`，确保带思维链（`reasoning_content`）的模型在完成推理后仍能完整输出连通性响应与严格验证 JSON。
2. **纯文本模型降级兼容**：
   - `ResultAnalyzerService` 在 `hybrid` / `llm` 模式下若遇到纯文本模型拒绝截图 `image_url`（HTTP 400 / `multimodal` 错误），自动回退为纯文本上下文重试校验（即使在 `strictVerification: true` 下也可正常完成校验）。
   - `browser-use-worker` 的 `AgentRunner` 在模型返回多模态不支持错误时自动以 `use_vision=False` 重试执行。

---

## 4. 真实全链路 E2E 测试（`tests/e2e/real-llm-flow.spec.ts`）

### 4.1 启动全栈容器

```bash
docker compose up -d --build --wait
```

### 4.2 运行真实环境 E2E 测试

```bash
pnpm test:e2e real-llm-flow.spec.ts
```

### 4.3 测试覆盖的全套真实流程

[`tests/e2e/real-llm-flow.spec.ts`](../tests/e2e/real-llm-flow.spec.ts) 按顺序端到端验证以下 10 个真实环节：

1. **控制面健康检查**：`GET /api/v1/health` 与 `kvdb` 连通性。
2. **同 API Key 多模型分组创建与密钥隔离**：使用 `E2E_LLM_API_KEY` 创建主 30B 分组，再通过 `sourceModelId` 克隆创建第二组；验证两组 `apiKeyMasked` 与 `keyFingerprint` 一致且无明文泄漏。
3. **真实 LLM 连通性探测**：`POST /api/v1/models/:id/test` 直连 NVIDIA NIM `nvidia/nemotron-3.5-lightning-30b-a3b` 校验 `ok: true`。
4. **Profile 绑定与持久化 Chrome 启动**：创建绑定 30B 分组的 `Profile`，启动真实受管 Chrome 容器并记录 `chromium` 主进程 PID。
5. **真实 AI 任务 #1（Profile 自动路由 + `hybrid` 严格验证）**：提交不带 `model` 的 `natural` 任务，由 `browser-use-worker` + NVIDIA 30B 访问隔离目标站点并提取订单表（`ORD-1001` `$249.00`、`ORD-1002` `$99.50`），经 `ResultAnalyzer`（`strictVerification: true`）真实 LLM 校验通过，验证 `kvdb` Blob 产物可下载且 Chrome PID 存活。
6. **真实 AI 任务 #2（显式指定分组 + `modelName` 覆盖）**：显式传入备用分组别名并覆盖 `modelName: "nvidia/nemotron-3.5-lightning-30b-a3b"`，驱动 AI 在页面输入 `"ORD-1002"` 并点击 `Apply` 提交过滤，验证输出 `Filtered: ORD-1002`。
7. **Playwright Actions 执行与截图落盘**：运行 `actions` 模式写入 `localStorage` 与 Cookie 并生成截图 Blob。
8. **noVNC Ticket 与 Takeover 锁控**：签发一次性 VNC Ticket 完成 RFB WebSocket 握手，并校验 `takeover` / `release` 控制流。
9. **Chrome 重建与 `./data/` 持久化验证**：删除 Chrome 容器（默认保留 `./data/browsers/chrome/profiles/<id>`），用同一 `Profile` 重建新 Chrome，再次校验 `localStorage` 与 Cookie 完整保留。
10. **Web BFF 登录与页面巡检**：登录 `/api/auth` 获取 `httpOnly` Cookie，核验 `/api/backend/models` 包含多模型分组且 `/models`、`/profiles`、`/templates`、`/chromes/:id` 全部可访问，最后清理全部测试资源。

---

## 5. 回归与安全全检命令

```bash
# 仅运行真实环境 E2E
pnpm test:e2e real-llm-flow.spec.ts

# 运行全部 E2E（smoke + integration-flows + real-llm-flow）与安全测试
pnpm test:e2e
pnpm test:security

# 运行基础设施与静态/SAST 检查
bash scripts/check-infra.sh
bash scripts/security-check.sh
```
