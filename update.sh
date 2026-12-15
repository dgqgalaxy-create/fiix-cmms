#!/bin/bash
# ============================================================
# Manvik — Actualización y Despliegue con Docker Compose
# ============================================================
# Actualiza el código desde Git, retira procesos PM2 legados si existían,
# respalda la base de datos, guarda la imagen en uso como «previous»,
# reconstruye los contenedores en Docker y valida la salud de la API.
# Si la API no responde tras actualizar, vuelve sola a la versión anterior
# (scripts/rollback.sh) sin tocar la base de datos.
#
# Variables:
#   SKIP_PREUPDATE_BACKUP=1  actualiza aunque el respaldo previo falle (no recomendado)
#   AUTO_ROLLBACK=0          no volver solo a la versión anterior si la salud falla
#   UPDATE_TO_SHA=<commit>   instala ese commit exacto en lugar del último de main
#   HEALTH_TIMEOUT=<seg>     cuánto esperar a que la versión nueva responda (300 por omisión)
# ============================================================
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${APP_DIR}"
# Si se corre con sudo, git deja archivos de root en .git y después el actualizador de la
# app (que corre con el usuario dueño de la carpeta) ya no puede descargar. Al terminar se
# devuelven al dueño.
APP_OWNER="$(stat -c %U "${APP_DIR}" 2>/dev/null || true)"
if [ "$(id -u)" -eq 0 ] && [ -n "${APP_OWNER}" ] && [ "${APP_OWNER}" != "root" ]; then
  trap 'chown -R "${APP_OWNER}:" "${APP_DIR}/.git" 2>/dev/null || true' EXIT
  chown -R "${APP_OWNER}:" "${APP_DIR}/.git" 2>/dev/null || true
fi
# Huella de este script: si la versión que se instala trae otro update.sh, se sigue con
# ese (ver «Continuar con el update.sh nuevo» más abajo).
SELF_SUM="$(sha256sum < "${APP_DIR}/update.sh" 2>/dev/null || true)"

ok()   { echo "  [OK] $*"; }
info() { echo "  --> $*"; }
warn() { echo "  [AVISO] $*" >&2; }
die()  { echo "  [ERROR] $*" >&2; exit 1; }

echo "=== Actualización Manvik (Docker Compose) ==="
echo "Directorio: ${APP_DIR}"
echo

# --- 1. Detectar Docker y Docker Compose ---
DOCKER_CMD="docker"
COMPOSE_CMD=""

if command -v docker >/dev/null 2>&1; then
  if docker compose version >/dev/null 2>&1; then
    COMPOSE_CMD="docker compose"
  elif command -v docker-compose >/dev/null 2>&1; then
    COMPOSE_CMD="docker-compose"
  fi
fi

# Probar si se requiere sudo para acceder al socket de Docker
if [ -z "${COMPOSE_CMD}" ]; then
  if sudo docker compose version >/dev/null 2>&1; then
    DOCKER_CMD="sudo docker"
    COMPOSE_CMD="sudo docker compose"
  elif sudo docker-compose version >/dev/null 2>&1; then
    DOCKER_CMD="sudo docker"
    COMPOSE_CMD="sudo docker-compose"
  else
    die "Docker o Docker Compose no están instalados. Instala Docker con './install.sh' o 'sudo apt install docker.io docker-compose-v2'."
  fi
elif ! docker info >/dev/null 2>&1; then
  if sudo docker info >/dev/null 2>&1; then
    DOCKER_CMD="sudo docker"
    COMPOSE_CMD="sudo ${COMPOSE_CMD}"
  else
    die "No se puede comunicar con el servicio Docker. Verifica que el demonio esté activo (sudo systemctl start docker)."
  fi
fi

ok "Docker y Docker Compose listos (${COMPOSE_CMD})"

# --- 2. Transición: Retirar procesos PM2 heredados para evitar colisión en puerto 3000 ---
if command -v pm2 >/dev/null 2>&1; then
  if pm2 describe manvik-backend >/dev/null 2>&1 || pm2 describe manvik-frontend >/dev/null 2>&1; then
    info "Detectado proceso PM2 heredado. Deteniendo y eliminando para liberar el puerto 3000..."
    pm2 delete manvik-backend >/dev/null 2>&1 || true
    pm2 delete manvik-frontend >/dev/null 2>&1 || true
    pm2 save >/dev/null 2>&1 || true
    ok "Procesos PM2 eliminados con éxito. El servicio ahora corre 100% en Docker."
  fi
fi

# --- 3. Actualizar repositorio Git ---
echo ">>> [1/4] Descargando cambios desde GitHub..."
git restore . 2>/dev/null || true
# DEPLOY_BEFORE_SHA: lo pasa GitHub Actions, que avanza el código antes de llamar a este script.
BEFORE_SHA="${DEPLOY_BEFORE_SHA:-$(git rev-parse --short HEAD 2>/dev/null || echo "inicial")}"

