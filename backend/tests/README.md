# Pruebas del backend

## Pruebas unitarias (sin base de datos)

```bash
cd backend
npm test
# = node --test -r ts-node/register/transpile-only tests/*.test.cjs
```

Usan `node:test` y mockean Prisma; no tocan ninguna base de datos. El
`-r ts-node/register/transpile-only` es necesario porque los controladores
son TypeScript (`.ts`) y los tests los importan con `require`.

El frontend tiene sus propias pruebas unitarias (`node:test`, sin navegador):

```bash
cd frontend
npm test
# = node --test tests/*.test.mjs
```

## Pruebas de integración (con base de datos temporal)

```bash
cd backend
npm run test:integration
```

Corre los scripts `scripts/run-*-test.sh` (borrado de OT, cierre
atómico, auditoría, calidad de datos, endurecimientos, importación,
periodos de KPI, borrado de notificaciones, desempeño del equipo,
estabilidad, stock/compras, archivo anual, conteo físico y jerarquía/horas
estimadas). Cada uno crea una base
temporal `fiix_cmms_test_*`, aplica el esquema, corre su prueba con
ts-node y la elimina al terminar. **Nunca tocan la base operativa.**

Requieren, en el servidor donde corran:

- PostgreSQL accesible y `psql` instalado.
- Un `.env` en `backend/` con `DATABASE_URL` apuntando a la base operativa
  (los scripts derivan de ahí la URL de la base temporal).

Sin `.env` fallan de inmediato con `.env: No such file or directory`.

## Instalar dependencias en un entorno con proxy restrictivo

El `npm install` normal falla en el `postinstall` de `@prisma/engines`:
ese script descarga los binarios de Prisma (`binaries.prisma.sh`) con el
fetch de Node y el proxy corta la conexión (`ECONNRESET`). El registro
de npm sí funciona. Solución:

```bash
cd backend
npm install --ignore-scripts --no-audit --no-fund
# Descargar a mano el schema-engine que necesita `prisma generate`
# (la versión/commit cambia con la versión de Prisma; ver el error con
# DEBUG="prisma*" npx prisma generate para la URL exacta):
curl -s -o /tmp/schema-engine.gz \
  "https://binaries.prisma.sh/all_commits/<commit>/debian-openssl-3.0.x/schema-engine.gz"
gunzip -c /tmp/schema-engine.gz \
  > node_modules/@prisma/engines/schema-engine-debian-openssl-3.0.x
chmod +x node_modules/@prisma/engines/schema-engine-debian-openssl-3.0.x
npx prisma generate
```

Con eso `npm test` ya corre. Los demás binarios de motores (query
engine, etc.) solo hacen falta para correr el servidor o migraciones,
no para las pruebas unitarias.
