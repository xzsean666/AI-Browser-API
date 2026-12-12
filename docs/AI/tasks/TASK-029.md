# TASK-029

## Objective
配置并执行全仓库静态代码质量检查、安全编码扫描（SAST）与第三方依赖漏洞审计（CVE），修复全部高危/中危发现并建立可重复运行的 `lint` 与 `security:check` 门禁。

## Scope
- 配置根目录 ESLint 安全规范（`eslint.config.mjs`，启用 TypeScript 严格检查与安全规则如禁用 `eval` / 不安全正则 / 硬编码密钥模式）并接入 `pnpm lint`。
- 创建统一安全与静态检查脚本 `scripts/security-check.sh`，执行：
  1. 全工作区 `pnpm lint` 与 `pnpm -r typecheck`；
  2. Python 静态与安全扫描（`ruff check` 与 `bandit -r services/browser-use-worker/app`）；
  3. 依赖漏洞审计（`pnpm audit --audit-level=high` 与 Python `pip-audit`）；
  4. 仓库敏感信息扫描（核查无真实 API Key/私钥/明文口令入库）。
- 修复本次扫描发现的代码规范问题、类型漏洞或高危依赖版本，并确保全套单测与集成测试仍通过。

## Allowed Files
- `eslint.config.mjs`（新建）
- `package.json`（修改，注册 `lint` 与 `security:check` 脚本）
- `scripts/security-check.sh`（新建）
- `services/browser-use-worker/pyproject.toml`（修改，补充 `ruff`/`bandit` 开发检查配置）

> 注：若静态扫描发现具体源码缺陷且涉及修改其他文件，必须先按 `AGENTS.md` 规则更新本任务范围或拆分修复任务后再改动。

## Dependencies
- `TASK-028`

## Inputs and Outputs
- **Inputs**：全部已完成业务服务与测试代码。
- **Outputs**：可自动复跑的静态安全检查与依赖审计流水线，且无未处理高危项。

## Acceptance Criteria
1. `pnpm lint` 与 `pnpm -r typecheck` 零 Error 通过。
2. `bandit` 与 `ruff` 对 Python Worker 扫描无未解决 High/Medium 安全告警。
3. `pnpm audit` 与 `pip-audit` 无 Critical/High 未处理漏洞（若存在上游无补丁的传递依赖，须评估可利用性并显式记录豁免理由）。
4. 修复变更后全量单元测试保持 100% 通过。

## Verification Commands
```bash
pnpm lint
pnpm -r typecheck
bash scripts/security-check.sh
```

## Risks and Assumptions
- 若离线环境无法联网访问 npm/PyPI vulnerability DB，需明确标注在线 `audit` 限制，并使用本地静态规则/锁文件审视作为补充。

## Status
`DONE`