if [ -n "${UPDATE_TO_SHA:-}" ]; then
  # Despliegue desde GitHub Actions: instala exactamente el commit que pasó el candado
  # (scripts/ci-gate.sh), aunque mientras tanto haya llegado otro push a main.
  git fetch --quiet origin main || die "git fetch falló."
  git merge --ff-only --quiet "${UPDATE_TO_SHA}" \
    || die "No se pudo avanzar a ${UPDATE_TO_SHA} (¿cambios locales o historia divergente?)."
elif ! git pull --ff-only origin main; then
  die "git pull falló. Verifica el estado local con 'git status' o resuelve posibles conflictos."
fi

# Continuar con el update.sh nuevo: bash sigue leyendo la copia que ya abrió, así que sin
# esto las mejoras de este mismo script solo se aplicarían hasta la siguiente actualización.
if [ -z "${MANVIK_UPDATE_REEXEC:-}" ] && [ -n "${SELF_SUM}" ] \
  && [ "$(sha256sum < "${APP_DIR}/update.sh" 2>/dev/null || true)" != "${SELF_SUM}" ]; then
  info "Esta versión trae un update.sh nuevo: se continúa con él."
  export MANVIK_UPDATE_REEXEC=1 DEPLOY_BEFORE_SHA="${BEFORE_SHA}"
  exec bash "${APP_DIR}/update.sh"
fi

AFTER_SHA="$(git rev-parse --short HEAD 2>/dev/null || echo "actual")"
if [ "$BEFORE_SHA" = "$AFTER_SHA" ]; then
  ok "El repositorio ya estaba en el último commit (${AFTER_SHA})."
else
  ok "Código actualizado: ${BEFORE_SHA} → ${AFTER_SHA}"
fi

# Restaurar permisos ejecutables a los scripts
chmod +x "${APP_DIR}/update.sh" "${APP_DIR}/install.sh" "${APP_DIR}/scripts/"*.sh 2>/dev/null || true

# --- 4. Asegurar archivo .env en la raíz ---
echo ">>> [2/4] Verificando archivo de configuración (.env)..."
if [ ! -f "${APP_DIR}/.env" ]; then
  if [ -f "${APP_DIR}/backend/.env" ]; then
    info "Migrando backend/.env a .env en la raíz para Docker Compose..."
    cp "${APP_DIR}/.env.example" "${APP_DIR}/.env"

    # Extraer contraseña de base de datos si venía en DATABASE_URL
    OLD_DB_URL="$(grep -E '^DATABASE_URL=' "${APP_DIR}/backend/.env" | tail -n1 | cut -d'=' -f2- | tr -d '"' || true)"
    if [ -n "$OLD_DB_URL" ]; then
      OLD_PASS="$(echo "$OLD_DB_URL" | sed -n 's|.*://[^:]*:\([^@]*\)@.*|\1|p' || true)"
      if [ -n "$OLD_PASS" ]; then
        sed -i "s|^DB_PASSWORD=.*|DB_PASSWORD=${OLD_PASS}|" "${APP_DIR}/.env"
      fi
    fi

    # Extraer JWT_SECRET
    OLD_JWT="$(grep -E '^JWT_SECRET=' "${APP_DIR}/backend/.env" | tail -n1 | cut -d'=' -f2- | tr -d '"' || true)"
    if [ -n "$OLD_JWT" ]; then
      sed -i "s|^JWT_SECRET=.*|JWT_SECRET=${OLD_JWT}|" "${APP_DIR}/.env"
    fi

    # Extraer VAPID
    for var in VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY VAPID_SUBJECT; do
      val="$(grep -E "^${var}=" "${APP_DIR}/backend/.env" | tail -n1 | cut -d'=' -f2- | tr -d '"' || true)"
      if [ -n "$val" ]; then
        sed -i "s|^# *${var}=.*|${var}=\"${val}\"|" "${APP_DIR}/.env"
        sed -i "s|^${var}=.*|${var}=\"${val}\"|" "${APP_DIR}/.env"
      fi
    done
    ok ".env generado automáticamente a partir de backend/.env"
  else
    warn "No existe .env en la raíz. Creando desde .env.example..."
    cp "${APP_DIR}/.env.example" "${APP_DIR}/.env"
    warn "Por favor edita ${APP_DIR}/.env y define DB_PASSWORD y JWT_SECRET antes de continuar."
  fi
fi

