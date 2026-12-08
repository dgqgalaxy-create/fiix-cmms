# Avisos, confirmaciones y navegación de ventanas (v1.131.0)

## Avisos y confirmaciones propios

La app ya no usa `alert()` ni `confirm()` del navegador: en el celular bloqueaban la pantalla,
mostraban la dirección del servidor y no seguían el tema oscuro.

- `frontend/src/utils/feedback.ts`
  - `notify(mensaje, tono?)`: aviso flotante (abajo a la derecha en escritorio, encima del menú
    inferior en móvil). El tono (`success`, `error`, `warning`, `info`) se deduce del texto si no
    se indica (`guessTone`). Duración según la longitud (`toastDuration`); se cierra con la ✕.
  - `confirmAction(texto | {message, title, confirmLabel, cancelLabel, tone})` → `Promise<boolean>`.
    Diálogo `role="alertdialog"`; Escape, el botón Atrás o clic fuera = cancelar.
- `frontend/src/components/feedback/FeedbackHost.tsx`: montado una vez en `App.tsx`.
- Migración: 82 `alert(` → `notify(` y 70 `confirm(` → `await confirmAction(...)`.

Código nuevo: usar siempre `notify` / `confirmAction`.

## Botón Atrás cierra la ventana abierta

`frontend/src/hooks/useBackToClose.ts`: al abrir una ventana (modal) se agrega una entrada al
historial; el botón Atrás del celular o del navegador cierra la ventana en lugar de salir de la
página. Las ventanas apiladas se cierran de una en una. Al cerrar con la ✕ se consume esa entrada
para que el historial quede limpio. Aplicado en `ui/Modal` y en las ventanas grandes (detalle de
equipo, usuario, artículo, catálogo, movimiento, alta de equipo, carga de trabajo, seguimiento de
solicitudes, turnos del personal) y en el diálogo de confirmación.

Correcciones de paso:
- `ItemModal` capturaba Escape aunque estuviera cerrado (robaba el Escape al detalle de equipo).
- `PersonnelShiftModal` no tenía animación de cierre ni Escape.

## Mi día (técnicos)

En **Inicio**, el técnico ve un panel con sus órdenes asignadas, en proceso, vencidas y urgentes
(cada tarjeta abre el listado filtrado) y la **siguiente sugerida** (`utils/myDay.ts`:
`pickNextOrder` prioriza en proceso → prioridad → vencidas → fecha límite → antigüedad).

## Fechas

Las fechas numéricas que dependían del idioma del navegador (`toLocaleDateString()` sin formato)
usan ahora `formatDate` / `formatDateTime` / `formatDateOnly` (dd/mm/aaaa, zona de la planta) en
carga de trabajo, desempeño del equipo, opciones de desarrollador, pendientes sin conexión,
tabla de equipos, contratistas, KPIs, resumen de órdenes y PDFs de desempeño y rol semanal.

## Accesibilidad

Las pestañas de Órdenes de Trabajo tenían el botón ⓘ dentro del botón de la pestaña (HTML
inválido: botón dentro de botón). Ahora la ⓘ va al lado.

## Pruebas

`frontend/tests/feedback.test.mjs` y `frontend/tests/myDay.test.mjs`.
