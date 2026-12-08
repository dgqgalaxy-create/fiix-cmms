#!/usr/bin/env bash
# Prueba de integración AISLADA: sesión en cookie httpOnly, CSRF, cierre de sesiones
# (token_version), bitácora de inicios de sesión y aviso por intentos fallidos.
# Arranca el servidor REAL contra una base temporal fiix_cmms_test_session y la borra al terminar.
# NUNCA toca la base operativa.
set -euo pipefail
cd "$(dirname "$0")/.." # backend/

set -a
# shellcheck disable=SC1091
source .env
set +a

TEST_DB="fiix_cmms_test_session"
PORT="${SESSION_TEST_PORT:-3198}"
BASE="${DATABASE_URL%%\?*}"
case "$BASE" in
  */fiix_cmms | */fiix_cmms/*) ;;
  *)
    echo "DATABASE_URL inesperada (${BASE}); abortando sin tocar nada." >&2
    exit 1
    ;;
esac
ADMIN_URL="${BASE%/fiix_cmms}/postgres"
TEST_URL="${BASE%/fiix_cmms}/${TEST_DB}?schema=public"

if ! psql "$ADMIN_URL" -q -c 'SELECT 1' >/dev/null 2>&1; then
  LOCAL_USER="$(whoami)"
  HOSTPORT="${BASE#*@}"
  HOSTPORT="${HOSTPORT%%/*}"
  ADMIN_URL="postgresql://${LOCAL_USER}@${HOSTPORT}/postgres"
  TEST_URL="postgresql://${LOCAL_USER}@${HOSTPORT}/${TEST_DB}?schema=public"
fi

export DATABASE_URL="$TEST_URL"
export PORT="$PORT"
export JWT_SECRET="session-test-secret-0123456789abcdef"
LOG="$(mktemp -t fiix_session_srv.XXXXXX)"

SRV_PID=""
cleanup() {
  if [ -n "${SRV_PID}" ]; then kill "${SRV_PID}" 2>/dev/null || true; wait "${SRV_PID}" 2>/dev/null || true; fi
  psql "$ADMIN_URL" -q -c "DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)" >/dev/null 2>&1 || true
  rm -f "$LOG"
}
trap cleanup EXIT

psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -q \
  -c "DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)" \
  -c "CREATE DATABASE ${TEST_DB}"
npx prisma db push --url "$TEST_URL" >/dev/null 2>&1
echo ">> Base temporal creada: ${TEST_DB}"

if curl -s -o /dev/null "http://127.0.0.1:${PORT}/api/health" 2>/dev/null; then
  echo "ERROR: el puerto ${PORT} ya está ocupado (¿servidor de una prueba anterior?). Usa SESSION_TEST_PORT." >&2
  exit 1
fi
# node directo (no npx): así SRV_PID es el propio servidor y la limpieza lo detiene de verdad.
node node_modules/ts-node/dist/bin.js --transpile-only src/index.ts > "$LOG" 2>&1 &
SRV_PID=$!
ok=0
for _ in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then ok=1; break; fi
  sleep 1
done
if [ "${ok}" != "1" ]; then
  echo "ERROR: el servidor no arrancó. Log:" >&2
  tail -30 "$LOG" >&2
  exit 1
fi

if ! SESSION_TEST_BASE="http://127.0.0.1:${PORT}" npx ts-node --transpile-only tests/sessionSecurity.integration.ts; then
  echo "---- log del servidor ----" >&2
  tail -40 "$LOG" >&2
  exit 1
fi
