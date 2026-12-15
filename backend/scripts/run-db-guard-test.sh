#!/usr/bin/env bash
# Prueba de integración: protección al arrancar (docker/db-guard.sh, M-1).
# Usa bases temporales manvik_guard_*; NUNCA toca la base operativa.
set -euo pipefail
cd "$(dirname "$0")/.." # backend/
set -a
# shellcheck disable=SC1091
source .env
set +a
BASE="${DATABASE_URL%%\?*}"
PGBASE="${BASE%/*}" sh ../scripts/test-db-guard.sh