# --- 5. Respaldo previo y punto de retorno ---
HISTORY="${APP_DIR}/.deploy/history.log"
mkdir -p "${APP_DIR}/.deploy"
[ -f "$HISTORY" ] || echo "# fecha | commit anterior | commit nuevo | respaldo previo | resultado" > "$HISTORY"
PRE_BACKUP="-"
HAS_PREVIOUS=0
APP_CID="$(${COMPOSE_CMD} ps -q app 2>/dev/null || true)"

# Instalaciones anteriores: fija en .env la base de datos y la contraseña que YA usa el
# contenedor «db» (antes iban escritas en docker-compose.yml). Así, al cambiar los valores por
# omisión, la app sigue apuntando a la misma base con todos sus datos. No toca lo ya definido.
# shellcheck source=scripts/lib-db.sh
source "${APP_DIR}/scripts/lib-db.sh"
DB_CID="$(${COMPOSE_CMD} ps -q db 2>/dev/null || true)"
if [ -n "$DB_CID" ] && [ -f "${APP_DIR}/.env" ]; then
  DB_ENV="$(${DOCKER_CMD} inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$DB_CID" 2>/dev/null || true)"
  RUNNING_DB_NAME="$(printf '%s\n' "$DB_ENV" | sed -n 's/^POSTGRES_DB=//p' | head -n1)"
  RUNNING_DB_PASS="$(printf '%s\n' "$DB_ENV" | sed -n 's/^POSTGRES_PASSWORD=//p' | head -n1)"
  if [ -n "$RUNNING_DB_NAME" ] && ! grep -qE '^DB_NAME=' "${APP_DIR}/.env"; then
    printf '\n# Base de datos en uso (fijada por update.sh; no cambiar sin migrar la base).\nDB_NAME=%s\n' "$RUNNING_DB_NAME" >> "${APP_DIR}/.env"
    ok "Base de datos en uso fijada en .env: DB_NAME=${RUNNING_DB_NAME}"
  fi
  if [ -n "$RUNNING_DB_PASS" ] && [ -z "$(app_env_value DB_PASSWORD)" ]; then
    sed -i '/^DB_PASSWORD=/d' "${APP_DIR}/.env"
    printf '\nDB_PASSWORD=%s\n' "$RUNNING_DB_PASS" >> "${APP_DIR}/.env"
    ok "Contraseña de la base en uso fijada en .env (DB_PASSWORD)"
  fi
fi
# Repositorio para el aviso de «versión nueva»: el mismo del que se actualiza este servidor.
if [ -f "${APP_DIR}/.env" ] && ! grep -qE '^GITHUB_REPO=' "${APP_DIR}/.env"; then
  ORIGIN_URL="$(git -C "${APP_DIR}" remote get-url origin 2>/dev/null || true)"
  ORIGIN_REPO="$(printf '%s' "$ORIGIN_URL" | sed -E 's#^.*github\.com[:/]+##; s#\.git$##')"
  if printf '%s' "$ORIGIN_REPO" | grep -qE '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'; then
    printf '\nGITHUB_REPO=%s\n' "$ORIGIN_REPO" >> "${APP_DIR}/.env"
    ok "Repositorio para avisos de versión: ${ORIGIN_REPO}"
  fi
fi

if [ -n "$APP_CID" ]; then
  echo ">>> Respaldando la base de datos antes de actualizar..."
  if BACKUP_OUT="$(bash "${APP_DIR}/scripts/backup.sh" 2>&1)"; then
    PRE_BACKUP="$(printf '%s\n' "$BACKUP_OUT" | sed -n 's/^BACKUP_FILE=//p' | tail -n1)"
    ok "Respaldo previo: ${PRE_BACKUP}"
  else
    printf '%s\n' "$BACKUP_OUT" | tail -n 5 >&2
    if [ "${SKIP_PREUPDATE_BACKUP:-0}" = "1" ]; then
      warn "El respaldo previo falló; se continúa por SKIP_PREUPDATE_BACKUP=1."
    else
      echo "$(date '+%Y-%m-%d %H:%M') | ${BEFORE_SHA} | ${AFTER_SHA} | - | CANCELADA_SIN_RESPALDO" >> "$HISTORY"
      die "No se pudo respaldar la base de datos; NO se actualiza. (Forzar: SKIP_PREUPDATE_BACKUP=1 ./update.sh)"
    fi
  fi
  # La imagen que corre ahora queda como punto de retorno para scripts/rollback.sh.
  APP_IMAGE_ID="$(${DOCKER_CMD} inspect -f '{{.Image}}' "$APP_CID" 2>/dev/null || true)"
  if [ -n "$APP_IMAGE_ID" ] && ${DOCKER_CMD} tag "$APP_IMAGE_ID" gtz-cmms-app:previous 2>/dev/null; then
    HAS_PREVIOUS=1
    ok "Versión en uso guardada como gtz-cmms-app:previous (para volver atrás)"
  fi
