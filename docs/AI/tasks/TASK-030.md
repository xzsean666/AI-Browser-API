# TASK-030

## Objective
执行运行时安全穿透验证与全面代码/架构审计，逐项核查全部安全红线、权限边界、密钥脱敏、网络隔离与资源泄漏，输出最终审计报告 `docs/AI/AUDIT_REPORT.md` 作为发布就绪（Go/No-Go）依据。

## Scope
- 编写自动化运行时安全测试 `tests/security/audit.spec.ts` 针对运行中 Compose 栈实测：
  1. **端口暴露检查**：宿主机端口扫描/Compose 解析确认 `9222`（CDP）、`5900`/`6080`（VNC）、`5432`（PG）、`2375`（Docker Proxy）均未暴露到宿主机；
  2. **三层网络隔离检查**：从运行中的 `chrome-*` 容器内部探测 `docker-socket-proxy:2375`、`postgres:5432` 与无令牌访问 `browser-manager`/`playwright-worker`/`browser-use-worker`，验证全部被阻断或返回 `401`；
  3. **API 鉴权与注入边界**：遍历所有非 `@Public()` 路由校验无 Token 返回 `401`；测试 `profileId` / `artifactId` / Web BFF `/api/backend` 的路径穿越 payload 均被 `400/403` 拦截；
  4. **密钥加密与脱敏检查**：写入测试模型 Key 后直接查询 PostgreSQL 验证 `models` 表无明文 Key，且 `GET /api/v1/models` 及容器日志均无明文泄露；
  5. **容器进程持久性检查**：执行任务成功/失败/取消后验证目标 Chrome 主进程 PID 未被误杀。
- 人工+工具逐模块审查代码质量、错误处理与事务完整性，汇总生成 `docs/AI/AUDIT_REPORT.md`（含发现的问题与修复验证记录）。

## Allowed Files
- `tests/security/audit.spec.ts`（新建测试）
- `docs/AI/AUDIT_REPORT.md`（新建）
- `package.json`（修改，补充 `test:security` 脚本）

## Dependencies
- `TASK-029`

## Inputs and Outputs
- **Inputs**：通过静态扫描的完整 Compose 栈、`AGENTS.md` 安全红线清单。
- **Outputs**：可运行的自动化安全验证套件与基于实测结果的 `AUDIT_REPORT.md`。

## Acceptance Criteria
1. `tests/security/audit.spec.ts` 全部安全红线测试用例实测通过。
2. `docs/AI/AUDIT_REPORT.md` 真实记录所有运行命令、检查项结果、遗留风险及修复闭环证据，无未关闭的 P0/P1 安全问题。
3. 确认 V1 系统处于可部署、可使用的发布状态。

## Verification Commands
```bash
pnpm test:security
pnpm -r test
```

## Risks and Assumptions
- 若审计过程中发现高危代码缺陷，需新建修复任务或先完成修复后再重新运行 `tests/security/audit.spec.ts` 并更新审计报告至全绿。

## Status
`DONE`
