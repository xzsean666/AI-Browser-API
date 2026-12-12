# TASK-010

## Objective
在 `services/api` 中实现 `BrowserManagerClient` 内部 HTTP 客户端以及 `ProfilesModule`，提供完整的 Profile 独立创建、列表、详情与安全删除 API。

## Scope
- 实现 `BrowserManagerClient`（封装对 `services/browser-manager` 的类型化 HTTP 调用、附加 `X-Internal-Token` 认证头及超时/错误映射为 `CHROME_UNAVAILABLE`）。
- 实现 `ProfilesService` 与 `ProfilesController`（基于 `KvdbService` `profiles` 表）：
  - `POST /api/v1/profiles`（创建空白 Profile，写入 `kvdb` 并调用 `browser-manager` 初始化 Named Volume）
  - `GET /api/v1/profiles`（列出全部 Profile 及其绑定的 Chrome 状态）
  - `GET /api/v1/profiles/:id`
  - `DELETE /api/v1/profiles/:id`（若仍绑定运行中或未删除的 Chrome，返回冲突错误并拒绝删除）
- 创建 `ProfilesModule` 并编写服务层与控制器单元测试。

## Allowed Files
- `services/api/src/browser-manager/browser-manager.client.ts`（新建）
- `services/api/src/profiles/profiles.service.ts`（新建）
- `services/api/src/profiles/profiles.controller.ts`（新建）
- `services/api/src/profiles/profiles.module.ts`（新建）
- `services/api/src/app.module.ts`（修改）
- `services/api/test/profiles.service.spec.ts`（新建测试）

## Dependencies
- `TASK-005`
- `TASK-006`
- `TASK-009`

## Inputs and Outputs
- **Inputs**：`KvdbModule`、`browser-manager` 内部接口、`packages/contracts`。
- **Outputs**：独立的 `/api/v1/profiles` 接口与可复用的 `BrowserManagerClient`。

## Acceptance Criteria
1. 创建 Profile 会在 PostgreSQL 和 `browser-manager` 两侧完成初始化；若底层目录初始化失败需回滚数据库记录或标记错误。
2. 当 Profile 仍绑定到 Chrome 实例时，`DELETE /api/v1/profiles/:id` 返回 `409 Conflict`。
3. 所有 Profile 接口均受 `ApiAuthGuard` 与 `ZodValidationPipe` 保护。
4. 编译和单元测试通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/api build
pnpm --filter @ai-browser/api test -- profiles.service.spec.ts
```

## Risks and Assumptions
- `BrowserManagerClient` 先提供 Profile 与 Chrome 方法接口骨架，待 `TASK-011` 全量消费。

## Status
`DONE`
