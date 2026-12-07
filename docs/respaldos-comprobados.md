# Respaldos comprobados (v1.128.0)

Un respaldo solo sirve si existe, está fuera del servidor y se puede restaurar. Esta versión vigila
las tres cosas y avisa cuando alguna falla.

## Qué hace el sistema

| Cuándo | Qué | Si falla |
|---|---|---|
| Diario 2:15 a. m. | Respaldo de base, fotos (`uploads/`), `data/` y `.env` en `BACKUP_DIR` (7 días) | Aviso a los administradores (campana + push) |
| Después de cada respaldo | **Copia espejo** a `BACKUP_MIRROR_DIR` (NAS, USB o carpeta de red; 30 días) | Aviso a los administradores |
| Domingo 3:30 a. m. | **Prueba de restauración**: carga el respaldo más reciente en una base temporal (`<base>_restore_check`), cuenta tablas, usuarios, OT y repuestos, la compara con la base en uso y la borra | Aviso a los administradores |
| Diario 9:10 a. m. | Vigilancia: si los respaldos están en rojo, avisa (una vez al día) | — |

La prueba de restauración **nunca toca la base en uso**. Falla si la base restaurada no tiene tablas,
no tiene usuarios (teniéndolos la en uso), tiene menos de la mitad de las OT o le faltan más de 5 tablas.
Tablas nuevas creadas después del respaldo (p. ej. tras actualizar) solo se anotan.

## Indicador para el Administrador

En la barra lateral, arriba de «Oscuro / Salir»: **Respaldo · hace 5 h ●**

- 🟢 **Al día**: respaldo de menos de 30 h, copia espejo correcta y prueba de restauración de menos de 8 días.
- 🟠 **Revisar**: respaldo de 30–50 h, sin copia espejo, copia espejo en el mismo disco, o prueba de restauración vieja (8–15 días) o pendiente.
- 🔴 **En riesgo**: más de 50 h sin respaldo bueno, prueba de restauración fallida o de más de 15 días.

Al hacer clic se ve el detalle (último respaldo con su tamaño, copia espejo, prueba de restauración y
qué falta) y el botón **Ir a Respaldos**, que abre *Configuración → Opciones de Desarrollador*.
Ahí, en «Respaldo del servidor», está **Probar restauración ahora**.

## Configurar la copia fuera del servidor (Docker)

1. Montar en el servidor la carpeta del NAS/USB/red, por ejemplo en `/mnt/nas/gtz-respaldos`
   (montaje permanente en `/etc/fstab`).
2. En el `.env` de la raíz:
   ```
   BACKUP_MIRROR_HOST_DIR=/mnt/nas/gtz-respaldos
   BACKUP_MIRROR_KEEP_DAYS=30
   ```
3. `bash ./update.sh` (o `docker compose up -d`).

El sistema comprueba que la carpeta exista y se pueda escribir, copia cada archivo a un `.tmp` y lo
renombra al terminar (un corte no deja un archivo truncado con nombre válido) y avisa si la carpeta está
en el mismo disco que los respaldos.

> La copia incluye `env_*.env`, que contiene las claves del sistema (`JWT_SECRET`, base de datos…).
> Protege el acceso a esa carpeta del NAS.

En instalación nativa (sin Docker): `BACKUP_MIRROR_DIR=/mnt/nas/gtz-respaldos` en `backend/.env`.

## API

- `GET /api/system/backup-status` (Administrador): nivel, titular, lista de problemas y estado detallado.
- `GET /api/dev/backups/health` y `POST /api/dev/backups/verify` `{ file? }` (contraseña de desarrollador).

El estado se guarda en `BACKUP_DIR/.backup-status.json` (no en la base, para que sobreviva a una restauración).

## Pruebas

- Unitarias (`backupStatus.test.cjs`): niveles del indicador y juicio de la base restaurada.
- Integración (`scripts/run-backup-verify-test.sh`): respaldo + copia espejo, restauración comprobada
  en base temporal (y que se borra), respaldo dañado detectado sin tocar la base en uso, carpeta espejo
  no montada y retención del espejo.
