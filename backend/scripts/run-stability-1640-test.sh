#!/usr/bin/env bash
# TEST_DATABASE_ADMIN_URL debe apuntar explícitamente a una instancia de pruebas.
set -euo pipefail
cd "$(dirname "$0")/.."
# Sin TEST_DATABASE_ADMIN_URL se deriva del DATABASE_URL de backend/.env (igual que las
# demás pruebas de integración): mismo servidor, base de mantenimiento «postgres».
if [ -z "${TEST_DATABASE_ADMIN_URL:-}" ]; then
  if [ -f .env ]; then
    set -a
    # shellcheck disable=SC1091
    source .env
    set +a
  fi
  BASE="${DATABASE_URL%%\?*}"
  case "$BASE" in
    */fiix_cmms) ;;
    *) echo "Define TEST_DATABASE_ADMIN_URL (…/postgres) o un DATABASE_URL …/fiix_cmms en backend/.env" >&2; exit 2 ;;
  esac
  TEST_DATABASE_ADMIN_URL="${BASE%/fiix_cmms}/postgres"
  if ! psql "$TEST_DATABASE_ADMIN_URL" -q -c 'SELECT 1' >/dev/null 2>&1; then
    HOSTPORT="${BASE#*@}"; HOSTPORT="${HOSTPORT%%/*}"
    TEST_DATABASE_ADMIN_URL="postgresql://$(whoami)@${HOSTPORT}/postgres"
  fi
fi
case "$TEST_DATABASE_ADMIN_URL" in */postgres) ;; *) echo 'La URL de prueba debe terminar en /postgres'; exit 2;; esac
test_db="fiix_cmms_test_stability_$$"
cleanup() { psql "$TEST_DATABASE_ADMIN_URL" -q -c "DROP DATABASE IF EXISTS \"$test_db\" WITH (FORCE)" >/dev/null 2>&1 || true; }
trap cleanup EXIT
psql "$TEST_DATABASE_ADMIN_URL" -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE \"$test_db\""
export DATABASE_URL="${TEST_DATABASE_ADMIN_URL%/postgres}/$test_db"
export NODE_ENV=test
export JWT_SECRET=isolated-stability-test-only
node node_modules/prisma/build/index.js db push --url "$DATABASE_URL"
node node_modules/ts-node/dist/bin.js --transpile-only -P tests/tsconfig.json tests/stability1640.integration.ts
