# TASK-005

## Objective
为 `services/api` 实现统一全局异常过滤器、Zod 请求校验管道、Bearer API Token 鉴权守卫（含 `/api/v1/auth/verify`）以及基于 `kvdb-sdk` 滑动窗口的限流保护。

## Scope
- 实现 `GlobalExceptionFilter`，将 HTTP 异常、Zod 校验失败、`KvdbError`（含 `KvdbRateLimitError` 映射为 429）及未知异常映射为统一 JSON 错误格式。
- 实现 `ZodValidationPipe`，在控制器层直接复用 `@ai-browser/contracts` 的 Zod Schema。
- 实现 `ApiAuthGuard` 与 `@Public()` 装饰器，校验 `Authorization: Bearer <token>`（`crypto.timingSafeEqual` 常量时间比对），并集成 `db.rateLimiter()` 防暴破/限频保护。
- 在 `app.module.ts` 注册全局守卫与异常过滤器，在 `health.controller.ts` 暴露受保护的 `GET /api/v1/auth/verify` 用于 Web BFF 登录验证。
- 编写守卫、限流与异常过滤器单元测试。

## Allowed Files
- `services/api/src/common/http-exception.filter.ts`（新建）
- `services/api/src/common/zod-validation.pipe.ts`（新建）
- `services/api/src/common/api-auth.guard.ts`（新建）
- `services/api/src/app.module.ts`（修改）
- `services/api/src/health/health.controller.ts`（修改，标记 `@Public()` 并新增 `GET /auth/verify`）
- `services/api/test/api-auth.guard.spec.ts`（新建测试）
- `services/api/test/http-exception.filter.spec.ts`（新建测试）

## Dependencies
- `TASK-002`
- `TASK-004`
- `TASK-006`

## Inputs and Outputs
- **Inputs**：`packages/contracts` 错误码枚举、`KvdbModule`（`db.rateLimiter()`）、`services/api` 骨架。
- **Outputs**：所有受保护接口统一受 Token 保护、限流保护、输入统一校验、错误响应格式统一。

## Acceptance Criteria
1. 未携带或携带错误 Bearer Token 访问非公开路由返回 `401 Unauthorized`，且错误体符合统一结构。
2. 标记 `@Public()` 的 `/api/v1/health` 允许匿名健康探测；`/api/v1/auth/verify` 必须有效 Token 方可返回 `{ valid: true }`。
3. Zod 校验失败返回 `400 Bad Request` 与 `error.code = "VALIDATION_ERROR"`；触发限流返回 `429 Too Many Requests`。
4. 单元测试覆盖合法/非法 Token、限流阻断、公开路由及 Zod 报错格式化。

## Verification Commands
```bash
pnpm --filter @ai-browser/api build
pnpm --filter @ai-browser/api test -- api-auth.guard.spec.ts http-exception.filter.spec.ts
```

## Risks and Assumptions
- `API_TOKENS` 通过逗号分隔支持多个调用方密钥；空配置时除健康检查外拒绝所有请求，防止误开放未鉴权接口。

## Status
`DONE`
