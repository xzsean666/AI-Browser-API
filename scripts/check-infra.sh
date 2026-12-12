#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="${ROOT_DIR}/docker-compose.yml"

echo "[1/4] Validating docker-compose.yml syntax..."
docker compose --profile '*' -f "${COMPOSE_FILE}" config --quiet

CONFIG_JSON="$(docker compose --profile '*' -f "${COMPOSE_FILE}" config --format json)"

echo "[2/4] Verifying network isolation, forbidden host ports, and docker-socket-proxy permissions..."
node -e '
const cfg = JSON.parse(process.argv[1]);
const networks = cfg.networks || {};
for (const net of ["ai-browser-data", "ai-browser-control"]) {
  if (!networks[net] || networks[net].internal !== true) {
    console.error(`ERROR: Network ${net} must be internal: true`);
    process.exit(1);
  }
}

const forbiddenPorts = new Set(["9222", "5900", "6080", "5432", "2375"]);
for (const [svcName, svc] of Object.entries(cfg.services || {})) {
  for (const p of svc.ports || []) {
    const pub = String(p.published ?? "");
    const tgt = String(p.target ?? "");
    if (forbiddenPorts.has(pub) || forbiddenPorts.has(tgt)) {
      console.error(`ERROR: Forbidden port exposed on service ${svcName}: ${pub}->${tgt}`);
      process.exit(1);
    }
  }
}

const proxy = (cfg.services || {})["docker-socket-proxy"];
if (!proxy) {
  console.error("ERROR: docker-socket-proxy service missing");
  process.exit(1);
}
const env = proxy.environment || {};
for (const forbiddenCap of ["EXEC", "IMAGES", "SWARM", "BUILD", "COMMIT", "SECRETS"]) {
  if (String(env[forbiddenCap] ?? "0") === "1") {
    console.error(`ERROR: docker-socket-proxy must not enable ${forbiddenCap}`);
    process.exit(1);
  }
}
const proxyNets = Object.keys(proxy.networks || {});
if (proxyNets.length !== 1 || proxyNets[0] !== "ai-browser-control") {
  console.error(`ERROR: docker-socket-proxy must only attach to ai-browser-control, got ${proxyNets.join(",")}`);
  process.exit(1);
}

if (cfg.volumes && Object.keys(cfg.volumes).length > 0) {
  console.error(`ERROR: Top-level Docker named volumes must not be used; found: ${Object.keys(cfg.volumes).join(",")}`);
  process.exit(1);
}

for (const svcName of ["api", "browser-manager", "postgres"]) {
  const svc = (cfg.services || {})[svcName];
  const hasBindData = (svc?.volumes || []).some(
    (v) => v.type === "bind" && typeof v.source === "string" && v.source.includes("/data"),
  );
  if (!hasBindData) {
    console.error(`ERROR: Service ${svcName} must bind-mount ./data for project-local persistence`);
    process.exit(1);
  }
}
console.log("Infrastructure checks passed.");
' "${CONFIG_JSON}"
