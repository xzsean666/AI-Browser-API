# TASK-004

## Objective
初始化 `services/api` NestJS 主服务骨架，配置强类型环境变量读取（含 `KVDB_DRIVER` / `KVDB_URL`）与基础健康检查接口 `GET /api/v1/health`。

## Scope
- 创建 `services/api/package.json` 与 `tsconfig.json`，集成 NestJS 核心依赖与 `@ai-browser/contracts`。
- 在 `services/api/src/app.module.ts` 内集成启动环境变量校验（端口、`KVDB_DRIVER`、`KVDB_URL`、API Tokens、`INTERNAL_SERVICE_TOKEN`、`APP_ENCRYPTION_KEY`、内部服务地址）。
- 创建 `services/api/src/health/health.controller.ts` 与 `src/main.ts`（开启 `/api/v1` 全局路由前缀与优雅关闭钩子）。
- 编写基础健康接口单元测试。

## Allowed Files
- `services/api/package.json`（新建）
- `services/api/tsconfig.json`（新建）
- `services/api/src/health/health.controller.ts`（新建）
- `services/api/src/app.module.ts`（新建）
- `services/api/src/main.ts`（新建）
- `services/api/test/health.controller.spec.ts`（新建测试）

## Dependencies
- `TASK-001`
- `TASK-002`

## Inputs and Outputs
- **Inputs**：`packages/contracts`、`.env.example`。
- **Outputs**：可编译、可运行健康检查单测的 NestJS 服务骨架。

## Acceptance Criteria
1. `services/api` 全局路由前缀为 `/api/v1`。
2. `GET /api/v1/health` 返回结构包含 `status: "ok"`、服务版本与时间戳。
3. 缺失核心环境变量时启动校验明确报错提示。
4. TypeScript 编译及健康检查测试通过。

## Verification Commands
```bash
pnpm install
pnpm --filter @ai-browser/api build
pnpm --filter @ai-browser/api test -- health.controller.spec.ts
```

## Risks and Assumptions
- 此阶段暂不初始化 `kvdb-sdk` 数据表（将在 `TASK-006` 实现 `KvdbModule` 并注入运行指标探活）。

## Status
`DONE`
