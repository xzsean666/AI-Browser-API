# TASK-045

## Objective
更新 E2E 集成测试、架构与运维文档（`ARCHITECTURE.md`, `DECISIONS.md`, `api.md`, `deployment.md`, `README.md`），并重建全栈 Docker 容器执行完整回归验证（单测、SAST/CVE、基础设施合规、E2E 与安全穿透）。

## Scope
- `tests/e2e/integration-flows.spec.ts`：补充验证 Prompt 快捷模板（预设+自定义+渲染+下发）、Chrome Downloads 接口、Takeover 竞态保护、`natural` 人工审批恢复与 `/api/v1/metrics`。
- `docs/api.md`, `docs/deployment.md`, `README.md`：更新 Prompt Templates、Downloads、Metrics、生产安全环境变量（`TRUST_PROXY`、`WEBHOOK_SIGNING_SECRET`、`MAX_RUNNING_CHROMES`、`CHROME_MEMORY_BYTES`）及反代 WS 配置指南。
- `docs/AI/{ARCHITECTURE,DECISIONS,GOAL,TASK_INDEX,SESSION_STATE}.md`：同步 M10 架构基线、新增 `ADR-014` 与 `ADR-015`。

## Allowed Files
- `tests/e2e/integration-flows.spec.ts`
- `docs/{api,deployment}.md`, `README.md`
- `docs/AI/{ARCHITECTURE,DECISIONS,GOAL,TASK_INDEX,SESSION_STATE}.md`

## Dependencies
- `TASK-039`, `TASK-044`

## Inputs and Outputs
- **Inputs**：M10 全部已实现代码与测试。
- **Outputs**：全栈验证通过的生产级基线与完备文档。

## Acceptance Criteria
1. 所有工作区构建、Lint、Typecheck、Unit Tests、Python Ruff/Bandit/Pytest、基础设施检查与安全扫描全部通过。
2. `docker compose up -d --build --wait` 全栈实机 E2E（`smoke.spec.ts`, `integration-flows.spec.ts`）与安全套件（`tests/security/audit.spec.ts`）100% 通过。

## Verification Commands
```bash
pnpm build && pnpm lint && pnpm -r --if-present typecheck && pnpm test
services/browser-use-worker/.venv/bin/python -m pytest services/browser-use-worker/tests/
bash scripts/check-infra.sh && bash scripts/security-check.sh
docker compose up -d --build --wait
pnpm test:e2e smoke.spec.ts && pnpm test:e2e integration-flows.spec.ts && pnpm test:security
```

## Risks and Assumptions
- 修改 `docker-compose.yml` 与服务源码后需重建全部相关镜像再执行 E2E 验证。

## Status
`DONE`
