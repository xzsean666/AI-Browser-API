# TASK-034

## Objective
扩展统一 AI API Key 管理接口（支持官方及 NVIDIA / 自定义端点）、支持 Profile 绑定专属 AI Key，并在任务派发时按 `任务显式指定 -> Profile 绑定 Key -> 全局默认 Key` 优先级路由解析。

## Scope
- `packages/contracts/src/{enums,schemas}.ts`：在 `ModelProviderValues` 增加 `"nvidia"`；为 `CreateModelSchema`/`UpdateModelSchema`/`ModelDtoSchema` 增加可选 `notes`；为 `CreateProfileSchema`/`ProfileDtoSchema` 增加 `defaultModelId` 并新增 `UpdateProfileSchema`；为 `CreateTaskSchema` 增加 `modelId` 兼容别名。
- `services/browser-use-worker/app/{schemas,llm_factory}.py`：增加 `ModelProvider.NVIDIA`（默认 `https://integrate.api.nvidia.com/v1`）。
- `services/api/src/models/`：在 `ModelClientService` 增加 `nvidia` 默认端点；`ModelsController` 支持 `["models", "ai-keys"]` 路由并补充 `GET :id`；删除模型时自动解绑关联 Profile 的 `defaultModelId`。
- `services/api/src/profiles/` & `services/api/src/kvdb/schemas.ts`：支持创建/更新 Profile（`PUT /api/v1/profiles/:id`）校验并绑定/解绑 `defaultModelId`。
- `services/api/src/tasks/tasks.service.ts`：派任务时按 `input.model ?? input.modelId` -> `profile.defaultModelId` -> 全局 `isDefault` 解析 AI Key。

## Allowed Files
- `packages/contracts/src/{enums,schemas}.ts`
- `services/browser-use-worker/app/{schemas,llm_factory}.py`
- `services/api/src/kvdb/schemas.ts`
- `services/api/src/models/{model-client.service,models.service,models.controller,models.module}.ts`
- `services/api/src/profiles/{profiles.service,profiles.controller,profiles.module}.ts`
- `services/api/src/tasks/tasks.service.ts`
- `services/api/test/{models.service,profiles.service,tasks.service}.spec.ts`
- `services/browser-use-worker/tests/test_llm_factory.py`

## Dependencies
- `TASK-033`

## Inputs and Outputs
- **Inputs**：现有 `ModelsModule`、`ProfilesModule`、`TasksModule` 与 `browser-use-worker`。
- **Outputs**：完整统一的 AI Key 管理 API（含 `/api/v1/ai-keys`）、Profile-Key 绑定 API 与任务级 Key 路由。

## Acceptance Criteria
1. `/api/v1/models` 与 `/api/v1/ai-keys` 均支持创建/查看/更新/删除/设默认/测连通（涵盖 `nvidia` 及 `openai_compatible` 自定义端点）。
2. `POST /api/v1/profiles` 与 `PUT /api/v1/profiles/:id` 支持绑定与解绑 `defaultModelId`，并校验 Key 存在性。
3. `POST /api/v1/tasks` 优先使用请求指定的 `model`/`modelId`，其次使用 Chrome 关联 Profile 的 `defaultModelId`，最后回退全局默认 Key。
4. API 单元测试、Python `pytest` 与类型检查全部通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/contracts build
pnpm --filter @ai-browser/api test
pnpm -r --if-present typecheck
services/browser-use-worker/.venv/bin/python -m pytest services/browser-use-worker/tests/
```

## Risks and Assumptions
- 删除已被 Profile 绑定的模型 Key 时需清理对应 Profile 的 `defaultModelId`（置 `null`）避免悬空引用。

## Status
`DONE`
