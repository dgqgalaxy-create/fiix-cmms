#!/bin/sh
# Protección al arrancar (M-1 / D-4).
#
# Si la base de datos que indica DATABASE_URL no existe o está vacía, pero en el mismo
# servidor de PostgreSQL hay otra base con usuarios de la app, casi siempre es un error de
# configuración (DB_NAME equivocado en .env, como pasó al cambiar el nombre en la v1.137.0).
# Seguir arrancando crearía una base nueva y vacía con el usuario por omisión, y la planta
# vería la app «sin datos». En ese caso se detiene el arranque con un mensaje claro.
#
# Uso (lo llama docker/entrypoint.sh):
#   . /usr/local/bin/manvik-db-guard.sh
#   manvik_db_guard "$PGURL"     # imprime vacía|nueva|con-datos, o sale con código 3
#
# Para empezar a propósito con una base nueva: MANVIK_ALLOW_NEW_DB=1.

# Cambia el nombre de la base en una URI postgresql://usuario:clave@host:puerto/base?...
manvik_db_url_with_name() {
  printf '%s' "$1" | sed -E "s#^([a-z]+://[^/]*)/[^?]*#\\1/$2#"
}

manvik_db_name_from_url() {
  printf '%s' "$1" | sed -E 's#^[a-z]+://[^/]*/([^?]*).*#\1#'
}

# Devuelve: «con-datos» si la base existe y tiene tablas; «vacía» si existe sin tablas;
# «nueva» si no existe. Sale con 3 (después de explicar) si está vacía o no existe y hay
# otra base con usuarios en el mismo servidor.
manvik_db_guard() {
  _url="$1"
  _name=$(manvik_db_name_from_url "$_url")
  _err=$(psql -q -X "$_url" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'" 2>&1)
  _rc=$?
  if [ $_rc -eq 0 ]; then
    _count=$(printf '%s' "$_err" | tr -d '[:space:]')
    if [ "$_count" != "0" ]; then
      echo "con-datos"
      return 0
    fi
    _state="vacía"
  elif printf '%s' "$_err" | grep -qi "does not exist\|no existe"; then
    _state="nueva"
  else
    # Otro error (servidor caído, contraseña): no es asunto de esta protección.
    echo "desconocido"
    return 0
  fi

  if [ "${MANVIK_ALLOW_NEW_DB:-}" = "1" ]; then
    echo "$_state"
    return 0
  fi

  _admin=$(manvik_db_url_with_name "$_url" postgres)
  _dbs=$(psql -q -X "$_admin" -tAc "SELECT datname FROM pg_database WHERE NOT datistemplate AND datname NOT IN ('postgres', '$_name') ORDER BY datname" 2>/dev/null || true)
  _found=""
  for _db in $_dbs; do
    _users=$(psql -q -X "$(manvik_db_url_with_name "$_url" "$_db")" -tAc \
      "SELECT CASE WHEN to_regclass('public.\"User\"') IS NULL THEN 0 ELSE (SELECT count(*) FROM public.\"User\") END" 2>/dev/null | tr -d '[:space:]')
    if [ -n "$_users" ] && [ "$_users" != "0" ]; then
      _found="${_found}  - ${_db} (${_users} usuarios)
"
    fi
  done

  if [ -z "$_found" ]; then
    echo "$_state"
    return 0
  fi

  if [ "$_state" = "nueva" ]; then
    _what="no existe"
  else
    _what="está vacía"
  fi
  {
    echo ""
    echo "[manvik] ALTO: la base de datos «${_name}» ${_what}, pero en el mismo servidor hay otra con datos de la app:"
    printf '%s' "$_found"
    echo "  Seguramente DB_NAME en el archivo .env apunta a la base equivocada."
    echo "  Para no crear una app vacía, el arranque se detiene aquí (no se cambió nada)."
    echo "  Qué hacer: pon en .env el nombre de la base con tus datos (por ejemplo DB_NAME=<nombre>)"
    echo "  y vuelve a arrancar: docker compose up -d"
    echo "  Si de verdad quieres empezar con una base nueva y vacía, arranca con MANVIK_ALLOW_NEW_DB=1."
    echo ""
  } >&2
  return 3
}
