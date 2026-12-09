#!/bin/bash
# ============================================================
# Manvik — Restaurar un respaldo (compatible con Docker)
# ============================================================
# Restaura un dump de PostgreSQL y opcionalmente los archivos subidos (uploads).
# ADVERTENCIA: Sobrescribe la base de datos actual.
# ============================================================
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/lib-db.sh
source "${APP_DIR}/scripts/lib-db.sh"
DB_NAME="$(app_db_name)"
BACKUP_DIR="${BACKUP_DIR:-$HOME/manvik-backups}"
RESTORE_UPLOADS=1
ASSUME_YES=0
FILE=""

for arg in "$@"; do
  case "$arg" in
    --no-uploads) RESTORE_UPLOADS=0 ;;
    --yes) ASSUME_YES=1 ;;
    -h|--help)
      echo "Uso: $0 <manvik_AAAAMMDD_HHMM.sql.gz> [--no-uploads] [--yes]"
      echo "  --yes  no pide escribir RESTAURAR (lo usa rollback.sh --with-db)"
      exit 0
      ;;
    *)
      if [ -z "$FILE" ]; then FILE="$arg"; else
        echo "Argumento desconocido: $arg" >&2
        exit 1
      fi
      ;;
  esac
done

if [ -z "$FILE" ]; then
  echo "Uso: $0 <manvik_AAAAMMDD_HHMM.sql.gz> [--no-uploads]"
  echo "Respaldos en ${BACKUP_DIR}:"
  ls -1t "${BACKUP_DIR}"/*_[0-9]*_[0-9]*.sql.gz 2>/dev/null || echo "  (ninguno)"
  exit 1
fi

BASE="$(basename "$FILE")"
if [[ ! "$BASE" =~ ^[a-z]+_[0-9]{8}_[0-9]{4}\.sql\.gz$ ]]; then
  echo "Nombre inválido: $BASE (esperado manvik_AAAAMMDD_HHMM.sql.gz)" >&2
  exit 1
fi

SQL_PATH="${BACKUP_DIR}/${BASE}"
if [ ! -f "$SQL_PATH" ]; then
  if [ -f "$FILE" ]; then
    SQL_PATH="$FILE"
  else
    echo "No se encontró ${SQL_PATH}" >&2
    exit 1
  fi
fi

# Detectar Docker Compose
COMPOSE_CMD=""
if docker compose version >/dev/null 2>&1; then
  COMPOSE_CMD="docker compose"
elif sudo docker compose version >/dev/null 2>&1; then
  COMPOSE_CMD="sudo docker compose"
fi

IS_DOCKER_RUNNING=0
if [ -n "$COMPOSE_CMD" ]; then
  if (cd "$APP_DIR" && $COMPOSE_CMD ps --services 2>/dev/null | grep -qw "db"); then
    IS_DOCKER_RUNNING=1
  fi
fi

echo "=== Restaurar Manvik ==="
echo "Archivo: ${SQL_PATH}"
echo "Modo:    $([ "$IS_DOCKER_RUNNING" -eq 1 ] && echo "Contenedor Docker (servicio db)" || echo "Local / Host")"
echo ""
echo "ADVERTENCIA: Esto sobrescribirá completamente los datos actuales de la base de datos."
if [ "$ASSUME_YES" -eq 1 ]; then
  CONFIRM="RESTAURAR"
else
  read -r -p "Escribe RESTAURAR para continuar: " CONFIRM
fi
if [ "$CONFIRM" != "RESTAURAR" ]; then
  echo "Operación cancelada."
  exit 1
fi

echo "Restaurando base de datos (en una sola transacción: si algo falla, la base queda como estaba)..."
GZ_SIZE="$(wc -c < "${SQL_PATH}")"
if [ "${GZ_SIZE}" -lt 64 ]; then
  echo "El archivo está vacío (${GZ_SIZE} bytes); no se restauró nada." >&2
  exit 1
fi

SQL_PREPARE="DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO public; GRANT ALL ON SCHEMA public TO CURRENT_USER;"

if [ "$IS_DOCKER_RUNNING" -eq 1 ]; then
  {
    echo "$SQL_PREPARE"
    gunzip -c "${SQL_PATH}" | sed '/^SET transaction_timeout = 0;$/d'
  } | (cd "$APP_DIR" && $COMPOSE_CMD exec -T db psql -U postgres -d "${DB_NAME}" -q -v ON_ERROR_STOP=1 --single-transaction)
else
  if ! command -v psql >/dev/null 2>&1; then
    echo "psql no está instalado en el host ni hay contenedor Docker activo." >&2
    exit 1
  fi
  if [ -z "${DATABASE_URL:-}" ]; then
    if [ -f "${APP_DIR}/backend/.env" ]; then
      DATABASE_URL="$(grep -E '^DATABASE_URL=' "${APP_DIR}/backend/.env" | tail -n 1 | cut -d '=' -f2- | tr -d '"')"
    fi
  fi
  DATABASE_URL="${DATABASE_URL:-postgresql://postgres:postgres@localhost:5432/${DB_NAME}?schema=public}"
  DATABASE_URL="$(printf '%s' "${DATABASE_URL}" | sed -E 's/([?&])schema=[^&]*//g; s/\?&/?/g; s/[?&]$//')"

  {
    echo "$SQL_PREPARE"
    gunzip -c "${SQL_PATH}" | sed '/^SET transaction_timeout = 0;$/d'
  } | psql -q "${DATABASE_URL}" -v ON_ERROR_STOP=1 --single-transaction
fi
echo "  [OK] Base de datos restaurada."

if [ "$RESTORE_UPLOADS" -eq 1 ]; then
  STAMP="${BASE#*_}"
  STAMP="${STAMP%.sql.gz}"
  UPLOADS_FILE="${BACKUP_DIR}/uploads_${STAMP}.tar.gz"
  if [ -f "$UPLOADS_FILE" ]; then
    echo "Restaurando uploads..."
    if [ "$IS_DOCKER_RUNNING" -eq 1 ]; then
      (cd "$APP_DIR" && $COMPOSE_CMD exec -T app tar -xzf - -C /app/backend) < "$UPLOADS_FILE"
    else
      tar -xzf "${UPLOADS_FILE}" -C "${APP_DIR}/backend"
    fi
    echo "  [OK] Uploads restaurados: ${UPLOADS_FILE}"
  else
    echo "  [AVISO] No existe ${UPLOADS_FILE}; se omitió uploads."
  fi
fi

echo "=== Restauración completada con éxito ==="
