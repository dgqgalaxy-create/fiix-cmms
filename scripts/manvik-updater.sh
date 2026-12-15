#!/bin/bash
# ============================================================
# Manvik — agente de actualización del servidor
# ============================================================
# Lo ejecuta systemd (manvik-updater.path → manvik-updater.service) cuando el
# Administrador autoriza «Actualizar ahora» en la app. Se instala una sola vez con:
#   sudo bash ./scripts/install-updater.sh
#
# Qué hace:
#   1. Toma .updater/request.json (la deja la app) y de ella usa SOLO el id y el número
#      de versión. Nunca ejecuta nada que venga en la solicitud.
#   2. Descarga main de GitHub y comprueba que la versión de main es exactamente la que
#      autorizó el Administrador y que es más nueva que la instalada.
#   3. Corre update.sh con ese commit exacto: respaldo previo, reconstrucción, prueba de
#      salud y regreso automático a la versión anterior si algo falla.
#   4. Escribe el resultado en .updater/status.json (la app lo muestra) y la salida
#      completa en .updater/update.log.
#
# Variables (pruebas): MANVIK_HEALTH_URL para consultar otra dirección de salud.
# ============================================================
set -uo pipefail

# Todo dentro de main(): bash lee la función completa antes de ejecutarla, así que el
# script no se confunde si «git merge» lo reemplaza mientras corre.
main() {
  APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  U="${APP_DIR}/.updater"
  REQ="${U}/request.json"
  WORK="${U}/request.processing.json"
  STATUS="${U}/status.json"
  LOG="${U}/update.log"
  cd "${APP_DIR}" || exit 1
  mkdir -p "${U}"

  # Un solo intento a la vez.
  exec 9>"${U}/.lock"
  if ! flock -n 9; then
    echo "Ya hay una actualización en curso."
    exit 0
  fi

  # Si quedó una solicitud a medias (corte de luz, reinicio), se cierra como fallida.
  if [ -f "${WORK}" ]; then
    local OLD_ID
    OLD_ID="$(json_field id "$(head -c 4096 "${WORK}")")"
    if valid_uuid "${OLD_ID}"; then
      ID="${OLD_ID}" FROM="" TO="$(json_field version "$(head -c 4096 "${WORK}")")"
      valid_version "${TO}" || TO=""
      STARTED="$(now)"
      write_status failed "La actualización anterior se interrumpió (¿se reinició el servidor?). Vuelve a intentarlo."
    fi
    mv -f "${WORK}" "${U}/last-request.json"
  fi

  [ -f "${REQ}" ] || exit 0
  mv -f "${REQ}" "${WORK}" || exit 1
  chmod 0644 "${WORK}" 2>/dev/null || true

  local RAW
  RAW="$(head -c 4096 "${WORK}")"
  ID="$(json_field id "${RAW}")"
  TO="$(json_field version "${RAW}")"
  STARTED="$(now)"
  FROM="$(deployed_version)"

  if ! valid_uuid "${ID}" || ! valid_version "${TO}"; then
    echo "Solicitud inválida; se descarta."
    mv -f "${WORK}" "${U}/rejected-request.json"
    exit 0
  fi

  : > "${LOG}"
  write_status running "Preparando la actualización"
  log "Solicitud ${ID}: actualizar de v${FROM:-?} a v${TO}"

  # Si alguien usó «sudo git pull» o «sudo ./update.sh», quedan archivos de .git de root y
  # este usuario ya no puede guardar lo que descarga. Se detecta antes y se dice cómo arreglarlo.
  local ME FOREIGN
  ME="$(id -un)"
  FOREIGN="$(find "${APP_DIR}/.git" ! -user "${ME}" -print -quit 2>/dev/null)"
  if [ -n "${FOREIGN}" ]; then
    log "Archivo de Git que no es de ${ME}: ${FOREIGN} (dueño: $(stat -c %U "${FOREIGN}" 2>/dev/null || echo '?'))"
    finish failed "$(perm_fix_message)"
  fi

  if ! GIT_TERMINAL_PROMPT=0 git fetch --quiet origin main >>"${LOG}" 2>&1; then
    if grep -qi "insufficient permission\|permission denied" "${LOG}"; then
      finish failed "$(perm_fix_message)"
    fi
    finish failed "No se pudo descargar la versión nueva de GitHub. La versión v${FROM:-actual} sigue funcionando."
  fi
  local TARGET_SHA MAIN_VERSION
  TARGET_SHA="$(git rev-parse --verify --quiet origin/main)"
  MAIN_VERSION="$(git show "origin/main:frontend/package.json" 2>/dev/null | version_from_package)"
  log "GitHub main: ${TARGET_SHA:-?} (v${MAIN_VERSION:-?})"

  if [ -z "${TARGET_SHA}" ] || [ "${MAIN_VERSION}" != "${TO}" ]; then
    finish failed "En GitHub ahora está la v${MAIN_VERSION:-?}, no la v${TO} que se autorizó. Revisa las novedades y vuelve a intentarlo."
  fi
  if [ -n "${FROM}" ] && ! version_gt "${TO}" "${FROM}"; then
    finish failed "La v${TO} no es más nueva que la instalada (v${FROM}); no se hizo nada."
  fi
  if ! git merge-base --is-ancestor HEAD "${TARGET_SHA}"; then
    finish failed "El código del servidor tiene cambios propios y no se puede avanzar solo a la v${TO}. Hace falta revisarlo en el servidor."
  fi

  log "Ejecutando update.sh (commit ${TARGET_SHA})"
  local RC=0
  UPDATE_TO_SHA="${TARGET_SHA}" bash "${APP_DIR}/update.sh" >>"${LOG}" 2>&1 || RC=$?
  log "update.sh terminó con código ${RC}"

  local NOW_VERSION
  NOW_VERSION="$(deployed_version)"
  if [ "${RC}" -eq 0 ] && [ "${NOW_VERSION}" = "${TO}" ]; then
    finish success "Actualizado a la v${TO}."
  fi
  if grep -q "CANCELADA_SIN_RESPALDO\|No se pudo respaldar la base de datos" "${LOG}"; then
    finish failed "No se pudo respaldar la base de datos, así que no se actualizó. La v${FROM:-actual} sigue funcionando."
  fi
  if grep -q "Volviendo automáticamente" "${LOG}"; then
    finish failed "La v${TO} no arrancó bien; el sistema regresó solo a la v${NOW_VERSION:-${FROM:-anterior}}. Tus datos no cambiaron."
  fi
  if grep -q "La construcción falló" "${LOG}"; then
    finish failed "No se pudo construir la v${TO}; la v${FROM:-actual} sigue funcionando."
  fi
  finish failed "No se pudo completar la actualización a la v${TO} (versión en uso: v${NOW_VERSION:-?}). Revisa el detalle."
}

