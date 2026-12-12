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

# supervisord runs as PID 1 manager and drops every child daemon to non-root user `chrome`
exec /usr/bin/supervisord -n -c /etc/supervisor/conf.d/chrome-base.conf
