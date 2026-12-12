# TASK-040

## Objective
在 `services/browser-manager` 落地生产级容器资源保护（内存/CPU/PID 配额、日志轮转与最大并发实例上限）以及受管下载目录（`./data/browsers/<type>/downloads/<id>`）的内部列表、读取与清理接口。

## Scope
- `services/browser-manager/src/docker-client.ts`：`createManagedContainer` 支持设置 `Memory`、`MemorySwap`、`NanoCpus`、`PidsLimit` 及 `LogConfig`（`json-file` 轮转 `max-size`/`max-file`），并支持关闭盲目 `unless-stopped` 自动重启或按需配置 `RestartPolicy`。
- `services/browser-manager/src/chrome-lifecycle.ts`：新增环境变量可配置的 `CHROME_MEMORY_BYTES`（默认 2GB）、`CHROME_CPU_CORES`（默认 2）、`CHROME_PIDS_LIMIT`（默认 512）、`MAX_RUNNING_CHROMES`（默认 20，超出返回 `429/409` 资源上限保护）。
- `services/browser-manager/src/profile-volumes.ts`：新增 `listDownloads`、`readDownloadFile`、`deleteDownloadFile`（严格 `SafeIdentifier` + 路径穿越校验 + 禁止符号链接逃逸）。
- `services/browser-manager/src/routes/chromes.ts`：暴露 `/internal/chromes/:id/downloads`（GET 列表、GET `:filename` 流式读取、DELETE `:filename` 删除）。

## Allowed Files
- `services/browser-manager/src/{docker-client,chrome-lifecycle,profile-volumes}.ts`
- `services/browser-manager/src/routes/chromes.ts`
- `services/browser-manager/test/{docker-client,profile-volumes,chrome-routes}.spec.ts`

## Dependencies
- `TASK-036`

## Inputs and Outputs
- **Inputs**：`browser-manager` 容器编排与受管 `./data` 路径管理。
- **Outputs**：带容器资源配额与下载文件访问能力的浏览器生命周期管理服务。

## Acceptance Criteria
1. 创建 Chrome 容器时 `HostConfig` 显式携带 `Memory`、`NanoCpus`、`PidsLimit` 与日志轮转配置；超过 `MAX_RUNNING_CHROMES` 时拒绝启动/创建新运行实例。
2. Downloads 内部接口严格阻断 `../` 或符号链接逃逸，正常返回文件元数据、内容与删除结果。
3. `browser-manager` 单元测试与类型检查全部通过。

## Verification Commands
```bash
pnpm --filter @ai-browser/browser-manager test
pnpm --filter @ai-browser/browser-manager typecheck
```

## Risks and Assumptions
- 受管容器默认重启策略调整为 `on-failure:3`（或按配置），防止宿主机重启时所有历史容器无序雪崩拉起。

## Status
`DONE`