perm_fix_message() {
  printf '%s' "Hay archivos de Git en el servidor que no son del usuario $(id -un) (alguien usó sudo con git o update.sh), así que no se pudo descargar la versión nueva. En el servidor, dentro de la carpeta de la app, ejecuta: sudo chown -R $(id -un): .git — y vuelve a intentarlo. La versión v${FROM:-actual} sigue funcionando."
}

now() { date -u '+%Y-%m-%dT%H:%M:%SZ'; }
log() { echo "[$(date '+%H:%M:%S')] $*" >>"${LOG}"; }

valid_uuid() { [[ "${1:-}" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]]; }
valid_version() { [[ "${1:-}" =~ ^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$ ]]; }

# Valor de texto de una clave en un JSON de una línea (solo se usa con id y version,
# que después se validan con expresiones estrictas).
json_field() {
  printf '%s' "$2" | tr -d '\n' \
    | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\([^\"\\\\]*\)\".*/\1/p" | head -n1
}

version_from_package() {
  sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([0-9.]*\)".*/\1/p' | head -n1
}

# a > b (semver simple)
version_gt() {
  [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n1)" = "$1" ]
}

# Versión que responde la app; si no responde, la del código en disco.
deployed_version() {
  local port url v
  port="$(grep -E '^PORT=' "${APP_DIR}/.env" 2>/dev/null | tail -n1 | cut -d'=' -f2- | tr -d ' "')"
  url="${MANVIK_HEALTH_URL:-http://127.0.0.1:${port:-3000}/api/health}"
  v="$(curl -s --max-time 5 "${url}" 2>/dev/null \
    | sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([0-9.]*\)".*/\1/p' | head -n1)"
  if ! valid_version "${v}"; then
    v="$(version_from_package < "${APP_DIR}/frontend/package.json" 2>/dev/null)"
  fi
  valid_version "${v}" && printf '%s' "${v}"
}

# Escribe status.json de forma atómica. Los textos son del propio agente (sin comillas).
write_status() {
  local state="$1" message="${2//\"/\'}" finished=""
  [ "${state}" != "running" ] && finished="$(now)"
  local tmp="${STATUS}.tmp"
  printf '{"id":"%s","state":"%s","version_from":"%s","version_to":"%s","started_at":"%s","finished_at":"%s","message":"%s"}\n' \
    "${ID}" "${state}" "${FROM:-}" "${TO:-}" "${STARTED:-}" "${finished}" "${message}" > "${tmp}"
  chmod 0644 "${tmp}" 2>/dev/null || true
  mv -f "${tmp}" "${STATUS}"
}

finish() {
  log "Resultado: $1 — $2"
  write_status "$1" "$2"
  mv -f "${WORK}" "${U}/last-request.json" 2>/dev/null || true
  # Siempre 0: el resultado ya quedó en status.json, y un servicio «failed» podría dejar a
  # systemd sin volver a disparar el agente en la siguiente solicitud.
  exit 0
}

main "$@"
