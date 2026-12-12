# TASK-008

## Objective
初始化 `services/browser-manager`（Fastify + TypeScript）服务骨架，实现受限 `docker-socket-proxy` 客户端封装、受管 Docker Named Volume 管理与 `X-Internal-Token` 服务间鉴权。

## Scope
- 初始化 `services/browser-manager/package.json` 与 `tsconfig.json`（引入 `fastify`、`dockerode`、`@ai-browser/contracts`）。
- 实现 `docker-client.ts`，通过 `DOCKER_HOST` 连接 `docker-socket-proxy`，强制所有容器与 Named Volume 操作限定在标签 `ai-browser.managed=true`。
- 实现 `profile-volumes.ts`，负责校验 `profileId` 合法性（防注入/命名规范）、创建/检查/删除 Docker Named Volume（`ai-browser-profile-<profileId>`），并校验目标 Profile 无运行中容器占用（与 `chrome-base` `entrypoint.sh` 协同确保无双开损坏）。
- 创建 `server.ts` 提供 `GET /health`、强制 `X-Internal-Token` 校验钩子与统一错误处理，并编写单元测试。

## Allowed Files
- `services/browser-manager/package.json`（新建）
- `services/browser-manager/tsconfig.json`（新建）
- `services/browser-manager/src/docker-client.ts`（新建）
- `services/browser-manager/src/profile-volumes.ts`（新建）
- `services/browser-manager/src/server.ts`（新建）
- `services/browser-manager/test/profile-volumes.spec.ts`（新建测试）
- `services/browser-manager/test/docker-client.spec.ts`（新建测试）

## Dependencies
- `TASK-001`
- `TASK-003`
- `TASK-007`

## Inputs and Outputs
- **Inputs**：`packages/contracts`、`ADR-002`、`ADR-009`。
- **Outputs**：具备容器标签隔离保护与安全文件锁清理能力的基础管理服务。

## Acceptance Criteria
1. `profile-volumes.ts` 严格校验 `profileId` 仅允许安全标识符字符，防止异常命名或碰撞。
2. 删除 Profile 卷前必须确认无任何运行或停止的受管容器正在引用该卷。
3. `docker-client.ts` 所有查询和过滤逻辑均附带 `label=ai-browser.managed=true`，绝不操作非受管容器或卷。
4. 除 `GET /health` 外，请求缺失或错误的 `X-Internal-Token` 返回 `401`。
5. 单元测试与 TypeScript 检查全部通过。

## Verification Commands
```bash
pnpm install
pnpm --filter @ai-browser/browser-manager typecheck
pnpm --filter @ai-browser/browser-manager test
```

## Risks and Assumptions
- `browser-manager` 仅运行在内部 Docker 网络，通过内部服务端口接收来自 `services/api` 的请求（可附加共享内部秘钥校验）。

## Status
`DONE`
