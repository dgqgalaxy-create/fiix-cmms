#!/bin/bash
# Funciones compartidas por los scripts del servidor (backup, restore, healthcheck, update).
# Requiere APP_DIR (carpeta raíz de la app).

# Lee VAR=valor del .env de la raíz (sin comillas ni espacios). Vacío si no está.
app_env_value() {
  local var="$1"
  [ -f "${APP_DIR}/.env" ] || return 0
  grep -E "^${var}=" "${APP_DIR}/.env" | tail -n1 | cut -d'=' -f2- | tr -d ' "'"'" || true
}

# Nombre de la base de datos de la app: DB_NAME (entorno o .env de la raíz), o «manvik».
# En instalaciones anteriores update.sh deja fijado en .env el nombre que ya está en uso.
app_db_name() {
  if [ -n "${DB_NAME:-}" ]; then
    printf '%s' "${DB_NAME}"
    return
  fi
  local v
  v="$(app_env_value DB_NAME)"
  printf '%s' "${v:-manvik}"
}
