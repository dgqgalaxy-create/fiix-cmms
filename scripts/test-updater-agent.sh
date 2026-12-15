#!/bin/bash
# Prueba del agente de actualización (scripts/manvik-updater.sh) con un repositorio de
# juguete y un update.sh simulado: no toca Docker, la base de datos ni GitHub.
#   bash ./scripts/test-updater-agent.sh
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"
trap 'rm -rf "${T}"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
export MANVIK_HEALTH_URL="http://127.0.0.1:9/api/health"   # sin app: usa la versión en disco
FAILS=0

pass() { echo "  [OK] $*"; }
fail() { echo "  [FALLA] $*" >&2; FAILS=$((FAILS + 1)); }
status_has() { grep -q -- "$1" "${W}/.updater/status.json" 2>/dev/null; }

git init -q --bare -b main "${T}/origin.git"
git clone -q "${T}/origin.git" "${T}/seed" 2>/dev/null
mkdir -p "${T}/seed/frontend" "${T}/seed/scripts"
cp "${SRC}/scripts/manvik-updater.sh" "${T}/seed/scripts/"
cat > "${T}/seed/update.sh" <<'EOF'
#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
echo ">>> [1/4] Descargando cambios desde GitHub..."
git fetch --quiet origin main
git merge --ff-only --quiet "${UPDATE_TO_SHA}"
echo ">>> Respaldando la base de datos antes de actualizar..."
echo ">>> [3/4] Construyendo y desplegando contenedores..."
if [ -f .fail-health ]; then
  git reset --hard --quiet HEAD~1
  echo "  [AVISO] Volviendo automáticamente a la versión anterior (x)..."
  exit 1
fi
echo ">>> [4/4] Verificando disponibilidad del sistema..."
EOF
printf '.updater/\n.fail-health\n' > "${T}/seed/.gitignore"
set_version() { printf '{\n  "name": "x",\n  "version": "%s"\n}\n' "$1" > "${T}/seed/frontend/package.json"; }
publish() { set_version "$1"; git -C "${T}/seed" add -A; git -C "${T}/seed" commit -qm "v$1"; git -C "${T}/seed" push -q origin HEAD:main 2>/dev/null; }
publish 1.0.0

W="${T}/server"
git clone -q "${T}/origin.git" "${W}"
mkdir -p "${W}/.updater"
AGENT="${W}/scripts/manvik-updater.sh"
request() { printf '{"id":"%s","version":"%s","from":"1.0.0","requested_by":"Admin","requested_by_id":"u","requested_at":"x"}\n' "$1" "$2" > "${W}/.updater/request.json"; }
run_agent() { bash "${AGENT}" >/dev/null 2>&1 || true; }

echo ">>> Prueba del agente de actualización"

# 1. Sin solicitud no hace nada.
run_agent
[ ! -f "${W}/.updater/status.json" ] && pass "sin solicitud no hace nada" || fail "escribió estado sin solicitud"

# 2. Solicitud con texto extraño en la versión: se descarta sin ejecutar nada.
printf '{"id":"11111111-1111-4111-8111-111111111111","version":"1.1.0\\"; touch %s/pwned; \\"","from":"1.0.0"}\n' "${T}" > "${W}/.updater/request.json"
run_agent
if [ ! -e "${T}/pwned" ] && [ -f "${W}/.updater/rejected-request.json" ] && [ ! -f "${W}/.updater/status.json" ]; then
  pass "solicitud inválida descartada"
else
  fail "la solicitud inválida no se descartó bien"
fi

# 3. La versión pedida no es la que está en GitHub.
publish 1.1.0
request 22222222-2222-4222-8222-222222222222 1.2.0
run_agent
if status_has '"state":"failed"' && status_has 'ahora está la v1.1.0'; then
  pass "rechaza una versión distinta a la de GitHub"
else
  fail "no rechazó la versión distinta: $(cat "${W}/.updater/status.json" 2>/dev/null)"
