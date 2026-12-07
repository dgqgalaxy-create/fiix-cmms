# Jerarquía de equipos y horas estimadas (v1.126.0)

Dos funciones que se apoyan entre sí: saber **de qué equipo forma parte cada componente** (y sumar lo
que cuesta la familia completa) y saber **cuánto debería tardar cada trabajo** para planear la semana
y detectar preventivos mal dimensionados.

---

## 1. Jerarquía de equipos

### Qué resuelve

Antes un motor, una bomba y la inyectora donde están montados eran tres activos sueltos. Ahora un
equipo puede tener **componentes**, y esos componentes sus propios subcomponentes:

```
Planta 1 (zona)
└── Inyectora 4                    ← equipo principal
    ├── Motor principal            ← componente
    │   └── Rodamientos del motor  ← subcomponente
    └── Unidad hidráulica
```

- Máximo **5 niveles** por debajo de la zona/sección.
- No se permiten ciclos (un equipo no puede quedar debajo de uno de sus propios componentes).
- La zona y la sección siguen siendo la ubicación física; la jerarquía dice *de qué equipo forma parte*.

### Dónde se usa

| Lugar | Qué muestra |
|---|---|
| **Activos → tabla y tarjetas** | Debajo del nombre: «↳ de Inyectora 4» o «2 componentes». |
| **Detalle del activo → pestaña «Jerarquía»** | Ruta (Zona › Equipo › Componente), indicadores, árbol, últimas OT de la familia e historial de montajes. |
| **Encabezado del detalle** | «Componente de X» (enlace al padre) o «Equipo principal · N componente(s) directo(s)». |
| **Crear / editar activo** | Campo «Pertenece a (equipo padre)». Un componente nuevo hereda la zona y sección del padre. |
| **Detalle de OT** | «Componente de X» junto al activo, para saber a qué máquina pertenece. |

### Indicadores de la familia

En la pestaña **Jerarquía**, con periodo de **90 días**, **12 meses** o **Todo**:

- **Solo este equipo**: OT, abiertas, correctivas, OT con paro, horas de paro y costo (refacciones + servicios externos) del propio equipo.
- **Con sus componentes**: lo mismo sumando todos los componentes y subcomponentes, más el **MTBF estimado de la familia** (horas del periodo ÷ correctivas de la familia).
- **Árbol**: cada renglón suma lo del equipo y lo que cuelga de él, para ver de un vistazo qué componente concentra fallas o costo.

### Mover un componente («Cambiar equipo padre»)

Para cuando un motor se cambia de una máquina a otra, o un equipo se sube a principal.

1. Detalle del activo → **Jerarquía** → **Cambiar equipo padre**.
2. Elegir el nuevo padre (o «Ninguno» para que quede como equipo principal) y, opcional, el motivo.
3. Se mueve con todos sus subcomponentes.

Queda en el **Historial de montajes** (de dónde a dónde, quién, cuándo y motivo) y en la auditoría.
**Las OT pasadas no cambian**: siguen ligadas al componente, así su historial viaja con él.
Si se elimina un equipo padre, sus componentes quedan como equipos principales y se registra el
movimiento con el motivo «El equipo padre se eliminó».

**Permisos:** ver la jerarquía, cualquier usuario con acceso a activos; mover o agregar componentes,
quien tenga *Gestionar activos*.

### API

- `GET /api/assets/:id/hierarchy?period=90|365|all` — ruta, árbol con indicadores propios y acumulados, totales, OT recientes de la familia e historial de montajes.
- `PATCH /api/assets/:id/parent` `{ parent_id: string | null, note?: string }` — mueve el equipo (requiere `MANAGE_ASSETS`). No exige zona ni otros campos del activo.
- `GET /api/assets?parentId=…` / `?rootOnly=true` — filtrar componentes de un equipo o solo equipos principales.
- `POST/PUT /api/assets` aceptan `parent_id`.

---

## 2. Horas estimadas vs reales

### Qué resuelve

Cada OT y cada plan preventivo puede llevar **horas estimadas**. Con eso el sistema compara contra el
**tiempo real** que ya registra el cronómetro de la OT (Iniciar / Pausar / Finalizar) y responde:

- ¿Cuántas horas de trabajo tiene comprometidas cada técnico frente a las horas de su turno?
- ¿Qué tan cerca de lo estimado trabaja cada técnico (eficiencia)?
- ¿Qué preventivos están mal dimensionados?

> **Horas = tiempo de reloj de la OT**, no horas-hombre. Si dos técnicos trabajan juntos una hora,
> la OT registra 1 h.

### Quién estima

