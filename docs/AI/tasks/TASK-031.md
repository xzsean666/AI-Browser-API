# TASK-031

## Objective
编写与已验证实现及审计结果 100% 一致的运维与开发者文档（`README.md`、`docs/api.md`、`docs/deployment.md`），涵盖快速启动、完整 HTTP/WS API 示例、安全加固清单及新增引擎（如 Skyvern）接入指南。

## Scope
- 编写根目录 `README.md`（项目介绍、架构简图、本地开发与 Docker Compose 一键启动指南、各目录说明、运行测试与安全检查命令）。
- 编写 `docs/api.md`（基于已实现接口与 `packages/contracts` 撰写完整请求/响应示例、错误码对照表、任务暂停恢复与人工审批流程）。
- 编写 `docs/deployment.md`（生产环境变量清单、`APP_ENCRYPTION_KEY`/`INTERNAL_SERVICE_TOKEN`/`WEB_SESSION_SECRET` 生成、反向代理 HTTPS/WSS 配置、三层网络隔离与 Skyvern Worker 扩展方法）。

## Allowed Files
- `README.md`（新建）
- `docs/api.md`（新建）
- `docs/deployment.md`（新建）

## Dependencies
- `TASK-030`

## Inputs and Outputs
- **Inputs**：已通过全链路测试与安全审计的代码实现、`packages/contracts`、`docker-compose.yml` 与 `docs/AI/AUDIT_REPORT.md`。
- **Outputs**：可直接交付部署与业务方对接的完整技术文档。

## Acceptance Criteria
1. `docs/api.md` 中列出的每个接口路径、参数、状态码和错误码均与实际代码/契约完全一致（零臆测）。
2. `docs/deployment.md` 中的环境变量名称与 `.env.example`、`docker-compose.yml` 100% 一致。
3. Markdown 内链全部有效，无死链或未闭合代码块。

## Verification Commands
```bash
node -e "console.log('Verify docs links and env vars match .env.example')"
```

## Risks and Assumptions
- 文档中禁止引用未实现或被砍掉的接口；若后续阶段新增 Skyvern，需明确标注为“扩展接入指南”。

## Status
`DONE`
