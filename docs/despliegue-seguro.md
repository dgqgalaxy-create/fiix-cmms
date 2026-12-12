# Despliegue seguro: candado, respaldo previo y vuelta atrás (v1.127.0)

> **Desde v1.140.0** un push a `main` ya **no** despliega: el Administrador instala la versión nueva
> desde la app («Hay una versión nueva» → «Actualizar ahora»), y el agente del servidor
> (`scripts/manvik-updater.sh`, instalado una vez con `sudo bash ./scripts/install-updater.sh`) corre el
> mismo `update.sh` descrito abajo (respaldo previo y vuelta atrás). El flujo de GitHub Actions queda solo
> para correrlo a mano. Detalle: [releases/v1.140.0.md](releases/v1.140.0.md).

Un push a `main` ya no instala directo en el servidor. Ahora pasa por tres protecciones.

```
push a main
   │
   ▼
1. Candado (scripts/ci-gate.sh) ──── falla ──► no se instala nada (la versión en uso sigue igual)
   │ pasa
   ▼
2. update.sh
   ├─ respalda la base de datos ─── falla ──► no se instala (CANCELADA_SIN_RESPALDO)
   ├─ guarda la imagen en uso como gtz-cmms-app:previous
   ├─ reconstruye y arranca ─────── falla ──► los contenedores anteriores siguen corriendo
   └─ comprueba /api/health ─────── falla ──► vuelve sola a la versión anterior (rollback.sh)
```

## 1. Candado previo (`scripts/ci-gate.sh`)

Corre en el runner antes de tocar el servidor (job **gate** de `.github/workflows/deploy.yml`):

| Paso | Qué revisa |
|---|---|
| Backend | dependencias, `prisma generate`, compilación (`tsc`), pruebas unitarias |
| Frontend | dependencias, compilación (`tsc -b`), pruebas unitarias, build de producción |
| Dependencias | `npm audit --omit=dev`: bloquea vulnerabilidades **críticas** en lo que corre en producción. Si el registro de npm no responde, solo avisa. |
| Integración (opcional) | con `CI_INTEGRATION=1` corre `npm run test:integration` (requiere PostgreSQL) |

Variables: `AUDIT_LEVEL=high` para bloquear también las altas; `SKIP_AUDIT=1` para omitir la
auditoría (sin Internet).

Se puede correr a mano antes de subir cambios:

```bash
bash ./scripts/ci-gate.sh
```

El job **deploy** instala exactamente el commit que pasó el candado (`UPDATE_TO_SHA`), aunque mientras
tanto haya llegado otro push.

## 2. Respaldo previo y punto de retorno (`update.sh`)

Antes de reconstruir:

- **Respaldo de la base** con `scripts/backup.sh` (en `~/manvik-backups` del servidor). Si falla, la
  actualización se cancela. Forzar sin respaldo (no recomendado): `SKIP_PREUPDATE_BACKUP=1 ./update.sh`.
- **Imagen en uso** etiquetada como `gtz-cmms-app:previous`.
- Cada intento queda en `.deploy/history.log`:

```
# fecha | commit anterior | commit nuevo | respaldo previo | resultado
2026-12-07 21:06 | 1b77b04 | 1f9b03a | /home/…/manvik_20261207_2106.sql.gz | FALLÓ_SALUD
2026-12-07 21:06 | 1f9b03a | 1b77b04 | /home/…/manvik_20261207_2106.sql.gz | ROLLBACK
```

Resultados posibles: `OK`, `CANCELADA_SIN_RESPALDO`, `FALLÓ_BUILD`, `FALLÓ_SALUD`, `ROLLBACK`, `ROLLBACK+BD`.

Si la API no responde en 60 s después de actualizar, `update.sh` llama solo a `rollback.sh`
(desactivar con `AUTO_ROLLBACK=0`) y el workflow queda en rojo para que se note.

## 3. Volver a la versión anterior (`scripts/rollback.sh`)

```bash
bash ./scripts/rollback.sh --status     # ver historial
bash ./scripts/rollback.sh              # volver (pide escribir VOLVER)
bash ./scripts/rollback.sh --with-db    # volver y además restaurar el respaldo previo
```

- Usa la imagen guardada: **no recompila**, tarda segundos.
- Deja el código del servidor en el commit anterior.
- Arranca con `SKIP_DB_PUSH=1`: la versión anterior no intenta cambiar el esquema. Las columnas nuevas
  quedan en la base y la versión anterior las ignora, así no se pierde nada.
- `--with-db` devuelve la base al momento justo antes de la actualización: **se pierde lo capturado
  después**. Úsalo solo si la actualización dañó datos.
- No deja volver dos veces seguidas (evita regresar a la versión rota). Para avanzar otra vez:
  `bash ./update.sh`.

## Otros cambios de esta versión

- `scripts/backup.sh` termina con error si la base no se respaldó (antes decía «completado con éxito»
  aunque el volcado fallara) e imprime `BACKUP_FILE=<ruta>`.
- `scripts/restore.sh` restaura en **una sola transacción**: si el archivo está dañado a la mitad, la
  base queda exactamente como estaba (antes ya había borrado el esquema). Acepta `--yes`.
- `docker-compose.yml` fija el nombre de imagen `gtz-cmms-app:latest`.
- Dependencias actualizadas con `npm audit fix` (sin cambios de versión mayor): se eliminaron 2
  vulnerabilidades críticas y varias altas del backend y frontend.

## Pendientes conocidos (no bloquean)

Vulnerabilidades altas que requieren cambio de versión mayor o no tienen arreglo publicado:

- `xlsx` (SheetJS): la versión de npm ya no recibe parches. Se usa solo con archivos que sube un
  Administrador. Opción futura: cambiar a la distribución oficial de SheetJS o a otra librería.
- `nodemailer` 9 → 10 (solo afecta si se usan varios servidores SMTP distintos a la vez).
- `prisma` (CLI, vía `effect`/`@prisma/config`): se resolverá al actualizar Prisma.
- `socket.io-client` (vía `ws`, código que no corre en el navegador).
