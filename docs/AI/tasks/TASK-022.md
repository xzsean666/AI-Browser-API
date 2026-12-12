# TASK-022

## Objective
初始化 `services/web`（Next.js App Router + React + TypeScript）管理后台基础外壳、导航框架与强类型 API 客户端（对接 BFF `/api/backend` 代理路径）。

## Scope
- 创建 `services/web/package.json` 与 `tsconfig.json`（引入 `next`、`react`、`react-dom`、`@ai-browser/contracts`）。
- 实现 `src/lib/api-client.ts`：统一封装对 BFF 接口的 REST 请求、错误解析与类型定义（不在浏览器端存放长期 API Token）。
- 实现 `src/app/layout.tsx` 与 `src/app/page.tsx`：全局侧边栏导航框架（Chromes、Profiles、Tasks、Models、Engines）与系统状态概览面板。
- 配置基础测试/构建校验（`next typegen` / `tsc` / 基础单测）。

## Allowed Files
- `services/web/package.json`（新建）
- `services/web/tsconfig.json`（新建）
- `services/web/vitest.config.ts`（新建：Vitest `@/` 路径别名解析）
- `services/web/src/lib/api-client.ts`（新建）
- `services/web/src/lib/ui-helpers.ts`（新建：抽离非 Next.js Page 导出的纯辅助函数）
- `services/web/src/app/layout.tsx`（新建）
- `services/web/src/app/page.tsx`（新建）
- `services/web/test/api-client.spec.ts`（新建测试）

## Dependencies
- `TASK-002`
- `TASK-004`

## Inputs and Outputs
- **Inputs**：`packages/contracts`、`services/api` 健康与接口约定。
- **Outputs**：可编译运行的 Next.js 管理后台基座与共享前端 API 客户端。

## Acceptance Criteria
1. `api-client.ts` 统一解析 `services/api` 的错误响应结构，且不在客户端 JS 或 `localStorage` 中持久化明文长期 API Token。
2. 导航框架覆盖 Chromes、Profiles、Tasks、Models、Engines 五大核心菜单。
3. `pnpm --filter @ai-browser/web typecheck` 与单测通过。

## Verification Commands
```bash
pnpm install
pnpm --filter @ai-browser/web typecheck
pnpm --filter @ai-browser/web test
```

## Risks and Assumptions
- `next build` 若涉及服务端环境变量预渲染，需在静态构建时容忍后端未在线状态（客户端动态拉取或强制 `dynamic`）。

## Status
`DONE`
