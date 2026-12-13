#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="${ROOT_DIR}/docker-compose.yml"
ENV_FILE="${ROOT_DIR}/.env"

GIT_PULL=false
SKIP_CHROME_BASE=false
SKIP_CHECKS=false
NO_CACHE=false
DRY_RUN=false

usage() {
  cat <<'EOF'
Usage: bash scripts/deploy.sh [options]

Rebuild and deploy AI Browser API using local .env and docker-compose.yml.

Options:
  --git-pull         Run 'git pull --ff-only' before building
  --skip-chrome-base Skip rebuilding the browser/chrome-base image
  --skip-checks      Skip running scripts/check-infra.sh
  --no-cache         Pass --no-cache to docker build and docker compose build
  --dry-run          Print planned commands without modifying containers
  -h, --help         Show this help message
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --git-pull)
      GIT_PULL=true
      ;;
    --skip-chrome-base)
      SKIP_CHROME_BASE=true
      ;;
    --skip-checks)
      SKIP_CHECKS=true
      ;;
    --no-cache)
      NO_CACHE=true
      ;;
    --dry-run)
      DRY_RUN=true
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
  shift
done

read_env_value() {
  local key="$1"
  local default_val="${2:-}"
  if [ -n "${!key:-}" ]; then
    printf '%s' "${!key}"
    return 0
  fi
  if [ ! -f "${ENV_FILE}" ]; then
    printf '%s' "${default_val}"
    return 0
  fi
  local line
  line="$(grep -E "^[[:space:]]*${key}=" "${ENV_FILE}" | tail -n 1 || true)"
  if [ -z "${line}" ]; then
    printf '%s' "${default_val}"
    return 0
  fi
  local val="${line#*=}"
  val="${val%$'\r'}"
  if [[ "${val}" =~ ^\"(.*)\"$ ]]; then
    val="${BASH_REMATCH[1]}"
  elif [[ "${val}" =~ ^\'(.*)\'$ ]]; then
    val="${BASH_REMATCH[1]}"
  fi
  if [ -n "${val}" ]; then
    printf '%s' "${val}"
  else
    printf '%s' "${default_val}"
  fi
}

run_cmd() {
  if [ "${DRY_RUN}" = "true" ]; then
    printf '[dry-run]'
    printf ' %q' "$@"
    printf '\n'
    return 0
  fi
  "$@"
}

resolve_docker_bridge_gateway() {
  local gw
  gw="$(docker network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}' 2>/dev/null || true)"
  if [ -n "${gw}" ] && [ "${gw}" != "<no value>" ]; then
    printf '%s' "${gw}"
  else
    printf '172.17.0.1'
  fi
}

rewrite_proxy_for_docker_build() {
  local proxy_url="$1"
  local gateway="$2"
  if [ -z "${proxy_url}" ]; then
    return 0
  fi
  printf '%s' "${proxy_url}" | sed -E 's#(://)([^/@]+@)?(127\.0\.0\.1|localhost|host\.docker\.internal)([:/]|$)#\1\2'"${gateway}"'\4#'
}

mask_proxy_url() {
  printf '%s' "$1" | sed -E 's#(://)[^/@]+@#\1***@#'
}

cd "${ROOT_DIR}"

echo "[1/5] Checking prerequisites and infrastructure..."
command -v docker >/dev/null 2>&1 || {
  echo "ERROR: docker is not installed or not in PATH." >&2
  exit 1
}
docker compose version >/dev/null 2>&1 || {
  echo "ERROR: docker compose plugin is not available." >&2
  exit 1
}
if [ ! -f "${ENV_FILE}" ]; then
  echo "ERROR: Missing ${ENV_FILE}. Copy .env.example to .env and configure strong secrets first." >&2
  exit 1
fi

KVDB_DRIVER="$(read_env_value KVDB_DRIVER sqlite)"
API_PORT="$(read_env_value API_PORT 3001)"
WEB_PORT="$(read_env_value WEB_PORT 3000)"
CHROME_BASE_IMAGE="$(read_env_value CHROME_BASE_IMAGE ai-browser/chrome-base:dev)"
BUILD_HTTP_PROXY="$(read_env_value BUILD_HTTP_PROXY "")"
BUILD_HTTPS_PROXY="$(read_env_value BUILD_HTTPS_PROXY "")"
BUILD_NO_PROXY="$(read_env_value BUILD_NO_PROXY "localhost,127.0.0.1")"
API_TOKENS="$(read_env_value API_TOKENS "")"

DOCKER_BRIDGE_GW="$(resolve_docker_bridge_gateway)"
if [ -z "${BUILD_HTTP_PROXY}" ]; then
  BUILD_HTTP_PROXY="${HTTP_PROXY:-${http_proxy:-}}"
fi
if [ -z "${BUILD_HTTPS_PROXY}" ]; then
  BUILD_HTTPS_PROXY="${HTTPS_PROXY:-${https_proxy:-}}"
fi
if [ -z "${BUILD_HTTP_PROXY}" ] && [ -z "${BUILD_HTTPS_PROXY}" ]; then
  FALLBACK_CHROME_PROXY="$(read_env_value CHROME_PROXY "")"
  if [[ "${FALLBACK_CHROME_PROXY}" =~ ^https?:// ]]; then
    BUILD_HTTP_PROXY="${FALLBACK_CHROME_PROXY}"
    BUILD_HTTPS_PROXY="${FALLBACK_CHROME_PROXY}"
  fi
fi

BUILD_HTTP_PROXY="$(rewrite_proxy_for_docker_build "${BUILD_HTTP_PROXY}" "${DOCKER_BRIDGE_GW}")"
BUILD_HTTPS_PROXY="$(rewrite_proxy_for_docker_build "${BUILD_HTTPS_PROXY}" "${DOCKER_BRIDGE_GW}")"
export BUILD_HTTP_PROXY BUILD_HTTPS_PROXY BUILD_NO_PROXY

if [ -n "${BUILD_HTTP_PROXY}" ] || [ -n "${BUILD_HTTPS_PROXY}" ]; then
  echo "Using Docker build proxy (HTTP=$(mask_proxy_url "${BUILD_HTTP_PROXY:-none}"), HTTPS=$(mask_proxy_url "${BUILD_HTTPS_PROXY:-none}"))."
fi

COMPOSE_ARGS=()
if [ "${KVDB_DRIVER}" = "postgresql" ]; then
  COMPOSE_ARGS+=(--profile postgres)
fi
COMPOSE_ARGS+=(-f "${COMPOSE_FILE}")

if [ "${SKIP_CHECKS}" = "false" ]; then
  if [ "${DRY_RUN}" = "true" ]; then
    echo "[dry-run] bash ${ROOT_DIR}/scripts/check-infra.sh"
  else
    bash "${ROOT_DIR}/scripts/check-infra.sh"
  fi
else
  echo "Skipping infrastructure check (--skip-checks)."
fi

echo "[2/5] Source code update..."
if [ "${GIT_PULL}" = "true" ]; then
  run_cmd git pull --ff-only
else
  echo "Using current workspace files (pass --git-pull to pull from remote)."
fi

echo "[3/5] Building Chrome base image (${CHROME_BASE_IMAGE})..."
if [ "${SKIP_CHROME_BASE}" = "false" ]; then
  CHROME_BUILD_ARGS=()
  if [ -n "${BUILD_HTTP_PROXY}" ]; then
    CHROME_BUILD_ARGS+=(--build-arg "HTTP_PROXY=${BUILD_HTTP_PROXY}")
  fi
  if [ -n "${BUILD_HTTPS_PROXY}" ]; then
    CHROME_BUILD_ARGS+=(--build-arg "HTTPS_PROXY=${BUILD_HTTPS_PROXY}")
  fi
  if [ -n "${BUILD_NO_PROXY}" ]; then
    CHROME_BUILD_ARGS+=(--build-arg "NO_PROXY=${BUILD_NO_PROXY}")
  fi
  if [ "${NO_CACHE}" = "true" ]; then
    CHROME_BUILD_ARGS+=(--no-cache)
  fi
  run_cmd docker build "${CHROME_BUILD_ARGS[@]}" -t "${CHROME_BASE_IMAGE}" "${ROOT_DIR}/browser/chrome-base"
else
  echo "Skipping Chrome base image build (--skip-chrome-base)."
fi

echo "[4/5] Building and starting Docker Compose services (driver=${KVDB_DRIVER})..."
COMPOSE_BUILD_ARGS=(build)
if [ "${NO_CACHE}" = "true" ]; then
  COMPOSE_BUILD_ARGS+=(--no-cache)
fi
run_cmd docker compose "${COMPOSE_ARGS[@]}" "${COMPOSE_BUILD_ARGS[@]}"
run_cmd docker compose "${COMPOSE_ARGS[@]}" up -d --wait --remove-orphans

echo "[5/5] Verifying deployment..."
if [ "${DRY_RUN}" = "true" ]; then
  echo "[dry-run] docker compose ${COMPOSE_ARGS[*]} ps"
  echo "[dry-run] curl -fsS http://127.0.0.1:${API_PORT}/api/v1/health"
  echo "[dry-run] curl -fsS -o /dev/null http://127.0.0.1:${WEB_PORT}/login"
  echo "Dry-run completed."
  exit 0
fi

docker compose "${COMPOSE_ARGS[@]}" ps

if command -v curl >/dev/null 2>&1; then
  check_url() {
    local url="$1"
    local attempts=10
    local i
    for i in $(seq 1 "${attempts}"); do
      if curl --noproxy 127.0.0.1,localhost -fsS "$url" >/dev/null 2>&1; then
        return 0
      fi
      sleep 1
    done
    return 1
  }

  if ! check_url "http://127.0.0.1:${API_PORT}/api/v1/health"; then
    echo "ERROR: API health check failed at http://127.0.0.1:${API_PORT}/api/v1/health" >&2
    exit 1
  fi
  HEALTH_JSON="$(curl --noproxy 127.0.0.1,localhost -fsS "http://127.0.0.1:${API_PORT}/api/v1/health")"
  echo "API health OK: ${HEALTH_JSON}"

  if ! check_url "http://127.0.0.1:${WEB_PORT}/login"; then
    echo "ERROR: Web console check failed at http://127.0.0.1:${WEB_PORT}/login" >&2
    exit 1
  fi
  echo "Web console OK: http://127.0.0.1:${WEB_PORT}/login"

  FIRST_TOKEN="${API_TOKENS%%,*}"
  FIRST_TOKEN="${FIRST_TOKEN#"${FIRST_TOKEN%%[![:space:]]*}"}"
  FIRST_TOKEN="${FIRST_TOKEN%"${FIRST_TOKEN##*[![:space:]]}"}"
  if [ -n "${FIRST_TOKEN}" ] && [ "${FIRST_TOKEN}" != "replace-with-strong-api-token" ]; then
    AUTH_JSON="$(curl --noproxy 127.0.0.1,localhost -fsS -H "Authorization: Bearer ${FIRST_TOKEN}" "http://127.0.0.1:${API_PORT}/api/v1/auth/verify")"
    echo "API auth verify OK: ${AUTH_JSON}"
    ENGINES_JSON="$(curl --noproxy 127.0.0.1,localhost -fsS -H "Authorization: Bearer ${FIRST_TOKEN}" "http://127.0.0.1:${API_PORT}/api/v1/engines")"
    echo "Engines status: ${ENGINES_JSON}"
  fi
else
  echo "WARN: curl not found, skipping HTTP health checks."
fi

MANAGED_CHROMES="$(docker ps -a --filter "label=ai-browser.managed=true" --format "{{.Names}} ({{.Status}})" || true)"
if [ -n "${MANAGED_CHROMES}" ]; then
  echo "Existing managed Chrome containers (preserved across deploy):"
  echo "${MANAGED_CHROMES}"
  if [ "${SKIP_CHROME_BASE}" = "false" ]; then
    echo "Note: Existing Chrome containers keep their previous base image until recreated/restarted via Web UI or API."
  fi
fi

echo "Deployment completed successfully."
echo "Web UI: http://127.0.0.1:${WEB_PORT} | API: http://127.0.0.1:${API_PORT}/api/v1/health"
