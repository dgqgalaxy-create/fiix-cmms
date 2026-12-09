# Respaldos comprobados (v1.128.0, configurables desde v1.135.0)

Un respaldo solo sirve si existe, está fuera del servidor y se puede restaurar. Esta versión vigila
las tres cosas y avisa cuando alguna falla.

## Qué hace el sistema

| Cuándo | Qué | Si falla |
|---|---|---|
| Según la frecuencia elegida (por omisión diario 2:15 a. m.) | Respaldo de base, fotos (`uploads/`), `data/` y `.env` en la carpeta elegida (por omisión `BACKUP_DIR`, 7 días) | Aviso a los administradores (campana + push) |
| Después de cada respaldo | **Copia de seguridad** en otro disco (disco externo, USB o NAS; 30 días) si está activada | Aviso a los administradores |
| Domingo 3:30 a. m. | **Prueba de restauración**: carga el respaldo más reciente en una base temporal (`<base>_restore_check`), cuenta tablas, usuarios, OT y repuestos, la compara con la base en uso y la borra | Aviso a los administradores |
| Diario 9:10 a. m. | Vigilancia: si los respaldos están en rojo, avisa (una vez al día) | — |

La prueba de restauración **nunca toca la base en uso**. Falla si la base restaurada no tiene tablas,
no tiene usuarios (teniéndolos la en uso), tiene menos de la mitad de las OT o le faltan más de 5 tablas.
Tablas nuevas creadas después del respaldo (p. ej. tras actualizar) solo se anotan.

## Indicador para el Administrador

En la barra lateral, arriba de «Oscuro / Salir»: **Respaldo · hace 5 h ●**

- 🟢 **Al día**: respaldo reciente, copia de seguridad correcta y prueba de restauración de menos de 8 días.
- 🟠 **Revisar**: respaldo atrasado, sin copia de seguridad, copia en el mismo disco, o prueba de restauración vieja (8–15 días) o pendiente.
- 🔴 **En riesgo**: respaldo muy atrasado, prueba de restauración fallida o de más de 15 días.

«Atrasado» depende de la frecuencia: aviso al pasar el intervalo + 6 h y riesgo al pasar dos intervalos + 2 h
(diario: 30 h / 50 h; cada 6 h: 12 h / 14 h; semanal: 174 h / 338 h).

Al hacer clic se ve el detalle (último respaldo con su tamaño, copia espejo, prueba de restauración y
qué falta) y el botón **Ir a Respaldos**, que abre *Configuración → Opciones de Desarrollador*.
Ahí, en «Respaldo del servidor», está **Probar restauración ahora**.

## Configurar respaldos desde la app (v1.135.0)

*Configuración → Opciones de Desarrollador → Respaldo del servidor → **Configurar respaldos**:*

1. **Frecuencia**: diario a una hora, cada 2/3/4/6/8/12 horas (desde una hora de arranque) o ciertos días
   de la semana a una hora. Hora de planta (`CHECKLIST_TZ`). Se aplica al guardar, sin reiniciar; la
   pantalla muestra el próximo respaldo.
2. **Dónde se guarda el respaldo automático**: el disco del servidor o cualquier disco externo montado.
   Cada disco muestra su espacio libre; la carpeta se puede editar y **Probar carpeta** revisa que se
   pueda escribir. También se eligen los días a conservar y se estima cuánto espacio ocuparán.
3. **Copia de seguridad en otro disco**: casilla para activarla, disco, carpeta y días a conservar.
   Avisa si quedaría en el mismo disco que el respaldo.

Al guardar se registra de qué disco depende cada carpeta. Antes de cada respaldo se comprueba que ese
disco **siga montado**: si se desconectó, el respaldo falla con aviso a los administradores en lugar de
escribir en la carpeta vacía del disco del servidor. Los respaldos viejos solo se borran cuando el nuevo
salió bien.

Si se cambia la carpeta, los respaldos anteriores se quedan en la carpeta base (`BACKUP_DIR`): siguen
apareciendo en «Restaurar» y «Descargar» y se borran solos al pasar los días a conservar.

La configuración se guarda en `BACKUP_DIR/.backup-settings.json` (no en la base: restaurar un respaldo
viejo no la cambia). Sin ese archivo se usan los valores del `.env` (diario 2:15, 7 días,
`BACKUP_MIRROR_DIR` / `BACKUP_MIRROR_KEEP_DAYS` si existen).

### Conectar el disco duro externo al servidor (una sola vez)

En la terminal del servidor:

```bash
lsblk -f
```

```bash
sudo mkdir -p /media/respaldo
```

Agrega a `/etc/fstab` (con el UUID que mostró `lsblk -f`; `exfat` o `ntfs3` si el disco tiene ese formato):

```
UUID=el-uuid-del-disco /media/respaldo ext4 defaults,nofail 0 2
```

```bash
sudo mount -a
```

`nofail` evita que el servidor se quede sin arrancar si el disco está desconectado.

En Docker, `docker-compose.yml` monta `/media` y `/mnt` del servidor en `/host/media` y `/host/mnt`
del contenedor (con propagación `rslave`, así un disco montado después también aparece). Dentro de la
app, `/media/respaldo` se ve como `/host/media/respaldo`. Tras actualizar con `./update.sh` el disco
aparece en «Configurar respaldos».

> La copia incluye `env_*.env`, que contiene las claves del sistema (`JWT_SECRET`, base de datos…).
> Protege el acceso físico al disco externo.

### Forma anterior (sigue funcionando)

`BACKUP_MIRROR_HOST_DIR=/mnt/nas/gtz-respaldos` en el `.env` de la raíz (Docker) o
`BACKUP_MIRROR_DIR` en `backend/.env` (nativa). Lo guardado desde la app tiene prioridad. Con esta forma,
si la carpeta no existe se considera que el NAS no está montado y no se crea.

## API

- `GET /api/system/backup-status` (Administrador): nivel, titular, lista de problemas y estado detallado.
- `GET /api/dev/backups/health` y `POST /api/dev/backups/verify` `{ file? }` (contraseña de desarrollador).
- `GET /api/dev/backups/settings`: configuración, próximo respaldo y discos detectados con espacio libre.
- `PUT /api/dev/backups/settings` `{ settings }`: valida, prueba las carpetas, guarda y reprograma.
- `POST /api/dev/backups/test-destination` `{ dir }`: prueba de escritura y espacio libre.

El estado se guarda en `BACKUP_DIR/.backup-status.json` (no en la base, para que sobreviva a una restauración).

## Pruebas

- Unitarias (`backupStatus.test.cjs`): niveles del indicador (también por frecuencia) y juicio de la base restaurada.
- Unitarias (`backupSettings.test.cjs`): validación, cron por frecuencia, próximo respaldo en hora de planta,
  lectura de montajes y que un disco desconectado no se escriba.
- Integración (`scripts/run-backup-verify-test.sh`): respaldo + copia espejo, restauración comprobada
  en base temporal (y que se borra), respaldo dañado detectado sin tocar la base en uso, carpeta espejo
  no montada y retención del espejo.
