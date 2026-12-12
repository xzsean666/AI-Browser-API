# TASK-001

## Objective
初始化 `pnpm` Monorepo 工作区骨架、统一 TypeScript 基础配置、环境变量模板与 `.gitignore` 规则，为后续所有 TypeScript/Python 服务提供极简一致的根工程底座。

## Scope
- 创建根目录 `package.json`（配置工作区脚本 `typecheck`、`test`、`lint` 等汇总入口，不引入无关业务库）。
- 创建 `pnpm-workspace.yaml`（声明 `packages/*` 与 `services/*`）。
- 创建 `tsconfig.base.json`（严格模式、ES2022/NodeNext 基础配置）。
- 创建 `.env.example`（包含 `KVDB_DRIVER=sqlite|postgresql`、`KVDB_URL`、`API_TOKENS`、`INTERNAL_SERVICE_TOKEN`、`WEB_SESSION_SECRET`、`APP_ENCRYPTION_KEY`、Port 等变量模板）。
- 创建 `.gitignore`（忽略 `node_modules`、`dist`、`.env`、`data/`、`*.sqlite*`、`*.log`、Python 虚拟环境及缓存目录）。

## Allowed Files
- `package.json`（新建）
- `pnpm-workspace.yaml`（新建）
- `tsconfig.base.json`（新建）
- `.env.example`（新建）
- `.gitignore`（新建）

## Dependencies
- 无（`ADR-003` 确认采用 `pnpm` workspace + `kvdb-sdk`）。

## Inputs and Outputs
- **Inputs**：`docs/AI/ARCHITECTURE.md` 第 3 节目录规划、`docs/AI/DECISIONS.md` `ADR-003`。
- **Outputs**：可运行的 `pnpm` workspace 根目录配置及完备的 `.env.example`。

## Acceptance Criteria
1. 根目录 `pnpm-workspace.yaml` 正确声明 `packages/*` 与 `services/*`。
2. `pnpm -r list` 与 `tsconfig.base.json` 语法有效、`strict: true`。
3. `.env.example` 覆盖 `KVDB_DRIVER`、`KVDB_URL`、`POSTGRES_*`（可选 PG 驱动）、`API_TOKENS`、`INTERNAL_SERVICE_TOKEN`、`WEB_SESSION_SECRET`、`APP_ENCRYPTION_KEY`、`BROWSER_MANAGER_URL` 等必需变量，不含真实密钥。
4. `.gitignore` 明确排除 `data/`、`*.sqlite*` 与 `.env`。

## Verification Commands
```bash
pnpm -v
node -e "JSON.parse(require('fs').readFileSync('package.json','utf8')); JSON.parse(require('fs').readFileSync('tsconfig.base.json','utf8')); console.log('JSON valid')"
pnpm -r list --depth -1
```

## Risks and Assumptions
- 假设开发机已安装 `pnpm` 与 Node.js（当前环境已确认 `node v24.22.1` 与 `pnpm` 存在）。
- 本任务不创建具体业务服务目录（留待各服务初始化 Task 创建）。

## Status
`DONE`
