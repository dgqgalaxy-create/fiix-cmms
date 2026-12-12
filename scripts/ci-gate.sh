#!/bin/bash
# ============================================================
# Manvik — Candado previo al despliegue
# ============================================================
# Si cualquier paso falla, el script termina con error y el despliegue NO se hace.
#
#   1. Backend:  dependencias, prisma generate, compilación (tsc) y pruebas unitarias.
#   2. Frontend: dependencias, compilación (tsc -b), pruebas unitarias, lint (sin errores nuevos)
#      y build de producción.
#   3. Seguridad: npm audit de dependencias de producción (bloquea vulnerabilidades críticas).
#   4. Opcional: pruebas de integración (CI_INTEGRATION=1; requieren PostgreSQL local).
#
# Uso:  bash ./scripts/ci-gate.sh
# Variables:
#   AUDIT_LEVEL=critical|high   nivel que bloquea (por omisión critical)
#   SKIP_AUDIT=1                omite npm audit (p. ej. sin salida a Internet)
#   CI_INTEGRATION=1            corre además «npm run test:integration» del backend
# ============================================================
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck disable=SC1091
source "${APP_DIR}/scripts/node-npm.sh"

AUDIT_LEVEL="${AUDIT_LEVEL:-critical}"
STARTED=$(date +%s)
step() { echo; echo ">>> $*"; }
ok()   { echo "  [OK] $*"; }

app_ensure_node

step "[1/4] Backend: compilación y pruebas unitarias"
cd "${APP_DIR}/backend"
app_npm_ci "${APP_DIR}/backend" "--include=dev"
npx prisma generate >/dev/null
npx tsc --noEmit
ok "backend compila"
npm test --silent
ok "pruebas unitarias del backend"
bash "${APP_DIR}/scripts/test-updater-agent.sh"

step "[2/4] Frontend: compilación, pruebas y build"
cd "${APP_DIR}/frontend"
app_npm_ci "${APP_DIR}/frontend" "--include=dev"
npx tsc -b
ok "frontend compila"
npm test --silent
ok "pruebas unitarias del frontend"
node scripts/lint-ratchet.mjs
ok "lint sin errores nuevos (trinquete, ver docs/calidad-codigo.md)"
npx vite build --logLevel warn
ok "build de producción del frontend"

step "[3/4] Seguridad de dependencias (npm audit, nivel ${AUDIT_LEVEL})"
if [ "${SKIP_AUDIT:-0}" = "1" ]; then
  echo "  [AVISO] SKIP_AUDIT=1: se omitió la revisión de dependencias."
else
  for part in backend frontend; do
    cd "${APP_DIR}/${part}"
    # --omit=dev: solo lo que corre en producción. La salida JSON permite distinguir
    # «hay vulnerabilidades» (bloquea) de «no se pudo consultar» (solo avisa).
    set +e
    AUDIT_JSON="$(npm audit --omit=dev --json 2>/dev/null)"
    set -e
    RESULT="$(printf '%s' "$AUDIT_JSON" | node "${APP_DIR}/scripts/audit-summary.cjs" "$AUDIT_LEVEL")" || {
      echo "$RESULT"
      echo "  [ERROR] ${part}: hay vulnerabilidades de nivel ${AUDIT_LEVEL} o mayor en dependencias de producción." >&2
      echo "          Revisa con: cd ${part} && npm audit --omit=dev" >&2
      exit 1
    }
    echo "  ${part}: ${RESULT}"
  done
  ok "sin vulnerabilidades bloqueantes"
fi

step "[4/4] Pruebas de integración"
if [ "${CI_INTEGRATION:-0}" = "1" ]; then
  cd "${APP_DIR}/backend"
  npm run test:integration
  ok "pruebas de integración"
else
  echo "  [omitido] Define CI_INTEGRATION=1 para correrlas (requieren PostgreSQL local)."
fi

echo
ok "Candado superado en $(( $(date +%s) - STARTED ))s: se puede desplegar."
