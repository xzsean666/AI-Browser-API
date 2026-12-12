#!/usr/bin/env bash
set -euo pipefail

# Verify internal CDP endpoint and noVNC websockify endpoint
curl -fsS --max-time 3 http://127.0.0.1:9222/json/version >/dev/null
curl -fsS --max-time 3 http://127.0.0.1:6080/ >/dev/null
