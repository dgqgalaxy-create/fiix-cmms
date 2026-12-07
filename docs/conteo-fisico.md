# Conteo físico de inventario

Inventario → **Conteos físicos** (`/inventory/counts`). Sirve para contar lo que hay en el estante,
compararlo con el sistema y corregir las existencias dejando un movimiento por cada diferencia.

## Flujo

1. **Crear** (quien tiene el permiso *Gestionar inventario*; por defecto Administrador y Gestionador).
   Se elige el alcance: ubicación, categoría o ambas, y opcionalmente solo artículos con existencia.
   La vista previa dice cuántos artículos entran. Se asigna a una persona (recibe aviso en la app y
   notificación push) y se decide si es **conteo ciego** (activado por defecto).
2. **Contar** (la persona asignada o quien gestiona). Desde el celular: escribe la cantidad, se guarda al
   salir del campo y **Enter** pasa al siguiente artículo sin contar. El botón **Escanear** lee el QR de la
   etiqueta del artículo y lo ubica en la lista. Cada artículo admite una nota. Hay **hoja de conteo en
   PDF** para contar en papel.
3. **Enviar a revisión.** Quien creó el conteo recibe aviso.
4. **Revisar** (quien gestiona). Se ven sistema, diferencia y su valor por artículo; filtros *Con
   diferencia* y *Diferencia grande* (≥ 10 % o artículo que el sistema tenía en 0). Si algo no cuadra,
   **Reabrir para recontar** devuelve el conteo a captura conservando lo ya contado.
5. **Aplicar ajustes.** En una sola transacción se corrige la existencia de cada artículo con diferencia
   y se crea un movimiento con el motivo `Ajuste por conteo físico CF-0007 (sistema 10, contado 8)`.
   Los artículos sin contar no se tocan.

También se puede **Cancelar** un conteo abierto: no ajusta nada y libera los artículos.

## Reglas importantes

- **La diferencia se mide contra el sistema en el momento de contar cada artículo**, no contra la
  existencia al crear el conteo. Si alguien registra una salida mientras se cuenta, no se duplica el ajuste.
- Si entre el conteo y la aplicación la existencia bajó tanto que el faltante ya no cabe, la aplicación
  se rechaza completa (nada se ajusta) y se listan los artículos para recontarlos.
- Un artículo no puede estar en dos conteos abiertos a la vez; la vista previa avisa cuántos se excluyen.
- Máximo 1 500 artículos por conteo (lo práctico es un almacén o anaquel por conteo).
- Conteo ciego: quien cuenta no ve la existencia del sistema ni las diferencias. Quien gestiona sí.
  Al aplicarse, el resultado es visible para todos los participantes.
- Las cantidades respetan el modo del artículo: enteros o decimales.
- Los ajustes por conteo **no** cuentan como salidas en *Registro de salidas*.
- Solo se aplica una vez aunque dos personas pulsen «Aplicar» al mismo tiempo.

## Indicadores

En la lista, quien gestiona ve los últimos 90 días de conteos aplicados: **exactitud de inventario**
(artículos que coincidieron / artículos contados), **faltantes** y **sobrantes** ajustados a costo de
catálogo. Cada conteo exporta a Excel.

## Técnico

- Modelos `InventoryCount` y `InventoryCountLine` (`backend/prisma/schema.prisma`); el ajuste queda ligado
  a la línea por `adjustment_tx_id`.
- API `/api/inventory-counts`: `GET /`, `GET /options`, `POST /preview`, `POST /`, `GET /:id`,
  `PUT /:id/lines/:lineId`, `POST /:id/submit|reopen|cancel|apply`.
- Cálculo puro en `backend/src/utils/inventoryCountMath.ts` (pruebas en `tests/inventoryCountMath.test.cjs`).
- Prueba de integración: `bash scripts/run-inventory-counts-test.sh` (8 comprobaciones: alcance,
  permisos y conteo ciego, validación, diferencia contra sistema al contar, doble aplicación, conflicto
  409, cancelación y Registro de salidas).
- Despliegue: las tablas nuevas se crean con `prisma db push` del arranque; no requiere migración manual.
