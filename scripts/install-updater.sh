#!/bin/bash
# ============================================================
# Manvik — instala el actualizador del servidor (una sola vez)
# ============================================================
# Permite que el Administrador actualice el sistema desde la app (aviso «Hay una versión
# nueva» → «Actualizar ahora»). La app solo deja una solicitud en .updater/; este
# instalador deja a systemd vigilando esa carpeta para ejecutar scripts/manvik-updater.sh.
#
# Uso (en el servidor, en la carpeta de la app):
#   sudo bash ./scripts/install-updater.sh
#
# El agente corre con el usuario dueño de la carpeta de la app (el mismo que hace
# «git pull»), con acceso a Docker por el grupo «docker» solo dentro del servicio.
#
# Desinstalar:
#   sudo bash ./scripts/install-updater.sh --uninstall
# ============================================================
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
U="${APP_DIR}/.updater"
PATH_UNIT="/etc/systemd/system/manvik-updater.path"
SERVICE_UNIT="/etc/systemd/system/manvik-updater.service"

ok()   { echo "  [OK] $*"; }
warn() { echo "  [AVISO] $*" >&2; }
die()  { echo "  [ERROR] $*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Ejecuta con sudo: sudo bash ./scripts/install-updater.sh"
command -v systemctl >/dev/null 2>&1 || die "Este servidor no usa systemd; el actualizador desde la app no está disponible."

if [ "${1:-}" = "--uninstall" ]; then
  systemctl disable --now manvik-updater.path 2>/dev/null || true
  rm -f "${PATH_UNIT}" "${SERVICE_UNIT}" "${U}/agent.json"
  systemctl daemon-reload
  ok "Actualizador desinstalado. La app volverá a pedir que se actualice en el servidor."
  exit 0
fi

RUN_USER="$(stat -c %U "${APP_DIR}")"
[ -n "${RUN_USER}" ] && [ "${RUN_USER}" != "root" ] \
  || die "La carpeta ${APP_DIR} es de root; el agente debe correr con el usuario que administra la app."
getent group docker >/dev/null 2>&1 || die "No existe el grupo «docker». ¿Está instalado Docker?"
command -v flock >/dev/null 2>&1 || die "Falta «flock» (paquete util-linux)."
command -v curl >/dev/null 2>&1 || die "Falta «curl» (sudo apt install curl)."

mkdir -p "${U}"
chown "${RUN_USER}:" "${U}"
chmod 0775 "${U}"
# Archivos que hubiera dejado Docker como root antes de instalar.
find "${U}" -maxdepth 1 -type f -exec chown "${RUN_USER}:" {} + 2>/dev/null || true
# Archivos de Git que hubiera dejado un «sudo git pull»: sin esto el agente no puede descargar.
chown -R "${RUN_USER}:" "${APP_DIR}/.git"
chmod +x "${APP_DIR}/scripts/manvik-updater.sh" "${APP_DIR}/update.sh" 2>/dev/null || true
ok "Carpeta compartida con la app: ${U} (usuario ${RUN_USER})"

cat > "${SERVICE_UNIT}" <<EOF
[Unit]
Description=Manvik: aplica la actualización autorizada desde la app
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=${RUN_USER}
SupplementaryGroups=docker
WorkingDirectory=${APP_DIR}
ExecStart=/bin/bash ${APP_DIR}/scripts/manvik-updater.sh
TimeoutStartSec=3600
EOF

cat > "${PATH_UNIT}" <<EOF
[Unit]
Description=Manvik: vigila solicitudes de actualización de la app

[Path]
PathExists=${U}/request.json
Unit=manvik-updater.service

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now manvik-updater.path >/dev/null
ok "systemd vigila ${U}/request.json (manvik-updater.path)"

printf '{"installed_at":"%s","user":"%s"}\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "${RUN_USER}" > "${U}/agent.json"
chown "${RUN_USER}:" "${U}/agent.json"
chmod 0644 "${U}/agent.json"

# Comprobaciones: el agente necesita descargar de GitHub y usar Docker sin contraseña.
if sudo -u "${RUN_USER}" -H env GIT_TERMINAL_PROMPT=0 git -C "${APP_DIR}" ls-remote --exit-code origin main >/dev/null 2>&1; then
  ok "Acceso a GitHub sin contraseña: correcto"
else
  warn "El usuario ${RUN_USER} no pudo consultar GitHub sin escribir contraseña."
  warn "Guarda sus credenciales (llave SSH o «git config credential.helper store» + un git pull)."
fi
if sudo -u "${RUN_USER}" -g docker docker info >/dev/null 2>&1; then
  ok "Acceso a Docker desde el servicio: correcto"
else
  warn "No se pudo comprobar el acceso a Docker con el grupo «docker»."
fi

echo
ok "Listo. Desde ahora el Administrador puede actualizar desde la app (aviso «Hay una versión nueva»)."
echo "  Registro del último intento: ${U}/update.log"
echo "  Estado del servicio:         systemctl status manvik-updater.service"
