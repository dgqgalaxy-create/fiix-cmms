# Errores del sistema (v1.130)

Monitor de errores propio: todo queda en la base de datos de la planta, sin servicios externos.

## Qué hace

- **Servidor:** registra toda respuesta 5xx, las excepciones no capturadas y las promesas sin manejar.
  Si el controlador hizo `console.error(..., error)` antes de responder 500, se guarda la **pila real** de
  ese error.
- **Navegador:** la app envía los errores de JavaScript, las promesas rechazadas sin manejar y las
  pantallas que no pudieron cargarse (ErrorBoundary). No reenvía el mismo error en la misma pestaña y
  manda como máximo 10 por carga de página. Se ignora el ruido conocido (extensiones, `ResizeObserver`,
  cortes de red). Los archivos viejos tras una actualización se registran sin aviso.
- **Agrupación:** el mismo error (mismo origen, mensaje sin números ni ids y mismo lugar del código o
  la misma ruta) es **una fila** con contador, usuarios afectados, primera y última vez, versión y
  navegador.
- **Avisos** (campana y push a los administradores) cuando aparece un error nuevo o vuelve uno que se
  había marcado como resuelto. Máximo 5 avisos por hora.
- **Limpieza diaria:** resueltos de más de 90 días y cualquiera sin repetirse en 180 días.
- Si la base no responde, el monitor se pausa 60 s: nunca rompe una petición ni provoca más errores.

## Dónde se ve

**Configuración → Errores del sistema** (solo Administrador): abiertos, ocurridos y nuevos en 24 h;
filtros Abiertos/Resueltos/Todos y Servidor/Navegador; búsqueda por mensaje o ruta; detalle con la pila;
**Marcar resuelto**, **Reabrir** y **Resolver todos**.

La pantalla «Algo salió mal» ya dice que el administrador fue avisado automáticamente.

## Técnico

- Tabla `ErrorEvent` (huella única `fingerprint`).
- `backend/src/utils/errorMonitor.ts`: `captureError`, middleware `errorCaptureMiddleware` (con
  `AsyncLocalStorage` para asociar el `console.error` a la petición), `captureRequestException`,
  `captureProcessError`, `pruneErrorEvents`.
- `POST /api/system/client-errors` (sin sesión obligatoria; 20 por minuto por IP),
  `GET /api/system/errors`, `POST /api/system/errors/:id/resolve|reopen`, `POST /api/system/errors/resolve-all`.
- Frontend: `src/utils/errorReporter.ts` (instalado en `main.tsx`) y `ErrorBoundary`.
- Pruebas: `backend/tests/errorMonitor.test.cjs` y `backend/scripts/run-error-monitor-test.sh`.

## Primer hallazgo

Al probarlo apareció un error que ya existía: abrir una OT, un activo o un repuesto con un identificador
inválido responde 500 en lugar de «no encontrado». **Corregido en v1.133.0**: la API valida los ids y
responde 404 (ver [`calidad-codigo.md`](calidad-codigo.md)).
