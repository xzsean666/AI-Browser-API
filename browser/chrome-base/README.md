# ai-browser/chrome-base

Persistent containerized Chromium base image with `Xvfb`, `openbox`, `x11vnc`, `noVNC/websockify`, and an internal CDP Host-rewriting relay (`9222 -> 127.0.0.1:9223`).

## Security & Persistence Guarantees

- **Profile Persistence**: Browser profile lives in `/data/profile` (bind-mounted from `./data/browsers/chrome/profiles/<profileId>`) and downloads in `/data/downloads` (bind-mounted from `./data/browsers/chrome/downloads/<chromeId>`).
- **Crash-Safe Lock Cleanup**: `entrypoint.sh` clears stale `SingletonLock`, `SingletonSocket`, and `SingletonCookie` files before starting `supervisord`.
- **Network Isolation**: Never expose ports `9222`, `5900`, or `6080` to host/public interfaces. Attach containers only to `ai-browser-browsers`.
- **Internal CDP Host Rewrite**: The relay listens on `0.0.0.0:9222` and rewrites `Host` to `127.0.0.1:9223` while rewriting `webSocketDebuggerUrl` back to the caller's Docker service hostname.
