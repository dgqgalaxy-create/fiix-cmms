#!/bin/bash
# ============================================================
# GTZ CMMS — Volver a la versión anterior (rollback)
# ============================================================
# update.sh guarda, antes de cada actualización:
#   - la imagen Docker que estaba corriendo, como gtz-cmms-app:previous
#   - un respaldo de la base de datos (scripts/backup.sh)
#   - una línea en .deploy/history.log: fecha | commit anterior | commit nuevo | respaldo | resultado
#
# Este script vuelve a esa imagen sin recompilar (tarda segundos) y deja el código en el
# commit anterior. La base de datos NO se toca salvo que pidas --with-db.
#
# Uso:
#   bash ./scripts/rollback.sh                 # vuelve la app a la versión anterior
#   bash ./scripts/rollback.sh --with-db       # además restaura el respaldo previo a la actualización
#   bash ./scripts/rollback.sh --yes           # sin preguntas (lo usa update.sh si la salud falla)
#   bash ./scripts/rollback.sh --status        # solo muestra el historial de despliegues
#
# Notas:
#   - Se arranca con SKIP_DB_PUSH=1: la versión anterior NO intenta cambiar el esquema
#     (las columnas nuevas quedan en la base y la versión anterior simplemente las ignora).
#   - Con --with-db la base vuelve al momento justo antes de la actualización: se pierden los
#     cambios capturados después. Úsalo solo si la actualización dañó datos.
#   - Para volver a la versión nueva: bash ./update.sh
# ============================================================
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${APP_DIR}"
HISTORY="${APP_DIR}/.deploy/history.log"
IMAGE="gtz-cmms-app"

WITH_DB=0
ASSUME_YES=0
for arg in "$@"; do
  case "$arg" in
    --with-db) WITH_DB=1 ;;
    --yes|-y) ASSUME_YES=1 ;;
    --status)
      echo "Historial de despliegues (${HISTORY}):"
      if [ -f "$HISTORY" ]; then tail -n 15 "$HISTORY"; else echo "  (vacío)"; fi
      exit 0
      ;;
    -h|--help) sed -n '2,26p' "$0"; exit 0 ;;
    *) echo "Opción desconocida: $arg (usa --help)" >&2; exit 2 ;;
  esac
done

ok()   { echo "  [OK] $*"; }
info() { echo "  --> $*"; }
die()  { echo "  [ERROR] $*" >&2; exit 1; }

DOCKER_CMD="docker"
COMPOSE_CMD="docker compose"
if ! docker info >/dev/null 2>&1; then
  DOCKER_CMD="sudo docker"
  COMPOSE_CMD="sudo docker compose"
fi

[ -f "$HISTORY" ] || die "No hay historial en ${HISTORY}: no se sabe a qué versión volver."
LAST="$(grep -v '^#' "$HISTORY" | tail -n 1)"
[ -n "$LAST" ] || die "El historial está vacío."
# Formato: fecha | antes | después | respaldo | resultado
PREV_SHA="$(echo "$LAST" | cut -d'|' -f2 | tr -d ' ')"
NEW_SHA="$(echo "$LAST" | cut -d'|' -f3 | tr -d ' ')"
BACKUP_FILE="$(echo "$LAST" | cut -d'|' -f4 | tr -d ' ')"
LAST_RESULT="$(echo "$LAST" | cut -d'|' -f5 | tr -d ' ')"
case "$LAST_RESULT" in
  ROLLBACK*) die "Ya se volvió a la versión anterior (${NEW_SHA}). Para avanzar de nuevo usa: bash ./update.sh" ;;
  CANCELADA*|FALLÓ_BUILD) die "La última actualización no llegó a instalarse (${LAST_RESULT}); la versión en uso ya es la anterior." ;;
esac

${DOCKER_CMD} image inspect "${IMAGE}:previous" >/dev/null 2>&1 \
  || die "No existe la imagen ${IMAGE}:previous (se crea en la siguiente actualización con update.sh)."

echo "=== Rollback GTZ CMMS ==="
echo "  Versión actual:    ${NEW_SHA}"
echo "  Volver a:          ${PREV_SHA}"
if [ "$WITH_DB" -eq 1 ]; then
  [ -n "$BACKUP_FILE" ] && [ "$BACKUP_FILE" != "-" ] && [ -f "$BACKUP_FILE" ] \
    || die "No se encontró el respaldo previo a la actualización (${BACKUP_FILE:-ninguno})."
  echo "  Base de datos:     se restaurará ${BACKUP_FILE}"
  echo "                     (se pierde lo capturado después de la actualización)"
else
  echo "  Base de datos:     sin cambios"
fi
echo

if [ "$ASSUME_YES" -ne 1 ]; then
  read -r -p "Escribe VOLVER para continuar: " CONFIRM
  [ "$CONFIRM" = "VOLVER" ] || { echo "Cancelado."; exit 1; }
fi

# 1. Código: el commit anterior (para que compose/scripts coincidan con la imagen).
if [ -n "$PREV_SHA" ] && git cat-file -e "${PREV_SHA}^{commit}" 2>/dev/null; then
  git reset --hard "$PREV_SHA" >/dev/null
  ok "Código en ${PREV_SHA}"
else
  info "No se encontró el commit ${PREV_SHA}; se deja el código como está."
fi

# 2. Imagen: la anterior pasa a ser la actual (sin compilar).
${DOCKER_CMD} tag "${IMAGE}:latest" "${IMAGE}:failed" 2>/dev/null || true
${DOCKER_CMD} tag "${IMAGE}:previous" "${IMAGE}:latest"
ok "Imagen anterior activada"

# 3. Base de datos (opcional): con la app detenida para que nadie escriba durante la restauración.
if [ "$WITH_DB" -eq 1 ]; then
  ${COMPOSE_CMD} stop app >/dev/null 2>&1 || true
  BACKUP_DIR="$(dirname "$BACKUP_FILE")" bash "${APP_DIR}/scripts/restore.sh" "$BACKUP_FILE" --no-uploads --yes
fi

# 4. Arrancar sin aplicar esquema.
SKIP_DB_PUSH=1 ${COMPOSE_CMD} up -d --no-build app
info "Esperando a que la API responda..."
PORT="$(grep -E '^PORT=' "${APP_DIR}/.env" 2>/dev/null | tail -n1 | cut -d'=' -f2- | tr -d ' "' || true)"
PORT="${PORT:-3000}"
for _ in $(seq 1 30); do
  if [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT}/api/health" 2>/dev/null)" = "200" ]; then
    mkdir -p "$(dirname "$HISTORY")"
    echo "$(date '+%Y-%m-%d %H:%M') | ${NEW_SHA} | ${PREV_SHA} | ${BACKUP_FILE:--} | ROLLBACK$([ "$WITH_DB" -eq 1 ] && echo '+BD')" >> "$HISTORY"
    ok "Versión anterior en línea (${PREV_SHA})."
    echo "  Para reintentar la versión nueva cuando esté corregida: bash ./update.sh"
    exit 0
  fi
  sleep 2
done
die "La versión anterior tampoco respondió. Revisa: ${COMPOSE_CMD} logs app --tail 80"
