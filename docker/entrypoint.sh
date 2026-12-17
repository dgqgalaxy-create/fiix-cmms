#!/bin/sh
set -e

cd /app/backend

# Arranque rápido: sin consultas de «hay versión nueva» de npm ni de Prisma (cada una
# espera a la red) y con el binario local de Prisma en lugar de npx. En equipos lentos
# el arranque completo pasaba de 60 s y update.sh lo tomaba como falla (v1.141.2).
export CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1 NPM_CONFIG_UPDATE_NOTIFIER=false
PRISMA=/app/backend/node_modules/.bin/prisma
[ -x "$PRISMA" ] || PRISMA="npx prisma"

# Sincroniza el esquema de la base de datos (idempotente; equivale a install.sh).
# Si vas a restaurar un backup en lugar de una BD vacía, define SKIP_DB_PUSH=1.
if [ "${SKIP_DB_PUSH}" != "1" ]; then
  # psql no acepta ?schema= de la URI de Prisma (PG 15+).
  PGURL=$(printf '%s' "${DATABASE_URL}" | sed -E 's/([?&])schema=[^&]*//g; s/\?&/?/g; s/[?&]$//')

  # Protección: base vacía o inexistente mientras otra del mismo servidor tiene los datos
  # (DB_NAME equivocado) → no arrancar con una app vacía.
  DB_STATE="desconocido"
  if [ -f /usr/local/bin/manvik-db-guard.sh ]; then
    . /usr/local/bin/manvik-db-guard.sh
    if ! DB_STATE=$(manvik_db_guard "$PGURL"); then
      exit 1
    fi
  fi

  TABLE_COUNT=$(psql -q "$PGURL" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'" 2>/dev/null || echo "")

  apply_additive() {
    echo "[manvik] Aplicando cambios de esquema aditivos (idempotentes)..."
    for _mig in \
      /app/backend/prisma/migrations/20260907000000_inventory_tx_external_id/migration.sql \
      /app/backend/prisma/migrations/20260907010000_accumulated_time_ms_bigint/migration.sql \
      /app/backend/prisma/migrations/20261112000000_drop_telegram_settings/migration.sql \
      /app/backend/prisma/migrations/20261117000000_performance_team/migration.sql \
      /app/backend/prisma/migrations/20261119000000_import_timeout/migration.sql \
      /app/backend/prisma/migrations/20261119010000_asset_work_order_categories/migration.sql \
      /app/backend/prisma/migrations/20261212000000_sheets_import_schedule/migration.sql \
      /app/backend/prisma/migrations/20261215000000_preventive_tasks/migration.sql \
      /app/backend/prisma/migrations/20261216000000_checklist_work_orders/migration.sql \
      /app/backend/prisma/migrations/20261217000000_purchase_work_orders/migration.sql \
      /app/backend/prisma/migrations/20261218000000_orders_assets_package/migration.sql \
      /app/backend/prisma/migrations/20261219000000_planning_package/migration.sql \
      /app/backend/prisma/migrations/20261220000000_improvements_m/migration.sql \
      /app/backend/prisma/migrations/20261221000000_daily_report/migration.sql; do
      if [ -f "${_mig}" ]; then
        # psql tarda milisegundos; Prisma CLI, varios segundos por archivo. Si psql no
        # puede (p. ej. sin acceso), se usa Prisma como antes.
        if ! PGOPTIONS='-c client_min_messages=warning' psql -q -X -v ON_ERROR_STOP=1 "$PGURL" -f "${_mig}" >/dev/null; then
          $PRISMA db execute --file "${_mig}"
        fi
      fi
    done
  }

  do_push() {
    if [ "${ALLOW_DB_PUSH_DATA_LOSS}" = "1" ]; then
      echo "[manvik] Aplicando esquema (prisma db push --accept-data-loss por ALLOW_DB_PUSH_DATA_LOSS=1)..."
      $PRISMA db push --accept-data-loss
    else
      echo "[manvik] Aplicando esquema (prisma db push, SIN pérdida de datos)..."
      # Sin --accept-data-loss: si el esquema requiere cambios destructivos, db push
      # falla y detenemos el arranque controladamente (no se pierden datos en silencio).
      if ! $PRISMA db push; then
        echo "[manvik] ERROR: el esquema pendiente requiere cambios destructivos." >&2
        echo "  Opciones: restaura un respaldo (SKIP_DB_PUSH=1), o si entiendes el riesgo," >&2
        echo "  reinicia con ALLOW_DB_PUSH_DATA_LOSS=1 para aplicar los cambios igualmente." >&2
        exit 1
      fi
    fi
  }

  if [ "$TABLE_COUNT" = "0" ] || [ "$DB_STATE" = "nueva" ]; then
    # (Base que aún no existe: prisma db push la crea.)
    # BD nueva/vacía: primero crear el esquema completo y luego los cambios aditivos
    # (que asumen tablas existentes; sobre esquema recién creado son no-op).
    echo "[manvik] BD vacía: creando esquema base primero…"
    do_push
    apply_additive
  else
    # BD existente: primero los cambios aditivos para que db push no los marque
    # como posible pérdida de datos.
    apply_additive
    do_push
  fi

  # Aplica el seed de usuarios por defecto (admin@manvik.local / password123).
  # El seed no hace nada si ya hay usuarios: se revisa antes con psql para no
  # gastar varios segundos en arrancar Prisma.
  USER_COUNT=$(psql -q -X "$PGURL" -tAc 'SELECT count(*) FROM "User"' 2>/dev/null || echo "")
  if [ -n "$USER_COUNT" ] && [ "$USER_COUNT" != "0" ]; then
    echo "[manvik] Seed omitido: la base ya tiene usuarios."
  else
    echo "[manvik] Aplicando seed de usuarios por defecto..."
    $PRISMA db seed || true
  fi
fi

echo "[manvik] Arrancando servidor en :${PORT:-3000}"
exec node dist/index.js
