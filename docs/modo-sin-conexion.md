# Trabajo sin conexión (v1.132.0)

Qué puede hacer un técnico cuando el celular pierde la señal o el servidor no responde, y cómo
está hecho.

## Para el técnico

- **Consultar**: «Mis Órdenes», el detalle de cada orden abierta, equipos, repuestos y zonas que
  ya se vieron con conexión siguen disponibles. Arriba aparece «Sin conexión · datos de hace X»
  (o «Sin respuesta del servidor…» si hay señal pero el servidor no contesta).
- **Preparación automática**: al entrar con señal (y cada vez que vuelve), la app descarga en
  segundo plano «Mis Órdenes» y el detalle de cada orden abierta (hasta 30), como mucho una vez
  cada 20 minutos. No hay que hacer nada.
- **Cambios**: lo que se haga sin conexión (estado, notas, fotos…) se guarda en el celular y se
  envía solo al volver la señal (esto ya existía). Si algo no se pudo enviar, queda en
  **Ver pendientes** descrito en palabras («FOL-0047 · Alinear motor — Cambiar estado a En
  espera») con el botón **Abrir orden**.
- **Conflictos**: si otra persona cambió la orden mientras tanto, el pendiente lo dice
  claramente; se abre la orden, se ve cómo quedó y se decide **Reintentar** o **Eliminar**.
  Nunca se descarta nada solo.

## Cómo funciona

| Pieza | Archivo |
|---|---|
| Qué lecturas se guardan, llave, vigencia y limpieza (puro, con pruebas) | `frontend/src/utils/offlineReadPolicy.ts` |
| Copia en IndexedDB (`manvik-offline-reads`), por usuario | `frontend/src/utils/offlineReadCache.ts` |
| Guardar al leer / servir la copia sin respuesta | `frontend/src/api/axios.ts` (interceptor de respuesta) |
| Descarga previa para técnicos | `frontend/src/utils/offlineWarmup.ts`, llamada desde `Layout.tsx` |
| Aviso «datos de hace X» | `frontend/src/components/OfflineBanner.tsx` |
| Descripción de pendientes y conflictos | `frontend/src/utils/offlineDescribe.ts`, `OfflinePendingTray.tsx` |

Reglas:

- Solo lecturas GET de órdenes (lista, detalle, contador), equipos, repuestos y zonas. Nunca
  resúmenes, exportaciones, usuarios, seguridad ni sistema.
- La copia solo se usa cuando la petición **no tuvo respuesta** (sin red, servidor caído o
  tiempo agotado). Un error del servidor (4xx/5xx) se muestra como error, no se tapa.
- Llave = usuario + ruta + parámetros ordenados. Cada usuario ve solo lo suyo.
- Vigencia 7 días; máximo 200 lecturas por usuario; respuestas de más de 1.5 MB no se guardan.
- **Al cerrar sesión se borra toda la copia** (dispositivos compartidos).
- La lista «Mis Órdenes» del Dashboard y la descarga previa usan exactamente los mismos
  parámetros (`MINE_LIST_PARAMS`), para que la copia coincida.

En producción el service worker ya guarda los archivos de la app, así que se puede abrir sin red.

## Correcciones incluidas

- **«Salir» sin conexión** se guardaba como cambio pendiente y, al volver la red, cerraba la sesión
  nueva. Ahora sesión, seguridad y sistema nunca se guardan para después (`NEVER_QUEUE`).
- La marca de «orden vista» ya no aparece como «cambio en espera».

## Pruebas

- `frontend/tests/offlineRead.test.mjs` (7 pruebas: rutas, llave, vigencia, limpieza, antigüedad,
  descripción de pendientes).
- Navegador: técnico con señal → sin señal → lista y detalle desde la copia con el aviso; servidor
  sin responder con señal; «Salir» sin red no queda en la cola; bandeja con conflicto → «Abrir
  orden».
