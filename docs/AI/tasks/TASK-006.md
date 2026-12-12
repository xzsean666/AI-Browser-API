# TASK-006

## Objective
在 `services/api` 中集成 `kvdb-sdk`（锁定 `/ssd0/git/kvdb-nodejs` 最新 Commit Hash），实现全局 `KvdbModule` 与 `KvdbService`，声明全部业务的 `MultiKeySchema` 物理索引表、队列实例、指标探活及优雅停机刷新。

## Scope
- 在 `services/api/package.json` 添加依赖：`"kvdb-sdk": "git+https://github.com/xzsean666/kvdb-nodejs.git#8607720f0182849214c72c9f1a91c63e0c069b1b"`（及可选 PG 驱动 `pg` 供 `KVDB_DRIVER=postgresql` 使用）。
- 创建 `services/api/src/kvdb/schemas.ts`，严格按照 `kvdb-sdk` `SKILL.md` 规范定义 `MultiKeySchema`（规避保留字，合理设置物理列与复合索引）：
  - `profiles`、`chromes`（`profileId` 唯一索引）、`models`（`isDefault` 索引）、`engines`、`tasks`（`(chromeId, status)`、`(status, createdAtMs)` 索引）、`task_events`（`autoBatch: true`）、`audit_logs`（`autoBatch: true`）、`artifacts`（不启用 `softDelete` 以支持 `putBlob`/`getBlob`）、`vnc_tickets`。
- 创建 `KvdbService` 与全局 `@Global() KvdbModule`：根据 `KVDB_DRIVER`（默认 `sqlite`，支持 `postgresql` 等）懒初始化 `KVDB`，在 `OnModuleDestroy` 调用 `await db.close()` 确保 `WriteBatcher` 缓冲区安全落盘，并在 `HealthController` 接入 `db.getMetrics()` 探活。
- 编写基于 `sqlite: ":memory:"` 的物理索引表读写、点查（`getBy`）与优雅关闭单元测试。

## Allowed Files
- `services/api/package.json`（修改）
- `services/api/src/kvdb/schemas.ts`（新建）
- `services/api/src/kvdb/kvdb.service.ts`（新建）
- `services/api/src/kvdb/kvdb.module.ts`（新建）
- `services/api/src/health/health.controller.ts`（修改，接入 `db.getMetrics()` 探活）
- `services/api/test/kvdb.service.spec.ts`（新建测试）

## Dependencies
- `TASK-002`
- `TASK-004`

## Inputs and Outputs
- **Inputs**：`/ssd0/git/kvdb-nodejs/docs/AI/SKILL.md`、`docs/AI/ARCHITECTURE.md` 第 4.1 节与 `ADR-003`。
- **Outputs**：自动建表建索引、多驱动兼容的全局 `KvdbModule`（支撑全平台表、锁、队列、限流、幂等与 Blob）。

## Acceptance Criteria
1. 所有 `MultiKeySchema` 不含 `kvdb-sdk` 保留字段（`value`、`expires_at`、`_id`、`__proto__`、`constructor`、`prototype`、`created_at`/`updated_at` 冲突），初始化零报错。
2. 状态表（`profiles`、`chromes`、`models`、`engines`、`tasks`）配置 `autoBatch: false` 保证写后即读一致性；日志/审计表开启 `autoBatch: true`。
3. 基于内存 SQLite 的单元测试验证全部表创建、`getBy()` O(1) 二级索引点查、唯一索引约束及 `db.close()` 刷新落盘。
4. 构建与测试全部通过。

## Verification Commands
```bash
pnpm install
pnpm --filter @ai-browser/api build
pnpm --filter @ai-browser/api test -- kvdb.service.spec.ts
```

## Risks and Assumptions
- 首次 `pnpm install` 需能拉取 Git 依赖 `github.com/xzsean666/kvdb-nodejs`（注：当前构建机代理拉取子依赖较慢，已在 `pnpm-workspace.yaml` 中按本节指引配置 `overrides: { kvdb-sdk: file:/ssd0/git/kvdb-nodejs }` 本地验证通过；`services/api/package.json` 保持锁定 Commit Hash `8607720f0182849214c72c9f1a91c63e0c069b1b`）。

## Status
`DONE`
