# TASK-013

## Objective
在 `services/api` 中实现 `AES-256-GCM` 密钥加解密服务 `CryptoService` 及多模型配置管理模块 `ModelsModule`（含列表、新增、修改、删除与切换默认模型）。

## Scope
- 实现 `CryptoService`：使用环境变量 `APP_ENCRYPTION_KEY` 进行 AES-256-GCM 加密与解密，并生成固定格式脱敏串 `maskSecret()`。
- 实现 `ModelsService` 与 `ModelsController`：
  - `GET /api/v1/models`（返回脱敏配置及调用/测试状态）
  - `POST /api/v1/models`（加密存储 API Key，若设为默认则事务切换其他模型 `isDefault = false`）
  - `PUT /api/v1/models/:id`（支持不传 `apiKey` 时保留原密钥）
  - `DELETE /api/v1/models/:id`
  - `PUT /api/v1/models/default`
- 编写加解密可逆性/篡改拒绝与模型默认切换事务的单元测试。

## Allowed Files
- `services/api/src/common/crypto.service.ts`（新建）
- `services/api/src/models/models.service.ts`（新建）
- `services/api/src/models/models.controller.ts`（新建）
- `services/api/src/models/models.module.ts`（新建）
- `services/api/src/app.module.ts`（修改）
- `services/api/test/crypto.service.spec.ts`（新建测试）
- `services/api/test/models.service.spec.ts`（新建测试）

## Dependencies
- `TASK-005`
- `TASK-006`

## Inputs and Outputs
- **Inputs**：`KvdbModule`、`packages/contracts`、`APP_ENCRYPTION_KEY`。
- **Outputs**：安全存储 LLM API Key 的动态模型配置接口。

## Acceptance Criteria
1. 所有模型响应对象中绝不包含明文 `apiKey`、`apiKeyEncrypted`、`apiKeyIv` 或 `apiKeyTag`，仅返回 `apiKeyMasked`。
2. `CryptoService` 在密文或 AuthTag 被篡改时必定抛错拒绝解密。
3. 切换默认模型在数据库事务内原子完成，任意时刻最多仅一个模型为默认。
4. 全部单测与编译通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/api build
pnpm --filter @ai-browser/api test -- crypto.service.spec.ts models.service.spec.ts
```

## Risks and Assumptions
- 运行环境必须配置 32 字节有效的 `APP_ENCRYPTION_KEY`；若密钥变更需迁移重加密（本任务假设主密钥稳定）。

## Status
`DONE`
