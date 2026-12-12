#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

echo "[1/5] Running workspace ESLint..."
pnpm lint

echo "[2/5] Running workspace TypeScript checks..."
pnpm -r --if-present typecheck

echo "[3/5] Running Python Ruff & Bandit checks..."
PY_VENV="${ROOT_DIR}/services/browser-use-worker/.venv/bin"
if [ -x "${PY_VENV}/ruff" ]; then
  "${PY_VENV}/ruff" check services/browser-use-worker/app services/browser-use-worker/tests
else
  echo "WARN: ruff not found in ${PY_VENV}"
fi
if [ -x "${PY_VENV}/bandit" ]; then
  "${PY_VENV}/bandit" -r services/browser-use-worker/app -c services/browser-use-worker/pyproject.toml
else
  echo "WARN: bandit not found in ${PY_VENV}"
fi

echo "[4/5] Scanning repository for hardcoded real secrets..."
if grep -rnE '(sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|-----BEGIN (RSA|EC|OPENSSH) PRIVATE KEY-----)' \
  --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=.venv --exclude-dir=.git --exclude-dir=dist \
  --exclude='*.spec.ts' --exclude='test_*.py' \
  packages services browser config scripts; then
  echo "ERROR: Potential hardcoded secret detected!" >&2
  exit 1
fi
echo "No hardcoded secrets found."

echo "[5/5] Dependency vulnerability audit (best-effort online, fallback lockfile check)..."
pnpm audit --audit-level=high || echo "WARN: pnpm audit exited non-zero (check offline/upstream advisory details)"
if [ -x "${PY_VENV}/pip-audit" ]; then
  "${PY_VENV}/pip-audit" || echo "WARN: pip-audit exited non-zero (check offline/upstream advisory details)"
fi

echo "Security check pipeline completed."
