# Calidad de código (v1.133.0)

## Lint con trinquete

El frontend arrastraba 416 errores de ESLint. Se corrigieron los que señalaban fallos reales y se
dejó un **trinquete** para el resto: el candado (`scripts/ci-gate.sh`) falla si algún archivo
tiene más errores de una regla que antes o si un archivo nuevo trae errores.

| | Antes | Ahora |
|---|---:|---:|
| Errores de ESLint (frontend) | 416 | 140 (v1.149.0; 225 en v1.133.0) |
| Hooks llamados de forma condicional (`rules-of-hooks`) | 3 | 0 |
| Refs escritas durante el render (`refs`) | 9 | 0 |
| Funciones usadas antes de declararse / mutaciones (`immutability`) | 14 | 0 |
| `Date.now()` en el render (`purity`) | 4 | 0 |
| `catch (e: any)` | 129 | 0 |
| Pendientes: `any` restantes / setState dentro de efectos | 237 / 123 | 13 / 127 (v1.149.0: tipos de órdenes, activos, usuarios y sesión) |

Uso:

```bash
cd frontend
npm run lint:ratchet                 # comprobar (lo hace el candado)
node scripts/lint-ratchet.mjs --update   # tras corregir errores: fijar la nueva línea base
```

La línea base es `frontend/lint-baseline.json` (errores por archivo y regla). Nunca se sube a
mano para «hacer pasar» el candado: se corrige el código.

Convenciones nuevas:

- `useLatest(valor)` (`hooks/useLatest.ts`) para leer el valor más reciente de una prop dentro de
  efectos y manejadores, en vez de `ref.current = valor` durante el render.
- Errores de la API: `catch (caught) { const err = asApiError(caught); … }` (`utils/apiError.ts`)
  en lugar de `catch (err: any)`.
- Parámetros intencionalmente sin usar: prefijo `_`.
- `uniqueId('prefijo')` (`utils/uniqueId.ts`) para llaves y nombres de archivo; no
  `crypto.randomUUID` (exige HTTPS y la planta también entra por `http://IP`).

## Correcciones que salieron de la limpieza

- **Hooks condicionales** en las ventanas de QR (mostrar, imprimir en lote, escanear): el hook iba
  después de `if (!isOpen) return null`; si la ventana se abría y cerraba sin desmontarse, React
  fallaba («Rendered more hooks…»).
- **Ids mal formados en la API** (`/api/work-orders/abc`): respondían 500 y quedaban como error del
  sistema. Ahora todas las rutas validan que los ids sean UUID (`middlewares/uuidParams.ts`,
  `router.param`) y la API responde 404 JSON; las rutas fijas como `/summary` siguen funcionando.
  Las rutas de API inexistentes también responden 404 JSON en lugar de la página HTML de Express.

## Archivos grandes divididos

| Archivo | Antes | Ahora | Piezas nuevas |
|---|---:|---:|---|
| `components/WorkOrderDetailModal.tsx` | 1 900 | ~1 600 | `workOrderDetail/WorkOrderPartsPicker.tsx` (repuestos, con su propio estado), `WorkOrderRcaSection.tsx` (árbol de fallas, tipado), `EvidenceThumb.tsx`, `workOrderTime.ts` (tiempos, con pruebas) |
| `pages/Dashboard.tsx` | 1 380 | 1 227 | `components/workOrders/WorkOrderTabs.tsx` (un solo manejador en vez de tres copias), `utils/workOrderListExport.ts` (rango de fechas, CSV y Excel, con pruebas) |

Comportamiento sin cambios, comprobado en el navegador (pestañas y URL, exportación CSV,
repuestos con validación de stock, árbol de fallas y tiempos en orden cerrada).

## Pruebas nuevas

- Backend: `tests/uuidParams.test.cjs` (ids válidos/ inválidos y rutas fijas posteriores).
- Frontend: `workOrderTime.test.mjs`, `workOrderListExport.test.mjs`.
