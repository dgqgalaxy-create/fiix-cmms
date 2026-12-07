# Registro de salidas

Tablero para saber **quién está registrando las salidas de inventario y quién no**.
No basta con contar salidas: alguien que registra 1 salida y se salta 10 se vería
«activo». Por eso se compara lo que cada persona registró contra el trabajo que hizo.

## Dónde está

- **Tablero:** Estadística → Registro de salidas (`/stats/inventory-compliance`).
- **Quién lo ve:** solo **ADMINISTRADOR** (menú y API). Se evalúa a los usuarios
  **activos** con rol **Técnico** o **Gestionador**.

## Métricas por persona

| Métrica | Cálculo |
|---|---|
| **OT cerradas** | OT `FINALIZADO` con `completed_at` en el periodo donde la persona está en `assigned_technicians`. |
| **Con salida / Sin salida** | De esas OT, cuántas tienen al menos una salida (`InventoryTransaction.amount < 0`) ligada por `work_order_id`, **registrada por quien sea** y en cualquier fecha. Si el supervisor capturó la salida por el técnico, la OT cuenta como registrada. |
| **Cobertura** | OT con salida ÷ OT cerradas. |
| **Cobertura del equipo** | Lo mismo sobre las OT únicas del equipo evaluado (una OT con dos técnicos cuenta una vez). |
| **Salidas** | Salidas que la persona capturó en el periodo (app e importadas de Sheets), su valor (`cantidad × unit_cost`) y cuántas no tienen OT ligada. |
| **Capturadas para otros** | Salidas que capturó en OT donde no estaba asignada. |
| **Días trabajados / ausencias** | Del módulo Horarios (`rosterSchedule.rosterDayFor`): patrón, excepciones y turnos explícitos. Ausencias: vacaciones (V), incapacidad (I), falta (F), permiso (PSG). El descanso o festivo (X) no cuenta como ausencia. |
| **Última salida** | Fecha de la salida más reciente de la persona, sin límite de periodo. |

## Semáforo

La cobertura se compara contra la del equipo porque no todas las OT llevan refacción
(inspecciones, ajustes). Reglas (`DEFAULT_COMPLIANCE_RULES` en
`backend/src/services/inventoryComplianceService.ts`):

| Estado | Regla |
|---|---|
| **No registra** (rojo) | 3 o más OT cerradas y ninguna con salida, o cobertura < 50 % de la del equipo. |
| **Revisar** (ámbar) | Cobertura < 80 % de la del equipo, o 1-2 OT cerradas y ninguna con salida (pocas para concluir). |
| **Registra** (verde) | Cobertura ≥ 80 % de la del equipo; o registró salidas sin haber cerrado OT. |
| **Ausente** (gris) | Sin OT ni salidas, ningún día trabajado y al menos un día de ausencia en Horarios. |
| **Sin actividad** (gris) | Sin OT cerradas ni salidas en el periodo. |

Cada fila trae `status_reason`, una frase que explica el estado y se muestra tal cual.

## Calidad del dato

- **Usuarios creados por la importación:** la importación de movimientos de Sheets crea
  un usuario inactivo cuando el correo de la fila no existe (`inventoryCsvImport.ts`).
  Si ese usuario tiene movimientos en el periodo, el tablero lo avisa: suele ser un correo
  mal escrito y esas salidas no se le cuentan a la persona real.
- **Movimientos fuera del equipo:** movimientos de administradores, observadores o
  usuarios inactivos.
- **Personas sin horario:** sin horario no se pueden distinguir vacaciones o incapacidades.

## API

| Ruta | Permiso |
|---|---|
| `GET /api/stats/inventory-compliance?period=30` | ADMINISTRADOR |
| `GET /api/stats/inventory-compliance?from=YYYY-MM-DD&to=YYYY-MM-DD` | ADMINISTRADOR |

`period` va de 7 a 365 días (por omisión 30). El rango máximo con `from`/`to` es un año;
`from` posterior a `to` responde 400.

## Archivos

- `backend/src/services/inventoryComplianceService.ts`: cálculo puro
  (`buildInventoryComplianceReport`, `classifyCompliance`) y carga desde Prisma
  (`computeInventoryCompliance`).
- `backend/src/controllers/inventoryComplianceController.ts`: periodo y respuesta HTTP.
- `frontend/src/pages/InventoryCompliancePage.tsx`: tablero, detalle por persona,
  tarjetas en celular y exportación a Excel/PDF.

## Pruebas

```bash
cd backend
npm test
```

`tests/inventoryCompliance.test.cjs` cubre rojo/ámbar/verde relativo al equipo, muestra
pequeña, ausencias desde Horarios, días trabajados de un patrón 4x4, salida capturada por
el supervisor, salidas sin OT, usuarios creados por la importación, validación del
periodo y el endpoint completo con Prisma simulado.