fi
[ "$(sed -n 's/.*"version": "\(.*\)".*/\1/p' "${W}/frontend/package.json")" = "1.0.0" ] \
  && pass "el código no cambió" || fail "el código cambió sin autorización"

# 4. Actualización correcta.
request 33333333-3333-4333-8333-333333333333 1.1.0
run_agent
if status_has '"state":"success"' && status_has '"version_from":"1.0.0"' && status_has '"version_to":"1.1.0"'; then
  pass "actualiza a la versión autorizada"
else
  fail "no actualizó: $(cat "${W}/.updater/status.json" 2>/dev/null)"
fi
grep -q '>>> \[4/4\]' "${W}/.updater/update.log" && pass "registro con los pasos de update.sh" || fail "registro sin pasos"
[ -f "${W}/.updater/last-request.json" ] && [ ! -f "${W}/.updater/request.processing.json" ] \
  && pass "solicitud archivada" || fail "la solicitud no se archivó"

# 5. Misma versión otra vez: no hace nada.
request 44444444-4444-4444-8444-444444444444 1.1.0
run_agent
status_has 'no es más nueva' && pass "no reinstala la misma versión" || fail "reinstaló la misma versión"

# 6. Falla la prueba de salud: update.sh regresa a la anterior y el agente lo informa.
publish 1.2.0
touch "${W}/.fail-health"
request 55555555-5555-4555-8555-555555555555 1.2.0
run_agent
if status_has '"state":"failed"' && status_has 'regresó solo a la v1.1.0'; then
  pass "informa el regreso automático a la versión anterior"
else
  fail "no informó el regreso: $(cat "${W}/.updater/status.json" 2>/dev/null)"
fi
rm -f "${W}/.fail-health"

# 7. Solicitud que quedó a medias (corte de luz): se cierra como interrumpida.
request 66666666-6666-4666-8666-666666666666 1.2.0
mv "${W}/.updater/request.json" "${W}/.updater/request.processing.json"
run_agent
if status_has '66666666-6666-4666-8666-666666666666' && status_has 'se interrumpió'; then
  pass "cierra una actualización interrumpida"
else
  fail "no cerró la interrumpida: $(cat "${W}/.updater/status.json" 2>/dev/null)"
fi

# 8. Ya sin falla, la misma versión sí se instala.
request 77777777-7777-4777-8777-777777777777 1.2.0
run_agent
status_has '"state":"success"' && status_has '"version_to":"1.2.0"' \
  && pass "reintento correcto tras la falla" || fail "el reintento falló: $(cat "${W}/.updater/status.json" 2>/dev/null)"

# 9. Archivos de .git de otro usuario (quedó un «sudo git pull»): dice cómo arreglarlo.
publish 1.3.0
OBJ="$(find "${W}/.git/objects" -type f | head -n1)"
if [ "$(id -u)" -eq 0 ] && id nobody >/dev/null 2>&1 && chown nobody "${OBJ}" 2>/dev/null; then
  request 88888888-8888-4888-8888-888888888888 1.3.0
  run_agent
  if status_has '"state":"failed"' && status_has 'sudo chown -R' && status_has 'v1.2.0 sigue funcionando'; then
    pass "detecta archivos de Git de otro usuario y dice cómo arreglarlo"
  else
    fail "no detectó los archivos de otro usuario: $(cat "${W}/.updater/status.json" 2>/dev/null)"
  fi
  chown "$(id -un)" "${OBJ}"
  request 99999999-9999-4999-8999-999999999999 1.3.0
  run_agent
  status_has '"state":"success"' && status_has '"version_to":"1.3.0"' \
    && pass "tras arreglar los permisos, actualiza" || fail "no actualizó tras arreglar permisos: $(cat "${W}/.updater/status.json" 2>/dev/null)"
else
  echo "  [--] prueba de permisos de .git omitida (requiere root)"
fi

if [ "${FAILS}" -gt 0 ]; then
  echo "  ${FAILS} prueba(s) del agente fallaron." >&2
  exit 1
fi
echo "  [OK] agente de actualización"
