# TASK-035

## Objective
完善 Web 管理后台图形界面能力：在远程桌面页直接提供交互式 AI 浏览器操作台、升级统一 AI API Key 管理页面（官方预设含 NVIDIA + 自定义端点）、支持在 Profile 与派任务表单中直观指定 AI Key，并完成文档更新与全栈实测验证。

## Scope
- `services/web/src/lib/{api-client,ui-helpers}.ts`：补充 `getModel`、`updateProfile` 方法与官方/自定义 Provider 预设表，更新导航文案。
- `services/web/src/app/models/page.tsx` & `services/web/src/app/ai-keys/page.tsx`：统一 AI API Key 管理界面（官方预设含 OpenAI/DeepSeek/Gemini/Qwen/NVIDIA NIM 与自定义端点、展示 Official/Custom 标签与关联 Profile）。
- `services/web/src/app/profiles/page.tsx`：支持创建与行内切换 Profile 绑定的 AI API Key。
- `services/web/src/components/TaskSubmitForm.tsx` & `services/web/src/app/tasks/page.tsx`：派任务时显示目标 Chrome 所属 Profile 的绑定 Key 并支持显式指定任意 AI Key。
- `services/web/src/app/chromes/[id]/page.tsx` & `services/web/src/app/chromes/page.tsx`：增加紧邻 live noVNC 远程桌面的 **AI Browser Operator** 操作台（支持 AI 自然语言/Actions 执行、指定 AI Key、实时状态与执行日志、Resume/Approve/Reject/Cancel 与本浏览器近期任务）。
- 更新 `docs/api.md`、`README.md`、`docs/AI/{TASK_INDEX,SESSION_STATE}.md` 并重建镜像完成全链路验证。

## Allowed Files
- `services/web/src/lib/{api-client,ui-helpers}.ts`
- `services/web/src/app/{models,ai-keys,profiles,tasks,chromes}/page.tsx`
- `services/web/src/app/chromes/[id]/page.tsx`
- `services/web/src/components/TaskSubmitForm.tsx`
- `services/web/test/*.spec.ts`
- `docs/api.md`, `README.md`, `docs/AI/{TASK_INDEX,SESSION_STATE}.md`

## Dependencies
- `TASK-034`

## Inputs and Outputs
- **Inputs**：`TASK-034` 完成的后端契约与 API。
- **Outputs**：完整的图形化浏览器 AI 操作与统一 AI Key 管理控制台，并通过全栈构建与 E2E/安全测试。

## Acceptance Criteria
1. Web 后台可通过 `/chromes/[id]` 图形界面直接输入指令驱动 AI 操作当前浏览器并查看实时状态/日志/截图与人工接管审批。
2. `/models`（及 `/ai-keys`）支持官方（含 NVIDIA NIM）与自定义端点 Key 的全生命周期管理与连通性测试。
3. `/profiles` 与 `/tasks`、`/chromes/[id]` 均可直观查看与指定 Profile/任务使用的 AI API Key。
4. 全工作区构建、Lint、Typecheck、单测、E2E 与安全审计测试全部通过。

## Verification Commands
```bash
pnpm build && pnpm lint && pnpm -r --if-present typecheck && pnpm test
bash scripts/check-infra.sh && bash scripts/security-check.sh
docker compose up -d --build --wait
pnpm test:e2e smoke.spec.ts && pnpm test:e2e integration-flows.spec.ts && pnpm test:security
```

## Risks and Assumptions
- Web 生产镜像需在修改 `services/web` 后重新构建并启动以运行 BFF 集成验证。

## Status
`DONE`
