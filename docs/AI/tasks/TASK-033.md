# TASK-033

## Objective
更新 Web 管理后台文案、项目持久化架构决策与部署文档（`ADR-011`），强化基础设施校验脚本，并重建全栈容器完成端到端持久化与安全复测。

## Scope
- `services/web/src/app/{profiles,chromes}/page.tsx`：展示存储路径（`storagePath` / `volumeName`）与 `browserType`，将说明更新为项目目录 `./data/browsers/...` 持久化。
- `scripts/check-infra.sh`：补充校验 `docker-compose.yml` 不使用顶层 Named Volumes 且持久化挂载指向 `./data`。
- `tests/e2e/smoke.spec.ts`：补充断言宿主机 `./data/kvdb/ai-browser.sqlite` 与 `./data/browsers/chrome/profiles/<profileId>` 真实落盘，且 Cookie 与 LocalStorage 在 Chrome 容器删除重建后均完整保留。
- 更新文档：`docs/AI/DECISIONS.md`（修订 `ADR-011`）、`docs/AI/ARCHITECTURE.md`、`docs/deployment.md`、`docs/api.md`、`README.md`、`browser/chrome-base/README.md`、`docs/AI/TASK_INDEX.md`、`docs/AI/SESSION_STATE.md`。

## Allowed Files
- `services/web/src/app/{profiles,chromes}/page.tsx`
- `scripts/check-infra.sh`
- `tests/e2e/smoke.spec.ts`
- `docs/AI/{DECISIONS,ARCHITECTURE,TASK_INDEX,SESSION_STATE}.md`
- `docs/{deployment,api}.md`
- `README.md`
- `browser/chrome-base/README.md`

## Dependencies
- `TASK-032`

## Inputs and Outputs
- **Inputs**：`TASK-032` 完成的代码与 `docker-compose.yml`。
- **Outputs**：文档、UI、测试与运行态容器全部与 `./data/` 统一持久化规范一致并验证通过。

## Acceptance Criteria
1. `bash scripts/check-infra.sh` 与 `bash scripts/security-check.sh` 全部通过。
2. 全栈镜像重建并 `docker compose up -d --wait` 后，`smoke.spec.ts`、`integration-flows.spec.ts`、`tests/security/audit.spec.ts` 全部通过，且实测验证 `./data/kvdb/ai-browser.sqlite` 与 `./data/browsers/chrome/profiles/<profileId>` 真实持久化。
3. 所有文档内链与 `.env.example` 环境变量完全一致。

## Verification Commands
```bash
pnpm lint
pnpm -r --if-present typecheck
pnpm test
bash scripts/check-infra.sh
bash scripts/security-check.sh
docker compose build && docker compose up -d --wait
pnpm test:e2e smoke.spec.ts
pnpm test:e2e integration-flows.spec.ts
pnpm test:security
```

## Risks and Assumptions
- 运行 E2E 测试前需重建 `chrome-base`（若无变更可复用）、`api`、`browser-manager` 与 `web` 镜像并重启 Compose 栈。

## Status
`DONE`
