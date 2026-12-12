# TASK-007

## Objective
构建 `browser/chrome-base` Docker 镜像，在单一持久化浏览器容器中集成 Chromium、`Xvfb`、轻量窗口管理器（`openbox`）、`x11vnc`、`websockify/noVNC` 以及内部 `socat` CDP 转发通道。

## Scope
- 编写 `browser/chrome-base/Dockerfile`（安装 Chromium/Google Chrome、Xvfb、openbox、x11vnc、novnc、websockify、socat、supervisor、字体与中文支持）。
- 编写 `supervisord.conf` 管理 Xvfb、openbox、Chrome（指定 `--user-data-dir=/data/profile`、`--remote-debugging-port=9222`、`--download-dir` 等）、x11vnc、websockify（端口 `6080`）与 socat CDP 转发。
- 编写 `entrypoint.sh` 初始化 `/data/profile`、`/data/downloads` 权限与显示分辨率参数，并在启动 `supervisord` 前安全清理异常退出遗留的 `SingletonLock`、`SingletonSocket`、`SingletonCookie` 锁文件。
- 编写 `healthcheck.sh` 同时探测 CDP `/json/version` 与 VNC/websockify 存活状态。

## Allowed Files
- `browser/chrome-base/Dockerfile`（新建）
- `browser/chrome-base/entrypoint.sh`（新建）
- `browser/chrome-base/supervisord.conf`（新建）
- `browser/chrome-base/healthcheck.sh`（新建）
- `browser/chrome-base/README.md`（新建）

## Dependencies
- `TASK-003`

## Inputs and Outputs
- **Inputs**：`docs/AI/ARCHITECTURE.md` 第 4.1 节与 `ADR-009`。
- **Outputs**：本地可构建的 `ai-browser/chrome-base:dev` Docker 镜像。

## Acceptance Criteria
1. `docker build` 成功产出 `ai-browser/chrome-base:dev` 镜像。
2. 容器启动后，在内部网络视角可访问 `http://<container>:9222/json/version` 获取 `webSocketDebuggerUrl`，且不拒绝 Docker 服务名 Host header。
3. `6080` 端口提供可用的 noVNC/websockify 服务，画面包含真实 Chrome 窗口。
4. 挂入持久卷 `/data/profile` 后重启容器，测试写入的 Cookie/LocalStorage 依然保留。

## Verification Commands
```bash
docker build -t ai-browser/chrome-base:dev browser/chrome-base
# 若本地允许启动测试容器，运行一次性只读内部健康验证（不映射 9222 到 0.0.0.0）
docker run --rm -d --name chrome-base-smoke --shm-size=1g ai-browser/chrome-base:dev && sleep 5 && docker exec chrome-base-smoke /usr/local/bin/healthcheck.sh && docker stop chrome-base-smoke
```

## Risks and Assumptions
- Chrome 在容器中运行需配置合理的 `--shm-size=2g` 及沙箱兼容（优先使用定制 seccomp 或记录容器运行权限假设）。
- 若宿主机网络受限无法 apt 下载软件，需报告镜像构建环境阻塞。

## Status
`DONE`
