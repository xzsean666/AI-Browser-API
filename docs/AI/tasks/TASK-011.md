# TASK-011

## Objective
在 `services/api` 中实现 `ChromesModule`，提供 Chrome 实例创建/启停/重启/删除（默认保留 Profile）、标签页（Tab）管理以及人机接管（`takeover` / `release`）接口。

## Scope
- 实现 `ChromesService`：
  - 创建 Chrome：支持 `profileMode: "new"`（自动建新空白 Profile）或绑定未占用的 `profileId`，可选创建后立即启动；
  - `start`、`stop`、`restart`、`delete`（默认保留 Profile，支持显式 `?deleteProfile=true` 在解绑后删除）；
  - `listTabs`、`openTab`、`closeTab`（代理到 `browser-manager` CDP 接口）；
  - `takeover`（设置 `controlMode = human_takeover`）与 `release`（恢复 `idle`）。
- 实现 `ChromesController` 对接第 5 节规划的全部 `/api/v1/chromes*` 路由。
- 注册 `ChromesModule` 至 `app.module.ts`，编写单元测试。

## Allowed Files
- `services/api/src/chromes/chromes.service.ts`（新建）
- `services/api/src/chromes/chromes.controller.ts`（新建）
- `services/api/src/chromes/chromes.module.ts`（新建）
- `services/api/src/app.module.ts`（修改）
- `services/api/test/chromes.service.spec.ts`（新建测试）
- `services/api/test/chromes.controller.spec.ts`（新建测试）

## Dependencies
- `TASK-010`

## Inputs and Outputs
- **Inputs**：`ProfilesModule`、`BrowserManagerClient`、`KvdbModule`。
- **Outputs**：完整的 Chrome 实例、Tab 与 Takeover 控制面接口。

## Acceptance Criteria
1. `DELETE /api/v1/chromes/:id` 默认保留关联 Profile 且解除绑定，允许后续创建新 Chrome 重新绑定该 Profile。
2. 尝试将已被占用的 `profileId` 绑定至第二个 Chrome 时返回 `409 Conflict`。
3. `takeover` 正确切换 `controlMode` 为 `human_takeover`，`release` 恢复为 `idle`（后续任务调度器将据此阻塞 AI）。
4. 所有新建测试及构建通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/api build
pnpm --filter @ai-browser/api test -- chromes.service.spec.ts chromes.controller.spec.ts
```

## Risks and Assumptions
- `takeover` 若在已有 AI 任务执行时触发，V1 先标记状态并由后续 `TasksModule` 在执行/轮询检查点协作暂停或取消。

## Status
`DONE`