Solo **Administrador** y **Gestionador** capturan o cambian estimaciones (un técnico no se pone su
propia meta). Se aceptan decimales con punto o coma, mínimo 5 minutos y máximo 1000 h.

### Dónde se captura

- **Nueva OT**: campo «⏱ Horas estimadas».
- **Detalle de OT**: tarjeta «Horas estimadas vs reales» → **Estimar / Cambiar** (Enter guarda).
- **Plan preventivo**: campo «Horas estimadas por ejecución». Cada OT que genera el plan nace con esa estimación.

### Detalle de la OT

La tarjeta muestra, según el estado:

- *Pendiente*: «Estimado 2 h · aún sin iniciar».
- *En proceso*: «Lleva 1 h 33 min de 3 h · faltan 1 h 27 min» con barra que se pone ámbar al acercarse y roja al pasarse (se actualiza sola cada 30 s).
- *Finalizada*: real vs estimado y la eficiencia de esa OT.

### Planes preventivos: dimensionamiento

Nueva columna **Horas** en *Planes Preventivos*. Con las últimas 10 OT finalizadas del plan (mínimo 3)
se calcula la **mediana** del tiempo real y se compara contra lo estimado:

| Etiqueta | Regla |
|---|---|
| **Bien dimensionado** | real entre 75 % y 125 % de lo estimado |
| **Tarda más** | real > 125 % de lo estimado |
| **Tarda menos** | real < 75 % de lo estimado |
| **Pocas OT cerradas** | menos de 3 OT finalizadas para comparar |
| **Sin estimar** | el plan no tiene horas estimadas |

Si está mal dimensionado aparece **«Usar X h»** (la mediana redondeada a cuarto de hora): un clic
actualiza el plan y las OT pendientes que ya generó. Se usa la mediana para que una OT olvidada con el
cronómetro corriendo no distorsione la sugerencia.

### Carga de trabajo: horas comprometidas

En *Estadística → Carga de trabajo*:

- Tarjeta **Horas comprometidas**: horas que faltan de las OT abiertas estimadas contra las horas de turno del periodo (según Horarios).
- Columna **Comprometido** por técnico: horas restantes de sus OT estimadas ÷ sus horas de turno, con nivel *libre / normal / lleno / sobrecargado*. Indica cuántas OT suyas no tienen estimación (esas no suman).
- La **sugerencia** de a quién asignar usa el menor porcentaje comprometido cuando el equipo ya tiene estimaciones.
- En el detalle de órdenes de cada técnico se ve «X de Y h» por OT.

Horas restantes de una OT = estimado − real (nunca negativo).

### Desempeño del equipo: eficiencia

Nueva columna **Eficiencia** = horas estimadas ÷ horas reales de las OT cerradas en el periodo que
tenían estimación (100 % = tardó lo estimado; más de 100 % = terminó antes). Verde ≥ 90 %, ámbar ≥ 75 %.
El resumen muestra la eficiencia del equipo y qué porcentaje de OT tenía estimación.

La eficiencia es **informativa**: no entra en el índice de desempeño, porque depende de qué tan bien
se estimó. Úsala junto con el dimensionamiento de planes.

### API

- `PATCH /api/work-orders/:id/estimate` `{ estimated_hours: number | null }` — Administrador o Gestionador; 409 si la OT está anulada. Queda en auditoría.
- `PATCH /api/maintenance/plans/:id/estimate` `{ estimated_hours, apply_to_open?: boolean }` — con `apply_to_open` actualiza también las OT pendientes del plan.
- `GET /api/maintenance/plans` incluye `labor` (dimensionamiento) por plan.
- `POST /api/work-orders` y `POST/PUT /api/maintenance/plans` aceptan `estimated_hours`.

---

## Despliegue

Sin pasos manuales: el arranque ejecuta `prisma db push`, que agrega `Asset.parent_id`,
`WorkOrder.estimated_hours`, `MaintenancePlan.estimated_hours` y la tabla `AssetMove`, sin tocar datos.
Los activos existentes quedan como equipos principales y las OT/planes existentes sin estimación.

## Pruebas

- Unitarias: `assetHierarchy.test.cjs` (ciclos, profundidad, ancestros/descendientes) y `laborEstimate.test.cjs` (lectura de horas, tiempo real con cronómetro corriendo, eficiencia, dimensionamiento, nivel de compromiso).
- Integración: `scripts/run-hierarchy-estimates-test.sh` — crear componente, ciclo rechazado, profundidad máxima, mover con historial (también activos sin zona), borrar padre, indicadores acumulados, estimación de OT por rol, plan → OT generadas, «aplicar a pendientes», carga y eficiencia.
