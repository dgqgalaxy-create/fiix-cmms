#!/bin/sh
# Prueba de docker/db-guard.sh (protección al arrancar, M-1) contra un PostgreSQL local.
# Uso: PGBASE=postgresql://postgres:clave@localhost:5432 sh scripts/test-db-guard.sh
# Crea y borra bases temporales manvik_guard_*; no toca ninguna otra.
set -u
DIR=$(cd "$(dirname "$0")/.." && pwd)
. "$DIR/docker/db-guard.sh"

BASE="${PGBASE:?Define PGBASE=postgresql://usuario:clave@host:puerto}"
ADMIN="$BASE/postgres"
FAIL=0
pass() { echo "  ok  - $1"; }
fail() { echo "  FALLA - $1"; FAIL=1; }

cleanup() {
  for d in manvik_guard_data manvik_guard_empty manvik_guard_missing; do
    psql -q -X "$ADMIN" -c "DROP DATABASE IF EXISTS $d" >/dev/null 2>&1
  done
}
cleanup
trap cleanup EXIT

psql -q -X "$ADMIN" -c "CREATE DATABASE manvik_guard_empty" >/dev/null
psql -q -X "$ADMIN" -c "CREATE DATABASE manvik_guard_data" >/dev/null
psql -q -X "$BASE/manvik_guard_data" -c 'CREATE TABLE "User"(id int); INSERT INTO "User" VALUES (1),(2);' >/dev/null

[ "$(manvik_db_url_with_name 'postgresql://u:p@db:5432/manvik?sslmode=x' postgres)" = 'postgresql://u:p@db:5432/postgres?sslmode=x' ] \
  && pass "cambia el nombre en la URL" || fail "cambia el nombre en la URL"

out=$(manvik_db_guard "$BASE/manvik_guard_data" 2>/dev/null); rc=$?
[ $rc -eq 0 ] && [ "$out" = "con-datos" ] && pass "base con datos: arranca" || fail "base con datos ($rc, $out)"

err=$(manvik_db_guard "$BASE/manvik_guard_empty" 2>&1 >/dev/null); rc=$?
[ $rc -eq 3 ] && echo "$err" | grep -q "manvik_guard_data (2 usuarios)" \
  && pass "base vacía con otra con datos: se detiene y la nombra" || fail "base vacía ($rc): $err"

err=$(manvik_db_guard "$BASE/manvik_guard_missing" 2>&1 >/dev/null); rc=$?
[ $rc -eq 3 ] && echo "$err" | grep -q "no existe" \
  && pass "base inexistente con otra con datos: se detiene" || fail "base inexistente ($rc): $err"

out=$(MANVIK_ALLOW_NEW_DB=1 manvik_db_guard "$BASE/manvik_guard_missing" 2>/dev/null); rc=$?
[ $rc -eq 0 ] && [ "$out" = "nueva" ] && pass "MANVIK_ALLOW_NEW_DB=1 deja continuar" || fail "permitir base nueva ($rc, $out)"

# Sin otra base con datos: una instalación nueva arranca normal.
psql -q -X "$BASE/manvik_guard_data" -c 'DELETE FROM "User"' >/dev/null
out=$(manvik_db_guard "$BASE/manvik_guard_empty" 2>/dev/null); rc=$?
# (Otras bases del servidor, p. ej. la de desarrollo, pueden tener usuarios: solo se revisa
# que la base con 0 usuarios ya no se mencione.)
err=$(manvik_db_guard "$BASE/manvik_guard_empty" 2>&1 >/dev/null)
echo "$err" | grep -q "manvik_guard_data" && fail "base sin usuarios no cuenta como «con datos»" \
  || pass "base sin usuarios no cuenta como «con datos»"

out=$(manvik_db_guard "postgresql://postgres:mala@localhost:1/x" 2>/dev/null); rc=$?
[ $rc -eq 0 ] && [ "$out" = "desconocido" ] && pass "servidor inaccesible: no interviene" || fail "servidor inaccesible ($rc, $out)"

[ $FAIL -eq 0 ] && echo "Todas las pruebas pasaron." || { echo "Hubo fallas."; exit 1; }