else
  info "La app no está corriendo (primera instalación): no hay respaldo ni versión anterior que guardar."
fi

# --- 6. Construcción y despliegue de contenedores ---
echo ">>> [3/4] Construyendo y desplegando contenedores..."
if ! ${COMPOSE_CMD} up -d --build --remove-orphans; then
  echo "$(date '+%Y-%m-%d %H:%M') | ${BEFORE_SHA} | ${AFTER_SHA} | ${PRE_BACKUP} | FALLÓ_BUILD" >> "$HISTORY"
  die "La construcción falló; los contenedores anteriores siguen corriendo."
fi

# --- 7. Verificación de salud (Healthcheck) ---
echo ">>> [4/4] Verificando disponibilidad del sistema..."
PORT="$(grep -E '^PORT=' "${APP_DIR}/.env" 2>/dev/null | tail -n1 | cut -d'=' -f2- | tr -d ' "' || echo '3000')"
PORT="${PORT:-3000}"
HEALTH_URL="http://127.0.0.1:${PORT}/api/health"

# Al arrancar, la app revisa el esquema de la base; en equipos lentos tarda más de un
# minuto. Se espera hasta HEALTH_TIMEOUT s (5 min por omisión) y se corta antes si el
# contenedor se detuvo o se está reiniciando en bucle.
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-300}"
case "$HEALTH_TIMEOUT" in ''|*[!0-9]*) HEALTH_TIMEOUT=300 ;; esac
SUCCESS=0
STATUS="000"
START_TS="$(date +%s)"
LAST_NOTE=0
while :; do
  STATUS="$(curl -s -o /dev/null -w "%{http_code}" "${HEALTH_URL}" 2>/dev/null)" || true
  STATUS="${STATUS:-000}"
  if [ "$STATUS" = "200" ]; then
    SUCCESS=1
    break
  fi
  ELAPSED=$(( $(date +%s) - START_TS ))
  [ "$ELAPSED" -ge "$HEALTH_TIMEOUT" ] && break
  NEW_CID="$(${COMPOSE_CMD} ps -q app 2>/dev/null || true)"
  if [ -n "$NEW_CID" ]; then
    APP_STATE="$(${DOCKER_CMD} inspect -f '{{.State.Status}} {{.RestartCount}}' "$NEW_CID" 2>/dev/null || true)"
    case "$APP_STATE" in
      exited*|dead*)
        warn "El contenedor de la app se detuvo (${APP_STATE})."
        break ;;
      restarting*)
        warn "El contenedor de la app se está reiniciando en bucle (${APP_STATE})."
        break ;;
    esac
    if [ "${APP_STATE##* }" -ge 3 ] 2>/dev/null; then
      warn "El contenedor de la app se reinició ${APP_STATE##* } veces al arrancar."
      break
    fi
  fi
  if [ $(( ELAPSED - LAST_NOTE )) -ge 30 ]; then
    info "Esperando a que la versión nueva arranque (${ELAPSED} s de ${HEALTH_TIMEOUT} s)..."
    LAST_NOTE="$ELAPSED"
  fi
  sleep 2
done

if [ "$SUCCESS" -eq 1 ]; then
  ok "Servicio activo y respondiendo correctamente en ${HEALTH_URL} ($(( $(date +%s) - START_TS )) s)"
else
  warn "La API no respondió 200 tras $(( $(date +%s) - START_TS )) segundos (último código HTTP: ${STATUS})."
  echo "$(date '+%Y-%m-%d %H:%M') | ${BEFORE_SHA} | ${AFTER_SHA} | ${PRE_BACKUP} | FALLÓ_SALUD" >> "$HISTORY"
  ${COMPOSE_CMD} logs app --tail 40 >&2 || true
  if [ "$HAS_PREVIOUS" -eq 1 ] && [ "${AUTO_ROLLBACK:-1}" != "0" ]; then
    warn "Volviendo automáticamente a la versión anterior (${BEFORE_SHA})..."
    bash "${APP_DIR}/scripts/rollback.sh" --yes || warn "El rollback automático también falló."
  else
    echo "  Para volver a la versión anterior: bash ./scripts/rollback.sh"
  fi
  exit 1
fi
echo "$(date '+%Y-%m-%d %H:%M') | ${BEFORE_SHA} | ${AFTER_SHA} | ${PRE_BACKUP} | OK" >> "$HISTORY"

# Limpieza de imágenes intermedias sin etiqueta
${DOCKER_CMD} image prune -f >/dev/null 2>&1 || true

echo
ok "Actualización completada exitosamente."
echo "  Monitorear logs: ${COMPOSE_CMD} logs -f app"
