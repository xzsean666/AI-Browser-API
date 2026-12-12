#!/usr/bin/env bash
set -euo pipefail

export DISPLAY="${DISPLAY:-:99}"
export SCREEN_WIDTH="${SCREEN_WIDTH:-1440}"
export SCREEN_HEIGHT="${SCREEN_HEIGHT:-900}"
export SCREEN_DEPTH="${SCREEN_DEPTH:-24}"

mkdir -p /data/profile /data/downloads /tmp/.X11-unix
chmod 1777 /tmp /tmp/.X11-unix

# Ensure volume ownership matches chrome user (uid 1000) when Docker mounts a fresh Named Volume
if [ "$(id -u)" = "0" ]; then
  chown -R chrome:chrome /data/profile /data/downloads /var/log/supervisor /var/run/supervisor
fi

# Fallback symlink so default ~/Downloads also lands in mounted /data/downloads
if [ -d /home/chrome ]; then
  rm -rf /home/chrome/Downloads
  ln -s /data/downloads /home/chrome/Downloads
  chown -h chrome:chrome /home/chrome/Downloads || true
fi

# Clean up stale Chromium singleton locks from previous ungraceful exits (ADR-009)
rm -f /data/profile/SingletonLock /data/profile/SingletonSocket /data/profile/SingletonCookie
rm -f /tmp/.X99-lock /tmp/.X11-unix/X99

# Configure Chromium managed proxy policy only when CHROME_PROXY is provided
PROXY_POLICY_FILE="/etc/chromium/policies/managed/ai-browser-proxy.json"
if [ -n "${CHROME_PROXY:-}" ]; then
  export CHROME_PROXY
  export CHROME_PROXY_BYPASS="${CHROME_PROXY_BYPASS:-localhost,127.0.0.1,::1}"
  python3 - <<'PY'
import json, os
policy = {
    "ProxyMode": "fixed_servers",
    "ProxyServer": os.environ["CHROME_PROXY"].strip(),
    "ProxyBypassList": os.environ.get("CHROME_PROXY_BYPASS", "localhost,127.0.0.1,::1").strip(),
}
with open("/etc/chromium/policies/managed/ai-browser-proxy.json", "w", encoding="utf-8") as fh:
    json.dump(policy, fh, indent=2)
PY
  chmod 644 "${PROXY_POLICY_FILE}"
else
  rm -f "${PROXY_POLICY_FILE}"
fi

# supervisord runs as PID 1 manager and drops every child daemon to non-root user `chrome`
exec /usr/bin/supervisord -n -c /etc/supervisor/conf.d/chrome-base.conf
