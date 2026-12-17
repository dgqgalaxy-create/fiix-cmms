# Manual de Usuario - Manvik
*(Versión 1.154.0 - 17 de Diciembre, 2026)*

Este manual se mantiene alineado con cada release de la app (misma versión que `package.json` y el modal de novedades).

Manvik centraliza el ciclo completo del mantenimiento: reportar una necesidad, asignar responsables, documentar tiempos y refacciones, cerrar con evidencia y convertir el historial en indicadores para tomar decisiones.

Sus pilares son **Rapidez** (menos formatos y pasos), **Trazabilidad** (responsables, fechas, firmas, consumos y evidencias) y **Control** (permisos por rol y protección de acciones críticas). El flujo recomendado es:
1. **Reportar** la solicitud con activo, zona, descripción y prioridad.
2. **Asignar** técnicos y comenzar el seguimiento.
3. **Ejecutar** el trabajo, registrando tiempos, pausas, consumos y solución.
4. **Comprobar** el cierre mediante evidencia; la información alimenta historial y KPIs.

En celular, el temario del manual aparece como una barra horizontal deslizable. Toca un tema para mostrarlo debajo con una transición de entrada de derecha a izquierda. El encabezado, el temario y el botón **Volver** permanecen fijos; únicamente se desplaza la información del tema hasta el borde inferior, con un degradado superior que aparece progresivamente.

## 0. Operación diaria
- **Seguridad y rendimiento (1.56.26):** Las fotos/documentos en `/uploads` requieren sesión (la app adjunta el token automáticamente). Un usuario desactivado deja de poder usar la API aunque tenga un token viejo. Activos y Repuestos paginan en el servidor (20/página) con búsqueda. Los listados se actualizan con un pequeño retardo al recibir eventos en vivo (evita recargas en cascada).
- **Rol Observador:** Perfil de solo consulta para gerentes de otras áreas o auditores. Puede ver Inicio, OT, activos, inventario, checklists (lectura), horarios, calendario, KPIs, RCA, avisos/notas en lectura y usar **Mensajes**. No puede crear, editar ni eliminar nada operativo (ni comentarios en OT ni notas personales). No aparece en listas de asignación ni en la interfaz móvil de técnico. Lo crea un Administrador en Personal.
- **Inicio de sesión:** Si el usuario o la contraseña no son correctos, verás el mensaje **Contraseña o usuario incorrectos** en la misma pantalla (puedes reintentar de inmediato). No hay bloqueo por intentos fallidos en el login (el menú de Desarrollador sí bloquea tras 3 fallos). El login **no** muestra credenciales de prueba de forma permanente; solo tras **Vaciar base de datos** aparece un aviso con `admin@manvik.local` / `password123`.
- **Colaborar en OT en curso:** Si una orden ya está **En proceso** o **En espera** y tú no estás en la lista de asignados, no verás el desplegable de estado ni Pausar / Finalizar / Reanudar: solo **Unirme / Colaborar**. Al unirte aparecen las acciones. En **Pendiente** no aparece Unirme / Colaborar: solo **Aceptar orden** (te asigna al aceptar). En la interfaz móvil de técnico las acciones van en botones grandes (sin duplicar el desplegable).
- **Ayudas ⓘ (InfoTip):** En pantallas táctiles (y también en PC) el icono ⓘ abre una explicación breve (pestañas de Órdenes, folio, Stock crítico, KPIs, SLA, etc.).
- **Asignación masiva:** En Órdenes de Trabajo, **Asignar…** permite elegir varias OT abiertas y asignarles **técnicos o gestionadores** de una sola vez.
- **Turno actual (Inicio):** Panel con conteo por técnico de OT abiertas (pendientes / en proceso / en espera y avisos SLA). Un toque lleva a Órdenes.
- **Líneas paradas / racha (Inicio):** Chips L1–L5 por OT correctiva o preventiva abierta con paro de máquina; la racha y el **récord** siguen siendo solo correctivo (preventivos no reinician la racha).
- **KPIs — comparar semanas:** Periodo **Semana pasada** y, al ver **Esta semana**, franja de comparación vs la semana anterior.
- **Costos congelados (histórico):** Al **finalizar una OT**, el costo de cada refacción se guarda en ese momento (`unit_cost`) y ya no cambia si después actualizas el precio en inventario. Lo mismo aplica a movimientos de inventario y a la recepción de OC. Los totales de OT, KPIs de costos y gastos de activo usan ese snapshot (no el catálogo “de hoy”). `0` = se cerró sin precio de catálogo o costo cero; un precio positivo = el que tenía el repuesto al consumirse.
- **Órdenes de compra — costos y aprobación:** Al crear o en un borrador, el **costo unitario** se toma del inventario. Solo un **Administrador** puede modificarlo en la compra; si lo cambia, también se guarda en el artículo del catálogo. El Gestionador ve el precio precargado (solo lectura). **Aprobación:** solo un **Administrador** aprueba borradores; el Gestionador no puede autoaprobarse. Si un Admin crea la OC, queda **aprobada de inmediato**. **Precio congelado:** en aprobada/enviada/recibida/cancelada el costo de la OC ya no se actualiza si cambias el precio en inventario (queda el de esa compra; el catálogo puede mostrar otro precio “hoy”). En el detalle puedes tocar el código/nombre del ítem para abrir su ficha. En borradores: **Actualizar precios del inventario**.
- **Órdenes de compra — SAP y búsqueda (1.56.52):** En **Compras** puedes buscar por folio PO, proveedor, nombre/código de ítem, **SP (SAP)** u **OC (SAP)**. En el detalle (con permiso de compras) editas **SP (SAP)**, **OC (SAP)** y la **fecha estimada**; adjunta PDF/Word como **SP (SAP)**, **OC (SAP)**, **Cotización** u **Otro**. El listado muestra chips si hay SP/OC; la impresión incluye esos códigos. El folio interno `PO-####` no cambia. Tocar la **tarjeta o la fila** abre el detalle (no solo la flecha).
- **IVA en OC:** Los costos unitarios siguen **sin IVA**. En crear/editar OC eliges el **% IVA** (0, 8, 16 u otro). El sistema muestra subtotal sin IVA, monto de IVA y **total con IVA** (también en listado y PDF). Al recibir, el inventario usa el costo sin IVA.
- **Unidades de medida:** En **Configuración → Unidades de Medida** (Administrador). Al crear o editar una unidad eliges **enteros** o **decimales**. En cada repuesto eliges Unidad y **Cantidades** (Enteros / Decimales); movimientos, consumo en OT y OC respetan esa regla.
- **Comunicados al equipo:** usa **Mensajes** (la pestaña Avisos de Notas se quitó en v1.154.0).
- **Mensajes (chat interno):** En el menú **Mensajes**. Puedes abrir un chat **1:1** con otro usuario activo o crear un **grupo** eligiendo título y participantes. En hilos largos usa **Cargar mensajes anteriores** arriba del chat. Adjunta imagen o archivo (PDF/docs). El badge del menú muestra no leídos; también llegan notificaciones in-app y push. En **tus** mensajes verás palomitas: una = enviado al servidor, dos grises = entregado al dispositivo del otro, dos azuladas = leído (abrió el chat). En grupo, entregado/leído cuando **todos** los demás lo cumplen. Si llega un mensaje mientras usas otra pantalla, verás un **banner arriba a la derecha**, oirás un **tono corto** y el teléfono **vibra** (Android). Con **Notificaciones del dispositivo** activadas, el aviso del sistema llega en segundo plano. En móvil, al volver a la app el chat se reconecta solo. En **interfaz móvil**, el cuadro para escribir queda encima de la barra inferior. Solo los participantes ven cada conversación. Puedes **eliminar tus mensajes** en los primeros **10 minutos**; quedan como «Mensaje eliminado».
- **Comentarios en OT:** En el detalle de una orden, sección **Comentarios**. Quien pueda abrir la OT puede leer y escribir (texto + adjunto opcional). Los comentarios se actualizan en vivo si el modal está abierto; se notifica a asignados y creador. En el **listado de Órdenes** verás un contador y un adelanto del comentario más reciente (sin abrir el detalle).
- **Notas y pendientes:** En el menú lateral (con contador de abiertos) y tarjeta en **Inicio**. **Mis notas** son privadas (solo tú). **Pendientes operativos** solo los crean/editan **Administrador** y **Gestionador** (pueden asignarlos a técnicos u otros). El **técnico** asignado solo los ve y puede **completarlos** (sin editar ni eliminar). Ligados opcionalmente a OT o activo. Recordatorio: in-app + push (no Telegram).
- **Bitácora de auditoría:** Solo **Administrador**, en Opciones de Desarrollador. El histórico se guarda **sin límite** en la base de datos. En pantalla verás los últimos 50 eventos; puedes **descargar Excel** filtrando por fechas (Desde/Hasta, día México) o el **histórico completo**. Los imports **CSV** y **Google Sheets** quedan registrados (`IMPORT_CSV` / `IMPORT_SHEETS`, o `*_FAIL` si fallan): toca la fila para ver el detalle (conteos, fotos Drive, logos, etc.) aunque el aviso verde ya haya desaparecido.
- **Asignación offline:** Si ya entraste a la app con red al menos una vez, al quedar offline la lista de técnicos/gestionadores para asignar una OT sigue disponible (caché local).
- **Tiempo real:** Los listados y catálogos se actualizan casi al momento cuando otro usuario crea, edita o elimina datos (órdenes, inventario, activos, compras, checklist, turnos, RCA, zonas, usuarios, etc.). No hace falta pulsar F5.
- **Edición concurrente de OT:** Si abres una orden de trabajo, eres el editor. Quien abra la misma orden después la verá en **solo lectura** con el mensaje «En edición por {nombre}». Al cerrar el detalle (o si se pierde la conexión ~40 s), otro puede tomarla. Si dos intentan aceptar la misma orden a la vez, el segundo recibe un aviso de conflicto y debe recargar.
- **Folios FOL-####:** Cada orden recibe un folio automático e inmutable (`FOL-0001`, `FOL-0002`…). No se edita. En importación CSV se usa la columna `FOLIO` (acepta `FOL-####` o el número).
- **Códigos de refacciones MTTO-####:** Ya se generan así al crear el repuesto y el código queda bloqueado (no editable).
- **Consumo de refacciones desde la OT:** Al finalizar una orden, en «Repuestos a descontar del almacén» agrega las piezas usadas. La **cantidad debe ser positiva** (mayor a 0; no se permiten negativos ni cero — el sistema descuenta del almacén al cerrar). Valida stock, descuenta en una sola operación y liga el movimiento a esa OT. En el detalle de una OT finalizada verás los repuestos consumidos y el **costo de refacciones** de esa orden (montos en pesos mexicanos: `$1,234.56`). Si el catálogo no tenía costo al cerrar, el total usa el costo actual del repuesto (ya no se congela en $0).
- **Historial del activo de un vistazo:** Al abrir un activo (o escanear su QR) la pestaña **De un vistazo** muestra últimas OTs, fallas RCA frecuentes, PMs próximos/vencidos, stock crítico de repuestos del plan y costo acumulado (valor del activo + refacciones). Pasa el puntero sobre las etiquetas (icono ?) para ver la definición de RCA, PM y stock crítico.
- **Búsqueda global (Ctrl/Cmd+K):** Desde cualquier pantalla abre el buscador único para activos, repuestos, ubicaciones, folios FOL (p. ej. `FOL-0001`) y **zona** (p. ej. `L1`). Si la consulta coincide con una zona, aparece el atajo **Órdenes en zona…** que abre Órdenes ya filtradas. Al elegir un **repuesto**, abre su ficha en Inventario. En celular usa el icono de lupa en la barra superior.
- **Impresión masiva de QR:** En **Activos**, Inventario → **Repuestos** o Inventario → **Ubicaciones**, usa **QR masivo**, selecciona registros (incluidos todos los filtrados) e imprime una hoja con las etiquetas.
- **Aviso de actualización:** Si en GitHub hay una versión más nueva que la del servidor, aviso ámbar «Hay una versión nueva: vX»; el Administrador la instala desde ahí («Ver novedades y actualizar», ver Novedades v1.140.0). Si cerraste el aviso, búscala en **Info y Manual → «Buscar actualizaciones»**. Si el servidor ya se actualizó pero la pestaña sigue con cache vieja, se detecta y **recarga** (o banner azul «Recargar ahora»). Ese botón desregistra el service worker y limpia la caché de la app para tomar el build nuevo.
- **Si la versión no sube tras recargar:** prueba en este orden — (1) **Ctrl+Shift+R** (recarga forzada); (2) en Chrome/Edge → DevTools (F12) → Application → Storage → **Clear site data**; (3) Application → Service Workers → **Unregister**, luego recarga. En la app, Admin puede usar Opciones de Desarrollador → **Limpiar caché PWA** (cuando tras `./update.sh` o un aviso de actualización la PWA sigue en la versión vieja, con pantallas rotas o sin los botones nuevos).
- **Borrador de compra desde Stock Crítico:** En Inventario, la franja **Stock crítico** (debajo del encabezado) muestra cuántos ítems están bajo mínimo. Un toque filtra la lista; **sin proveedor** aísla los que faltan de proveedor; con permiso de compras, **Generar borrador OC** crea Órdenes de Compra en estado Borrador (una por proveedor, cantidad = lo faltante para llegar al mínimo). Revisa y avanza el flujo en **Órdenes de Compra**.
- **Recepción parcial:** En una OC **Enviada**, **Recibir…** pide la cantidad real por línea (puede ser menos, igual o más que lo pedido). Solo lo recibido entra al inventario como movimiento de entrada con **fecha = momento en que confirmas la recepción** (aunque el material llegue antes de la fecha pactada). Motivo `Recepción de Orden de Compra PO-…`. La OC se cierra como Recibida con histórico pedido vs recibido y dos totales (pedido / recibido). En **Inventario → Movimientos** busca `PO-` o `Recepción` si el listado está mezclado con fechas del CSV histórico.
- **Nueva OC:** La ventana es amplia (hasta ~92% de la altura de pantalla). Al elegir un **proveedor**, se abre el catálogo de sus refacciones en un panel con scroll (no un listado de 1–2 líneas). También puedes buscar por **nombre o código** sin elegir proveedor; al tocar el ítem se asigna su proveedor a la orden.
- **Cancelar OC:** Mientras no esté Recibida, usa **Cancelar Orden** (pasa a CANCELADA). No hay borrado físico hoy. Una OC **Recibida** no se puede cancelar (el stock ya entró).
- **PDF / Imprimir OC:** En el detalle de una Orden de Compra, **Descargar PDF / Imprimir** genera una hoja **Carta** vertical (21.6 × 27.9 cm, retrato) con proveedor, líneas, totales (pedido y, si está Recibida, también recibido) y, si existen, códigos **SP (SAP)** / **OC (SAP)**. Solo se imprime esa hoja — no el resto de la pantalla ni páginas en blanco al final.

## 1. Módulo Checklist: Campos Numéricos y de Texto
Las actividades del Checklist ahora son más flexibles:
- **Iniciar sin autoasignar:** Al **crear** o **abrir** el checklist del día no se asigna técnico: puedes verlo en solo lectura. Para editarlo y firmarlo pulsa **Iniciar checklist** (te asigna a ti). Si otro técnico ya lo inició, verás «Asignado a …» y no podrás editar ni enviar. En el listado, **Continuar** aparece solo si eres el técnico asignado; si no, **Ver**.
- **Traspasar responsabilidad:** Si eres el técnico asignado de un checklist en borrador (sin traspaso pendiente), usa **Traspasar** y elige a otro usuario. El destinatario ve un aviso para **Aceptar** o **Rechazar**; hasta que acepte solo puede verlo en lectura. Tú puedes seguir editando o **Cancelar traspaso** mientras esté pendiente. Al aceptar, pasa a ser el técnico asignado (puedes Continuar / Firmar). Hay notificación in-app al ofrecer, aceptar, rechazar o cancelar.
- **Tipo por tarea (Catálogo):** En Configuración → Catálogo de Checklist, cada pregunta tiene un selector **Check / Número / Texto**. Check usa OK/Falla/N/A; Número y Texto muestran un campo para capturar lecturas. El cambio aplica a los checklists nuevos.
- **Columnas / máquinas:** En el mismo catálogo, el campo **Columnas** define cuántas líneas (L1, L2…) tendrá el formulario (1 a 12). Si agregas una máquina, aumenta el número; el siguiente checklist diario ya mostrará la columna nueva. Los checklists ya creados conservan el número con el que se generaron.
- **Campos Mixtos:** Además de los clásicos checks (✔️/❌), algunas actividades específicas (como temperatura o lecturas de agua) mostrarán un pequeño campo de texto.
- **Uso:** Simplemente haz clic en la línea correspondiente y teclea el valor numérico (ej. 45.5) o un texto corto. El sistema guardará la información tal como si fuese un check tradicional.
- **Envío completo obligatorio:** No puedes firmar y enviar si falta algún check o lectura (número/texto) en alguna línea. Si marcas una **cruz (falla)** en una fila, la **observación de esa fila es obligatoria**. Con palomita o N/A, la observación vacía se rellena sola con **N/A** al enviar.
- **Imprimir / PDF:** Solo cuando el checklist ya está **enviado/firmado** o **revisado** (no en borrador). El PDF se genera en **una hoja Carta vertical** (21.6 × 27.9 cm) con la matriz completa.
- **Incumplimiento (autocierre):** Al pasar la medianoche (hora México), si el checklist del día no se envió (o ni siquiera se creó), queda en estado **Incumplimiento** y **ya no se puede editar ni enviar**. Si no tenía técnico, un **Administrador** puede asignarle uno (el estado sigue en Incumplimiento). Solo el **técnico asignado** puede **Solicitar continuar**; un **Administrador** debe **Aprobar** (o Rechazar). Al aprobar se reabre en borrador para completarlo y enviarlo con normalidad.
- **Recordatorio Telegram:** Si el checklist del día no se crea o no se envía, el sistema avisa por Telegram en horario laboral (por defecto 10:00, 14:00 y 16:00, hora México).
- **Configuración:** Para restaurar el listado estándar (con temperaturas en Número y lecturas de agua en Texto), ve a Configuración → Catálogo de Checklist y pulsa **"Restaurar por Defecto"**.

## 2. Módulo Inventario: Mejoras y Restricciones
Se han mejorado las reglas del almacén para prevenir errores y mejorar la fluidez:
- **Stock inicial al crear:** Al dar de alta un repuesto puedes indicar un **Stock inicial**. Si es mayor a 0, el sistema crea automáticamente un movimiento de **entrada** con motivo `Levantamiento de inventario (stock inicial)` (queda en el historial). En **editar**, el stock es solo lectura: para cambiarlo usa **Registrar movimiento** (entrada/salida).
- **Descontinuado:** En la ficha del repuesto puedes desmarcar la casilla de activo; el listado y el Excel muestran el estado como **Descontinuado** (conserva historial y movimientos; no se borra el registro).
- **Listas con búsqueda:** En toda la app, los campos desplegables para elegir de una lista (categoría, proveedor, zona, equipo, solicitante, técnico, RCA, filtros de Órdenes/Inventario/KPIs, etc.) permiten escribir para filtrar las opciones.
- **Logos de proveedores:** En **Inventario → Proveedores**, cada tarjeta muestra el logo (parte superior) y los datos de contacto abajo. Al crear/editar un proveedor puedes subir una imagen; se guarda en `uploads/vendors/` y entra en el respaldo de fotos (`uploads_….tar.gz`) junto con el resto de `uploads/`.
- **Import logos de proveedores:** Misma prioridad que fotos de repuestos: **Vendors_Images.zip** (Opciones de Desarrollador → Inventario) → carpeta Drive `GOOGLE_DRIVE_VENDORS_FOLDER` (si marcas «Fotos desde Google Drive») → `data/Vendors_Images/` en el servidor. Empareja por ID (`83a52293.Logo.170018.png`). Los logos `https://…` del CSV se conservan si no hay archivo local.
- **Cantidades Flexibles (Decimales y Enteros):** Al registrar movimientos puedes usar cantidades decimales (ej. 0.5 litros o metros) tecleando el valor. Por otro lado, usar los botones (+/-) ajustará la cantidad de 1 en 1 (enteros).
- **Acceso Ágil para Técnicos:** El botón "Registrar Movimiento" se encuentra disponible directamente en la vista principal de Repuestos, sin necesidad de cambiar a la pestaña de historial. En celular, **Nuevo** / **Excel** / **Movimiento** comparten la misma fila y tamaño; en escritorio los tres botones tienen altura y ancho mínimos iguales. En el **detalle del repuesto**, el botón naranja **Registrar movimiento** también lo ven Técnico y Gestionador (no solo Admin): por defecto solo puedes registrar **salidas (OUT)**; si tu rol tiene el permiso **Registrar Entradas de Inventario**, el mismo modal permite **entradas (IN)**.
- **Guardado Silencioso:** Los registros de movimientos, así como las creaciones de repuestos, ahora se sincronizan en segundo plano sin mostrar pantallas de carga molestas.
- **Validación de Stock Mínimo:** El sistema ya no permite configurar un stock mínimo igual a 0.
- **Bloqueo de Inventario Negativo:** Si intentas sacar más piezas de las que existen actualmente, el sistema bloqueará la operación con una alerta.
- **Movimientos sin conexión:** Puedes registrar **salidas (OUT)** y **entradas (IN)** sin señal; se guardan en el dispositivo y se aplican al recuperar conexión (sin duplicar el mismo movimiento).
- **Paginación (Movimientos):** El listado de movimientos pagina en el **servidor** (20 por página). Al buscar, filtrar por tipo o cambiar el orden se vuelve a la página 1. El historial de un repuesto (ficha) se carga solo para ese ítem y también pagina.
- **Área táctil:** En Inventario, los botones de escaneo QR y las acciones de cada fila (movimiento / QR / editar) tienen un área mínima amplia para dedo.
- **Ubicación Automática:** Si creas un nuevo repuesto o importas un CSV sin definir lugar, el sistema lo agrupará bajo la ubicación "Sin Asignación".
- **Ver Detalle desde Categorías, Ubicaciones y Proveedores:** Al abrir el detalle de una Categoría, Ubicación o Proveedor, la lista de "Repuestos Asociados" ahora es clickeable: selecciona cualquier repuesto de esa lista para abrir su ficha completa de detalle, igual que si lo hubieras abierto desde la pestaña de "Repuestos".
- **Navegar entre repuestos:** Con la ficha de un repuesto abierta (desde la lista de Inventario), usa las flechas ← → del teclado o los botones del encabezado para pasar al anterior/siguiente según el filtro y orden actuales. Mientras editas un campo de texto las flechas no cambian de ítem.
- **Detalle vs edición:** Al hacer clic en un repuesto se abre en **solo lectura**. Admin/Gestionador pueden editar con el botón **Editar** de la fila de acciones o el **Editar** junto a **Registrar movimiento** dentro de la ficha.
- **Exportar Excel:** En la pestaña Repuestos, el botón **Excel** descarga un `.xlsx` con los ítems según el filtro y orden actuales (código, nombre, categoría, ubicación, proveedor, stock, mínimo, etc.).
- **Exportar Excel (Movimientos):** En la pestaña Movimientos, el botón **Excel** descarga **todo** el historial que coincide con la búsqueda, el tipo (entradas / bajas) y las fechas seleccionadas, no solo la página visible. Si no eliges fechas, incluye el historial completo. El archivo respeta el orden actual de la tabla y el rango de fechas aparece en el nombre del archivo.
- **Búsqueda y QR en Ubicaciones:** La pestaña "Ubicaciones" ahora tiene barra de búsqueda (por nombre o código) y botón de escaneo QR, igual que la pestaña de Repuestos. Cada tarjeta de ubicación incluye un botón "Ver / Imprimir QR" para generar el código de esa ubicación física; al escanearlo se abre automáticamente el detalle con todos los repuestos que contiene.
- **Stock Crítico accionable:** La tarjeta superior indica la cantidad de ítems bajo mínimo. Haz clic en ella para filtrar la lista (puedes quitar el filtro con la pastilla). Con permiso **Gestionar compras**, usa **Generar borrador OC** para crear borradores de Orden de Compra agrupados por proveedor. Ya no hace falta el filtro duplicado junto a la búsqueda ni descargar una lista .txt.

## 3. Módulo Calendario (Roster)
- **Corrección de Incidencias:** Se ha resuelto el problema que impedía guardar incidencias como (Falta, TXT, Vacaciones, etc.). Ahora basta con elegir la incidencia de la lista desplegable en el día del empleado y el sistema guardará la excepción inmediatamente.

## 4. Módulo Inicio

Pantalla de resumen operativo (antes mezclada con el listado de órdenes). Es la pantalla de entrada al abrir el sistema en una sesión nueva. De arriba abajo:
- **Encabezado:** fecha de hoy y el botón **N en turno ahora** (técnicos y gestionadores dentro de su horario según Horarios y la hora de planta). Tócalo para ver los nombres y su turno.
- **Mi día (Técnico):** tus órdenes asignadas, en proceso, vencidas y urgentes, la **siguiente sugerida** y la lista **Mis órdenes abiertas** (hasta 5: primero las que están en proceso, luego por prioridad). **Ver todas** abre tus órdenes.
- **Requiere atención ahora:** solo aparece lo que tiene algo pendiente; si no hay nada se muestra en verde **Todo en orden**. Administrador y Gestionador ven **SLA vencido**, **Urgentes abiertas**, **Sin asignar** y **SLA en riesgo**; todos ven **Preventivos vencidos** / **Preventivos vencen hoy** (abre Planes), **Checklist de hoy sin iniciar / sin enviar** (abre Checklist diario, si el módulo está activo) y **Repuestos bajo mínimo** (abre Inventario ya filtrado en stock bajo, si el módulo está activo). Quien puede aprobar órdenes ve además **Esperando aprobación**. Urgentes, Sin asignar y Esperando aprobación abren una ventana con la lista; SLA abre Órdenes de Trabajo con el filtro. El título de la pestaña muestra `(N) Manvik` cuando hay críticas y puedes activar/desactivar **Sonido al llegar OT críticas** (se guarda en el navegador).
- **Hoy:** **Creadas hoy**, **Cerradas hoy**, **En proceso ahora** (con quién) y **Abierta más antigua** (días que lleva abierta; tócala para abrirla). Todo en hora de planta.
- **Escáner QR:** Al leer un código suena un bip corto. Las etiquetas nuevas usan prefijo `GTZ-ASSET` / `GTZ-ITEM` / `GTZ-LOCATION`; las etiquetas antiguas con otro prefijo siguen funcionando.
- **Turno actual:** Debajo de Líneas paradas, lista por técnico con turno hoy: pendientes / en proceso / en espera y avisos SLA («N en riesgo», «N vencidas»; en celular se abrevian R y V con su leyenda). Toca una fila para ir a Órdenes.
- **Pulso al actualizar cifras:** Cuando cambia un número de las tarjetas del resumen, de «Hoy» o de «Requiere atención ahora» (p. ej. por una OT nueva en tiempo real), la cifra late una vez de forma suave; no anima toda la tarjeta.
- **Pareto de problemas frecuentes** (correctivo) y distribución visual de mantenimiento. La gráfica de dona muestra el total en el centro y desglosa cada tipo con cantidad, porcentaje y barra comparativa; al pasar el cursor, la etiqueta del segmento se muestra al frente sin encimarse con el total central.
- **Filtro de fechas** para el resumen (o modo histórico si no hay rango). El selector, las tarjetas y la distribución de mantenimiento están dentro del marco **Resumen por periodo**, indicando claramente qué elementos afecta. El marco se pliega con **Ocultar** y se abre con **Mostrar** (queda recordado en ese navegador); plegado muestra solo el rango y el total. Para técnicos empieza plegado.
- **Excel del periodo:** el marco **Resumen por periodo** incluye un botón **Excel** que descarga un archivo `.xlsx` con las cifras del rango seleccionado (tarjetas, pendientes por prioridad y distribución de mantenimiento) y una hoja con todas las órdenes creadas en ese periodo. Sin fechas incluye el histórico completo; el archivo respeta el filtro y no se limita a lo visible en pantalla.
- **Tarjetas de estado:** **Total recibidas** es únicamente informativa y muestra la cifra general con mayor énfasis (no incluye órdenes invalidadas). La explicación de cada tarjeta aparece al pasar el cursor. Pendientes, En Proceso, Pausadas, Finalizadas e Invalidadas sí abren **Órdenes de Trabajo** con el filtro correspondiente.
- **Órdenes finalizadas esta semana:** Debajo del resumen, un bloque visible para todos los roles con el total de la semana actual (Lunes a Domingo), gráfica por día y listado de las OT cerradas. Al hacer clic en una fila se abre su detalle.

### Notificaciones (campana)
Al seleccionar una notificación de nueva solicitud, el sistema abre directamente el detalle de esa orden en **Órdenes de Trabajo**.

- **«Te asignaron la orden …»:** cuando un Administrador o Gestionador te asigna una orden (al crearla o al editar los técnicos), te llega este aviso **solo a ti**, con el título, la prioridad y quién te la asignó. Si ya tienes activadas las notificaciones del dispositivo, llega también al celular aunque la app esté cerrada (y si el teléfono estaba apagado o sin señal, llega al reconectarse durante las siguientes 24 h). Si te asignas tú mismo (aceptar o unirte), no hay aviso. Quien recibe «Te asignaron…» no recibe además el aviso general de orden nueva.

### Notificaciones del dispositivo (Web Push / PWA)
Avisos del sistema operativo aunque la pestaña esté en segundo plano (nuevas OT, órdenes que te asignan y recordatorios/escalamientos SLA). **No sustituyen** la campana ni Telegram: son un canal extra.

- **Cómo activar:** campana (interruptor abajo) o **Configuración → Apariencia → Notificaciones del dispositivo**. El navegador pedirá permiso; hay que **aceptar**.
- **Requisitos:** sitio en **HTTPS** (o localhost). En **iPhone/iPad**: instala la app en Inicio (Compartir → Añadir a pantalla de inicio) e iOS **16.4+**; en Safari sin instalar no hay push.
- **Desactivar:** el mismo interruptor quita la suscripción de ese dispositivo. Sin opt-in no recibirás push.

## 5. Módulo de Órdenes de Trabajo

Gestión de solicitudes (listado), sin el resumen gráfico:
- **Vistas:** **Vista General** (abiertas de planta: Pendiente / En proceso / En espera), **Mis Órdenes** (solo las tuyas, sin filtros) y **Cerradas** (Finalizado / Anulado).
- **Paginación:** las tres pestañas paginan en el **servidor** (20 por página).
- **Búsqueda y filtros** por estado, fecha, prioridad, equipo, **solicitante**, **zona** (barra «Buscar equipo, folio, zona…») y ordenamiento.
- **Acciones rápidas en tarjetas (Admin / Gestionador):** Si la OT no tiene personal, toca **Sin asignar** para abrir el detalle enfocado en **Personal asignado**. El icono de **calendario** (tarjeta o columna Fecha) abre **Calendario** con esa OT lista para agendar. Los técnicos ven las etiquetas solo informativas.
- **Exportar:** Excel/CSV/PDF (**Carta** horizontal, tipografía compacta). Incluyen **Falla**, **Solicitante**, **Tipo** y **Paro máquina**; mismos filtros que la tabla. En el **PDF**: columnas **Sol.** / **Ini.** / **Fin** (dd/mm/aa); **Falla / Equipo** usa el ancho restante y muestra el texto completo (sin recorte a 2 líneas).
- **Foto visible en tarjetas y tabla web:** En celular, tablet y escritorio, las órdenes que incluyen una foto de la solicitud la muestran como un fondo progresivo de izquierda a derecha y un indicador de cámara. Las órdenes sin foto conservan su diseño habitual; selecciona cualquier orden para consultar la evidencia completa.
- **Atrás en celular:** Al abrir el detalle de una orden, el botón o gesto Atrás del teléfono cierra ese detalle y te deja en el listado de Órdenes de Trabajo. Solo vuelve a Inicio si esa era la pantalla anterior (por ejemplo, si entraste desde el resumen).
- **Navegación entre órdenes:** En el detalle, las flechas ← → (o los botones del encabezado) pasan a la orden anterior/siguiente según la lista filtrada y ordenada que estés viendo.
- **Evidencias:** Las fotos Antes/Después se muestran en miniaturas de tamaño fijo; toca una para ampliarla.
- **Actualización Automática:** Si alguien genera una orden desde el *Portal de Solicitantes*, ya no necesitas recargar la página; aparecerá instantáneamente.
- **Aceptar una orden como Administrador o Gestionador:** Abre una orden **Pendiente**, elige **Aceptar orden** en el desplegable de estado y sube la fotografía de evidencia “Antes”. Si no seleccionas ningún técnico, la orden se asignará automáticamente a tu usuario para que puedas atenderla.
- **Ciclo de estado (acciones claras):** Pendiente → **Aceptar y continuar** (pasa a En Proceso). En Proceso → **Pausar** o **Finalizar**. En Espera → **Reanudar**. En móvil, si ya hay foto Antes, al aceptar se guarda solo (sin diálogo extra); si falta, al subirla también se guarda. Puedes deshacer si te equivocaste antes de guardar.
- **Stock crítico:** En **Inventario** la franja rosa lista ítems al mínimo; con permiso de compras puedes **Crear borrador OC desde críticos** (uno por proveedor; omite sin proveedor o ya en OC abierta). En **Inicio** hay tarjeta de stock crítico que lleva al filtro.
- **Órdenes finalizadas:** No se pueden eliminar ni anular. En el detalle, el estado aparece como etiqueta informativa y el personal que intervino se muestra como lista (sin checkboxes). Las fechas/horas de inicio y fin se muestran en hora de planta (**America/Mexico_City**). Si la OT se importó con fecha de finalización, al pasar a Finalizado **no se pisa** esa hora.
- **Asignación opcional al aceptar:** Los Administradores y Gestionadores conservan visible la sección **Personal asignado** mientras la orden está abierta. La lista incluye **Técnicos y Gestionadores** activos. Pueden seleccionar uno o varios antes de guardar; si dejan la lista vacía, se aplica la autoasignación descrita arriba. Lo mismo aplica al crear OT y a **Asignar…** (masivo).
- **Vista para Técnicos:** Los técnicos pueden atender las órdenes que tengan asignadas, pero no pueden modificar la asignación de personal.
- **Interfaz móvil:** Preferencia de cada usuario (Técnico, Gestionador o Administrador) en el menú lateral → **Interfaz móvil**. En celular activa barra inferior (Mis OT, Escanear, Inventario, Inicio) y botones grandes en órdenes. En técnicos está on por defecto; en admin/gestionador hay que activarla.
- **Funciona sin conexión:** Aceptar, pausar, finalizar o reanudar una orden se guarda en el dispositivo aunque no haya señal (Wi-Fi/datos) y se sincroniza solo en cuanto vuelve la conexión. También puedes **editar y enviar el checklist diario** sin señal (crear el checklist del día sí requiere conexión la primera vez). En Inventario, las **salidas (OUT)** se encolan sin señal; las **entradas (IN)** requieren conexión. Al sincronizar bien verás un aviso verde breve («Sincronización completa (N cambios)»); si algo falla, el aviso indica cuántos fallaron y un motivo corto (p. ej. 401, 409, red) con **Reintentar** o **Descartar**. Si el aviso se queda atascado, usa **Descartar** en el propio aviso o **Configuración → Opciones de Desarrollador → Descartar cola offline** (también limpia fotos pendientes en el dispositivo). Las listas (GET) siguen cargando aunque haya cola pendiente. Si finalizas subiendo fotos sin conexión, el estado, las notas y las **fotos** se guardan en el dispositivo y se suben solas al recuperar la señal.
- **Escanear QR en celular:** si entras por `http://IP` (sin HTTPS), el navegador bloquea la cámara en vivo; usa **Elegir foto / galería**. Con HTTPS o localhost la cámara en vivo sí funciona. Al escanear una **ubicación** (p. ej. `E2-0`) o un repuesto, la app abre el detalle correspondiente en Inventario (con los repuestos de esa ubicación). En desarrollo, Vite admite el hostname local `lpet-cmms` y nombres Tailscale `*.ts.net`.
- **Servidor Ubuntu:** checklist en el README («Servidor nuevo»). Primero SSH + `git clone`; luego `./install.sh` (recomienda **S** a PM2 al reiniciar y **nginx + healthcheck**; ufw/Telegram/Tailscale opcionales; genera **VAPID** para notificaciones del dispositivo si faltan). En producción UI+API en **:3000** (contenedor Docker `app`); con nginx o Cloudflare Tunnel, **puerto 80/443**. Actualizaciones: `./update.sh` (conserva `.env` y `uploads/`; completa VAPID si faltaba; pregunta nginx solo en modo interactivo). Si Git informa `Cannot fast-forward to multiple branches`, fija `branch.main.merge` a `refs/heads/main` y repite `git pull --ff-only origin main`; detalle en el README.
- **Alertas si el servidor cae:** Con Telegram configurado, un cron externo y una comprobación interna avisan al grupo si la API (contenedor Docker) o Postgres no responden (sin spamear: solo al caer y un recordatorio cada varias horas). Detalle en el README.
- **Notificaciones Telegram:** Tanto las órdenes creadas desde **+ Nueva Orden** como las del **Portal de Solicitudes** (`/request`) disparan alerta a Telegram cuando la opción está activada en Configuración. Las alertas de caída del servidor usan el mismo bot/grupo.
- **Opciones de Ordenamiento:**
  En los filtros superiores, puedes elegir cómo organizar tus OTs:
  - `Más recientes primero`: Las órdenes se acomodarán colocando los folios más nuevos en la parte superior.
  - `Más antiguos primero`: Verás los folios más rezagados primero.
  - `Por Prioridad`: Coloca hasta arriba aquellas marcadas como *URGENTES*.

### Portal de Solicitudes (`/request`)
Formulario público para reportar fallas. Es el mismo diseño que **+ Nueva Orden**, con estas diferencias:
- No permite asignar técnicos.
- Permite adjuntar una foto opcional (cámara o galería); no es obligatoria para enviar. En celular la foto se optimiza antes de subirla y, si el navegador se reinicia al abrir la cámara, el formulario recupera el borrador para que no pierdas lo capturado.
- El solicitante se elige de un desplegable; si no aparece tu nombre, elige **Otro (escribir nombre)...** y escríbelo.

## 6. Módulo de Personal (Directorio)

La sección de "Usuarios" se dividió para mayor control:
- **Personal Interno:** Administradores, gestionadores y técnicos que entran con contraseña.
- **Catálogo de Solicitantes:** Aquellos que solo piden mantenimiento vía portal público. 

**Nuevas características:**
- **Buscador rápido:** Escribe un nombre y la lista se reducirá automáticamente.
- **Ocultar/Ver inactivos:** Por defecto, los usuarios dados de baja no estorbarán en la lista. Puedes revelarlos con el botón de "Ver Inactivos" (icono de ojo).
- **Ver desempeño:** Las tarjetas de técnicos y gestionadores tienen un enlace para abrir su desempeño individual. Al volver, regresas a Personal y se conservan la pestaña, búsqueda, vista y filtro de inactivos.
- **Protección de datos:** Ya no es posible eliminar a técnicos o personal si ya tienen órdenes de trabajo o salidas de inventario a su nombre. Para quitarles acceso, solo dales clic y desmarca la casilla "Usuario Activo".

## 7. Configuración de Roles y Permisos

El menú **Configuración** aparece si el rol tiene el permiso **Ver Configuración**:
- **Administrador:** ve todas las secciones (Notificaciones, SLA, Apariencia, Desarrollador, catálogo/UOM y Roles y Permisos según otros permisos).
- **Gestionador** y **Técnico:** solo ven **Apariencia** (tema, notificaciones del dispositivo e interfaz móvil de su cuenta).

Para los administradores, modificar lo que puede hacer cada rol:
- Entra a **Configuración → Roles y Permisos**.
- Enciende o apaga los interruptores según necesites.
- **¡No hay botón de guardar!** El sistema implementa un auto-guardado automático. Un pequeño icono de carga confirmará instantáneamente que los datos se han grabado en el servidor de forma segura.

**Permisos nuevos relevantes:**
- **Ver Árbol de Fallas:** disponible para todos los roles (consulta).
- **Editar Árbol de Fallas:** solo Administrador y Gestionador pueden agregar o activar/desactivar elementos.
- **Ver Configuración:** controla el acceso al módulo; el alcance de pestañas depende del rol (ver arriba).

### Árbol de Fallas (RCA)
- Su jerarquía es **Problema → Causa → Solución**.
- Al finalizar una orden **correctiva**, el RCA es **opcional**: si el caso no está en el catálogo, deja vacío el árbol y cierra con notas/evidencia; Admin/Gestionador pueden ampliar el catálogo después. Así se evita elegir una opción incorrecta solo para poder guardar.
- En celular, selecciona primero el Problema; la pantalla avanzará automáticamente a Causa y luego a Solución.
- La franja superior muestra el paso actual y la ruta elegida. Puedes tocar un paso anterior o usar **Volver al paso anterior** para corregir la selección.
- “Solución” es el nuevo nombre visible del catálogo que internamente conserva compatibilidad con los registros históricos de remedios.

## 8. Módulo KPIs y Metas

Panel de indicadores de mantenimiento:
- **Periodos:** incluye **Esta semana**, **Semana pasada**, mes, año, últimos 12 meses e histórico. Al elegir **Esta semana**, aparece una franja de comparación vs la semana anterior (órdenes, finalizadas, MTTR, SLA, backlog).
- **Salud de planta:** Disponibilidad, MTTR (solo correctivas, en horas) y Backlog (órdenes abiertas ahora).
- **Ejecución:** OT finalizadas del periodo, tiempo de respuesta, cumplimiento de meta MTTR y retrabajo.
- **Ventana de retrabajo:** puedes elegir 2, 3, 7 o 14 días (por defecto **2**), o escribir un valor personalizado (1–90). Cuenta como retrabajo una correctiva finalizada si el mismo equipo tuvo otra correctiva cerrada en los N días previos a la creación de la orden (mismo problema si está capturado).
- **Gráfica MTTR/MTBF:** el eje horizontal son los meses/periodos; el vertical son **horas**. MTTR = tiempo medio de reparación (más bajo mejor); MTBF = tiempo medio entre fallas de flota (más alto mejor). La leyenda aparece arriba para no tapar el eje.
- **MTTR/MTBF por línea (L1–L5):** panel con el mismo selector de periodo que muestra, por línea, los **paros** (correctivos con máquina detenida), el **MTTR** (promedio de reparación de los paros finalizados) y el **MTBF** (días del periodo × horas/día × 1 zona de la línea ÷ correctivas levantadas de la línea). Haz clic en una línea para desglosar sus equipos (paros, MTTR y MTBF por equipo) y clic en un equipo para ver el detalle de sus paros. El export de Excel incluye la hoja «MTTR-MTBF por linea» y, si hay un desglose abierto, «Equipos <línea>».
- **Semáforo:** cada tarjeta muestra meta, barra de avance y estado En meta / Cerca / Fuera.
- **Metas:** se configuran en horas, % u órdenes (ya no en milisegundos). Requiere permiso de gestionar KPIs.
- **Exportar Excel:** el botón **Excel** descarga un `.xlsx` del periodo con hojas Resumen, Top fallas, Costos por equipo, Técnicos y Tendencia. **Imprimir** sigue generando la vista para PDF/impresión.
- **Dashboard de técnicos:** complemento operativo a los KPIs de planta. Muestra:
  - **Carga del día:** órdenes abiertas asignadas (pendiente + en proceso + en espera).
  - **OTs pausadas** y **tiempo en espera** acumulado (reloj desde que se pausó la orden).
  - **Productividad semanal** (lunes–domingo): órdenes finalizadas y horas de labor registradas al cerrar.
  - Tabla por técnico (incluye también Fin./Proc./Pend. del periodo seleccionado) y gráfica top 8 de la semana.
- **Desempeño individual:** Abre el detalle desde el nombre del técnico en KPIs y Metas, o desde **Personal → Ver desempeño**. Incluye indicadores del periodo, tendencias mensuales, ranking del grupo e historial de OT. Puedes filtrar por varias zonas, activo, tipo y estado; ordenar el historial por tiempo de respuesta o reparación, en ambos sentidos; seleccionar una OT para abrir su detalle y descargar un informe PDF. El ranking considera técnicos y gestionadores activos, excluye administradores y cuenta una orden compartida para cada persona asignada. Al volver, regresa al módulo desde el que se abrió.
- **Calendario (pendientes):** la lista lateral de OT pendientes sin programar requiere el permiso **Administrar Calendario**. En **escritorio** arrastra con el ratón sobre el día/franja; en **tablet/celular** desliza la lista con normalidad, y para agendar arrastra desde el icono **≡** de la tarjeta hacia el día (o franja) y suelta. Toca el texto de la tarjeta para abrirla. En móvil la lista está debajo del calendario. El módulo usa la misma URL del API que el resto del sistema (host del servidor), no `localhost`.
- **Usuarios en línea:** en la barra lateral, el indicador muestra quién está activo y en qué módulo se encuentra (Inicio, Órdenes de Trabajo, Inventario, etc.).
- **Nota:** el gráfico de costos representa **refacciones consumidas**, no el costo total de mantenimiento.

## 8.1 Apariencia y consistencia visual

- **Tema:** en Configuración → Apariencia puedes elegir Modo Claro, Oscuro o Sistema. Ambos temas usan la misma estructura de pantallas.
- **Notificaciones del dispositivo:** en la misma sección puedes activar avisos push del navegador/PWA (nuevas OT y SLA). Detalle en la sección de Inicio → Notificaciones del dispositivo.
- **Acciones principales:** los botones importantes usan verde emerald en todos los módulos.
- **Diseño unificado:** títulos, tarjetas, tablas y ventanas emergentes siguen el mismo patrón industrial en Inicio, Órdenes, Inventario, Activos, KPIs, Compras y demás módulos.
- **Ayudas ⓘ:** donde veas un icono de información al lado de un título o etiqueta, tócalo (tablet/celular) o haz clic (PC) para leer la explicación. Sustituye a los mensajes que en escritorio solo salían al pasar el cursor.

## 9. Módulo de Activos: Código Interno Automático (MTTO)

- **Autoasignación:** Al registrar un nuevo activo (máquina, equipo), el código interno se genera solo con el formato **`MTTO-{NNNN}-{S}-{DDD}-{T}`** (ej. `MTTO-0052-B-001-F`):
  - **NNNN:** número de 4 dígitos compartido por todos los activos con el mismo nombre de equipo (sin importar la zona).
  - **S:** letra A–E si la sección de la zona se llama exactamente A–E; si el activo no tiene sección es **X**.
  - **DDD:** índice de duplicado (001, 002…) para el mismo nombre + misma zona (la sección no reinicia la secuencia). Si solo cambias S o T al editar, se conservan NNNN y DDD.
  - **T:** **F** = Activo fijo, **C** = Controlable.
- **Tipo de activo (obligatorio):** Al crear o editar debes elegir **Activo fijo** o **Controlable**. Ese dato también forma parte del código.
- **Regeneración al editar:** Si cambias nombre, zona, sección o tipo (fijo/controlable), el código se recalcula. Si solo cambias otros campos (marca, precio, etc.), el código se conserva. Los activos antiguos con formato `ACT-XXXX` se mantienen hasta que una edición regenere el código al esquema MTTO.
- **Import CSV (Solicitudes):** Empareja activo por `Equipo:` (nombre) y zona por `Zona:` como siempre. El CSV histórico **no** trae columna de sección: los activos creados por import quedan **sin sección** (`zone_section_id` null, letra **X** en MTTO). No se inventan secciones A–E ni se exigen columnas nuevas. Puedes asignar secciones después desde Activos (detalle → **Información** → **Editar**, o el lápiz de la tabla).
- **Import CSV (Inventario ACTIVOS):** Misma generación MTTO al crear activos nuevos; el Item ID del inventario **no** se usa como código del activo. Empareje por nombre; al editar después (sección, marca, etc.) el generador sigue las reglas de arriba.
- **Zonas y secciones:** Desde **Activos → Administrar zonas** creas/editas zonas y, si aplica, sus secciones (subzonas). Una zona puede estar en modo **Sin secciones** (activos sin sección). Si la zona tiene secciones, al crear/editar el activo eliges una. En el listado puedes filtrar por zona y, si la zona tiene secciones, también por sección. Los indicadores de líneas paradas en Inicio siguen usando los nombres de zona **L1–L5**.
- **Listado denso:** La tabla/lista de Activos usa filas compactas (como Checklist y Compras); el código MTTO se muestra en una línea (con tooltip si se recorta; el tipo F/C ya va en el código, sin chip aparte). En pantallas estrechas se ocultan columnas de menor prioridad (proveedor, marca, etc.) para evitar scroll horizontal.
- **Paginación:** El listado de Activos muestra **20** registros por página (misma lógica que Inventario → Repuestos). Al filtrar o buscar se vuelve a la página 1.
- **Tabla personalizable (por usuario):** en la pestaña **Tabla**, haz **clic derecho en el encabezado** (o usa el botón de columnas en la esquina de la tabla) para mostrar/ocultar columnas (palomita ✓), moverlas a izquierda/derecha y restaurar el diseño predeterminado. Además de las columnas básicas puedes elegir: N° serie, Descripción, Modelo, Tipo (Fijo/Controlable), Crítico, Obsoleto, Precio, Costo de refacciones, OTs totales, OTs abiertas, Paros, Última OT, Planes MP y Próximo MP. La configuración se guarda **por usuario** en el navegador (no es global). «Equipo» siempre permanece visible y las acciones de cada fila siguen disponibles con **clic derecho**.
- **Columna Refacciones:** muestra cuántas refacciones tiene asignadas cada equipo (solo en escritorio; en móvil/tablet no aparece). La columna «Acciones» se eliminó de la vista de escritorio porque esas acciones están en el menú de clic derecho.

## 9.1 SLA (Acuerdo de Nivel de Servicio) y Escalamiento de Órdenes

- **Qué mide:** tres relojes por prioridad (URGENTE / NORMAL / BAJO):
  - **Respuesta:** tiempo en estado Pendiente hasta que alguien acepta la orden.
  - **Detenida:** tiempo en En Espera (desde que se pausa).
  - **Resolución:** tiempo desde la creación hasta el cierre.
- **Automatización:** cada 15 minutos el sistema revisa órdenes abiertas. Si se cruza el umbral de recordatorio o de escalamiento, envía aviso a Telegram (mismo grupo), notificaciones in-app y, si el destinatario activó push, notificación del dispositivo. El escalamiento va a roles **Gestionador** y **Administrador**.
- **Sin spam:** cada tipo de aviso (recordatorio/escalamiento × reloj) se envía **una sola vez** por orden. Al arrancar el servidor, el rezago histórico se marca en silencio (sin Telegram). Si en un ciclo aparecen más de 5 avisos nuevos, se envía **un solo resumen** al grupo en lugar de saturar con mensajes individuales.
- **Configuración:** en *Configuración → SLA (Acuerdo de Nivel de Servicio)* puedes activar/desactivar el seguimiento y editar con un formulario (por prioridad Urgente / Normal / Bajo) las horas de recordatorio, máximo y escalamiento. En el listado y detalle de la OT verás el badge **Dentro de SLA / En riesgo / Vencido**. Si **desactivas** el SLA, desaparecen todos sus indicativos (badges de Órdenes, cards «SLA en riesgo»/«SLA vencido» y columna SLA de «Turno actual» en Inicio) y se detienen los avisos; los indicadores que no dependen del SLA (p. ej. fechas de vencimiento de notas personales) siguen igual.

## 10. Importación masiva por CSV (Opciones de Desarrollador)

- **Acceso:** la contraseña maestra de esta pantalla puede definirse en `backend/.env` (`DEV_MENU_PASSWORD`) **o cambiarse desde la propia interfaz** en la tarjeta **Cambiar contraseña maestra** (pide la contraseña actual, la nueva y su confirmación). Al guardarla queda protegida como hash en la base de datos y tiene prioridad sobre el `.env`; si la base de datos llegara a vaciarse, el `.env` sigue funcionando como respaldo de emergencia. Si fallas la contraseña, **no** se cierra tu sesión de la app: verás un mensaje de error y los intentos restantes (máximo 3). Tras 3 fallos consecutivos el acceso a esta pantalla se bloquea **1 hora** (el bloqueo queda guardado en tu cuenta; un reinicio del servidor no lo borra).
- **Respaldo del servidor (único método):** El botón **Crear respaldo** genera en el servidor un dump comprimido de PostgreSQL (`pg_dump` → `manvik_….sql.gz`) y una copia de `uploads/` (fotos de OT, inventario, activos, **logos de proveedores** en `uploads/vendors/`, etc. → `uploads_….tar.gz`). Mientras corre, muestra una **barra de progreso** con el paso actual (preparar → BD → fotos → limpieza). Ya **no** existe exportación/importación JSON. El mismo proceso corre automáticamente todos los días a las 2:15 AM y conserva los respaldos de los últimos 7 días. Por defecto guarda en `~/manvik-backups` del usuario del proceso (en Docker usa el volumen persistente `backups:/backups`). Fija la ruta con `BACKUP_DIR` en `.env` si quieres forzarla. Si hay muchas fotos, el empaquetado puede tardar varios minutos. En Windows local necesitas las herramientas de cliente de PostgreSQL (`pg_dump`/`psql`) y `tar`.
- **Restaurar respaldo:** El botón **Restaurar respaldo** lista los `manvik_*.sql.gz` del servidor, pide escribir **RESTAURAR** (esto borra los datos actuales) y vuelve a cargar la BD; opcionalmente restaura también `uploads_*.tar.gz`. Los archivos vacíos o inválidos aparecen marcados como `[VACÍO]` y no se pueden restaurar (hay que crear un respaldo nuevo). Si la restauración falla, el error se muestra en el mismo diálogo y **no** se cierra la sesión; solo tras un éxito confirmado se cierra la sesión y el login muestra un aviso (los usuarios pueden haber cambiado). En Ubuntu también puedes usar `./scripts/restore.sh manvik_AAAAMMDD_HHMM.sql.gz`.
- **Vaciar base de datos:** Tras confirmar con **ELIMINAR**, se vacía la BD, se recrea el admin de emergencia y la app cierra la sesión; en el login verás un aviso con `admin@manvik.local` / `password123` (deberás cambiar la contraseña al entrar). Por defecto también vacía la carpeta `uploads/` (fotos y evidencias); puedes desmarcar «También borrar carpeta uploads (fotos)» si solo quieres borrar registros.
- **Limpiar fotos huérfanas:** En *Herramientas locales*, el botón **Limpiar fotos huérfanas** compara los archivos en `uploads/` con las rutas guardadas en la BD (activos, OT, ítems, etc.) y muestra cuántos no están referenciados. Confirmas escribiendo **LIMPIAR**; solo se borran esos archivos huérfanos (no toca firmas en base64 ni URLs externas).
- **Contraseña temporal:** Los usuarios creados por importación CSV (o el seed con `password123`) deben cambiar la contraseña al primer inicio de sesión; aparece un modal que no se puede cerrar hasta guardar una nueva.
- **Distribución de herramientas:** La pantalla separa las acciones por propósito: Importación y respaldos, integración con Telegram, seguridad (contraseña maestra), mantenimiento local y Zona de peligro. Esto ayuda a distinguir las operaciones seguras de las destructivas.
- **Claves de Google Drive desde la app:** En **Integraciones → Google Drive** puedes guardar `GOOGLE_DRIVE_API_KEY` y las 3 carpetas de fotos (inventario, proveedores y órdenes) **sin tocar el `.env` del servidor**. Se almacenan en la base de datos, se muestran **enmascaradas con asteriscos** (botón **Mostrar/Ocultar**) y **aplican al instante** (no hay que reiniciar el servidor). Si dejas un campo vacío, se usa el valor del `.env` como respaldo. Todo queda protegido por la contraseña maestra de esta pantalla, y el indicador «Key OK · inventario · proveedores · órdenes» del panel de importación se actualiza al guardar.
- **Importación manual separada:** La pantalla ofrece dos operaciones independientes. **Inventario:** selecciona juntos sus 6 CSV (Categories, Location, Vendors, Items, Users e Inventory) y opcionalmente `Items_Images.zip` y/o `Vendors_Images.zip`. **Órdenes:** selecciona únicamente `Solicitudes Mantenimiento…csv` y opcionalmente `Formulario Solicitudes_Images.zip`. Es seguro ejecutarlas por separado y en ese orden: ambas usan upsert, actualizan coincidencias y no borran los datos de la otra operación.
- **Comprobar la importación:** Al terminar verás un resumen con conteos (categorías, ubicaciones, proveedores, repuestos, usuarios, movimientos, órdenes, fotos). Contrasta esos números con las filas de cada CSV (menos encabezado). Revisa en la app: Inventario (repuestos/stock), Activos, Órdenes (folios FOL), Directorio. La importación es **upsert** (actualiza lo existente por códigos/folios); no borra datos ajenos al CSV. Antes de reimportar en producción conviene **Crear respaldo**.
- **Activos desde inventario (categoría ACTIVOS):** Tras importar Items, cada ítem cuya categoría sea **Activo / Activos** se crea o actualiza también en el módulo **Activos** (no se borran las filas de inventario). Empareja por **nombre exacto** del ítem. El **Item ID** del inventario (p. ej. `MTTO-1081`) se queda en inventario; el activo recibe un código **MTTO-NNNN-S-DDD-T** generado por las mismas reglas que el alta manual (`generateAssetInternalCode`; sin sección → letra **X**). La **ubicación** de inventario se mapea a **zona**: `LINEA 1 ACTIVOS`…`LINEA 5 ACTIVOS` → `L1`…`L5`; `TAPANCO` → `TAPANCO`. Otras ubicaciones (p. ej. `TALLER`) se usan como nombre de zona. **Sin sección** en el CSV → `zone_section_id` null. Si subes el zip de fotos de repuestos (`Items_Images`), las fotos de ítems ACTIVOS se copian también a `uploads/assets/` y se ligan al activo (misma coincidencia por Item ID). Reimportar actualiza zona/datos del activo coincidente; **no** elimina activos viejos solo de Solicitudes — revisa duplicados a mano. En el detalle del activo (pestaña **Información**) hay **Editar** (mismo formulario que la tabla) para completar marca, modelo, sección, etc.
- **Órdenes (Solicitudes Mantenimiento):** Por cada fila se resuelve la zona (`Zona:`) y el equipo (`Equipo:`) por nombre, igual que antes. **No hay columna de sección** en el CSV histórico: los activos nuevos se crean **sin sección**. Las OT se enlazan al activo encontrado o creado; el enlace OT↔activo no depende de sección. Si el nombre del equipo coincide con un activo ya importado desde inventario ACTIVOS, se reutiliza ese registro.
- **Fechas del CSV (día/mes/año):** Las columnas de fecha del CSV (`DateTime` en Inventario, `Marca temporal` / `FECHA INICIO` / etc. en Solicitudes) usan formato europeo `dd/mm/yyyy` (ej. `05/07/2026` = 5 de julio). El importador las interpreta así (no como mes/día estadounidense) y la pantalla de movimientos las muestra en formato México.
- **Fechas en pantalla y exportaciones:** Las fechas visibles (órdenes, OC, preventivos, PDF, CSV) usan formato México (`dd/mm/aaaa`). La **fecha esperada** de una Orden de Compra y las fechas del roster se tratan como día de calendario (no se adelantan/atrasan por zona horaria UTC).
- **Fotos de repuestos:** En la sección **Inventario**, elige primero `Items_Images.zip` y después pulsa **Importar inventario (6 CSV + zip)**. El zip suele contener una carpeta `Items_Images/` con archivos `{Item ID}.Image.{HHMMSS}.{ext}`, p. ej. `MTTO-0001.Image.163526.png` (coincide con el `Item ID` / `internal_code` del CSV). Extensiones: `.jpg`, `.jpeg`, `.png`, `.webp`, `.gif`. Tras crear/actualizar los ítems el sistema descomprime el zip en un temporal, empareja por Item ID, copia cada foto a `uploads/inventory/` (mismo formato que la subida manual) y muestra «Fotos asignadas: N». Si el ítem es categoría **ACTIVOS** y ya existe el activo (mismo nombre), la foto se copia también a `uploads/assets/` y se actualiza la imagen del activo. Si no seleccionas zip, el servidor intenta `data/Items_Images/` (útil tras SCP/rsync por Tailscale). Si faltan fotos, la importación CSV no se ve afectada. Límite ~500 MB **por zip** (multer); nginx en Ubuntu debe tener `client_max_body_size 1100M` y timeouts largos (`client_body_timeout 120m`, `proxy_read_timeout 120m` en `deploy/nginx-manvik.conf`). Si falla con *Network Error*, *413* o *408*: aplica/recarga esa conf, entra por `http://HOST:3000` (sin nginx), o copia la carpeta a `data/` e importa solo CSV. Un export típico ronda ~170 MB y ~2000 fotos.
- **Fotos de órdenes (antes/después):** En la sección **Órdenes**, elige `Formulario Solicitudes_Images.zip` y después pulsa **Importar órdenes (1 CSV + zip)** seleccionando únicamente el CSV de Solicitudes. Como alternativa, deja la carpeta descomprimida en `data/Formulario Solicitudes_Images/` en el servidor. El CSV trae rutas en **FOTO ANTES** y **FOTO DESPUÉS** ligadas al **FOLIO**. **FOTO ANTES** = evidencia del técnico al atender (no la foto al levantar la solicitud); **FOTO DESPUÉS** = evidencia al finalizar. Se copian a `uploads/` como `before_image_url` / `after_image_url`. Las firmas del zip (`FIRMA CONFORMIDAD`, `FIRMA AREA LIMPIA`) **no** se importan. Si alguna celda dice «Unable to load…» o el archivo no está en el zip/carpeta, esa foto se omite sin tumbar la importación.
- **Workaround Tailscale (408):** Preferible `http://HOST:3000` para subir zips, o SCP/rsync de las carpetas a `~/manvik/data/` y luego importar solo los CSV desde Opciones de Desarrollador. Verifica nginx con `grep -E 'client_max_body_size|client_body_timeout|proxy_read_timeout' /etc/nginx/sites-available/manvik` (debe verse `1100M` y `120m`, no vacío/`1m`/`60s`).
- **Usuarios de inventario:** Si un movimiento de inventario referencia un correo que no está en el archivo de Usuarios, ese usuario se crea automáticamente como **inactivo** (rol Técnico) para no perder el historial de consumos. Luego puedes activarlo o completarlo desde el Directorio.
- **Tiempos de reparación:** Los valores de tiempo con coma de miles (por ejemplo `2,140.22` minutos) se interpretan correctamente, de modo que el MTTR y demás métricas de tiempo no se distorsionan.
- **Importar ahora desde Google Sheets (Fase 1, modo temporal):** En la misma pantalla hay un botón que lee las **7 pestañas** ya mapeadas (Categories, Location, Vendors, Items, Users, Inventory y Formulario Solicitudes) desde dos spreadsheets de Google y usa el **mismo motor** que los CSV (mismos conteos y orden). No sustituye el import CSV+zip; lo complementa. Con la casilla **Fotos desde Google Drive** activada (y `GOOGLE_DRIVE_*` en el servidor), también descarga las carpetas públicas de fotos; si no, usa zip o `data/` como antes.
- **Importación automática de Google Sheets:** debajo del botón, el recuadro **Importación automática** importa los Sheets solo, sin entrar cada día. Actívalo, elige la frecuencia (**Diario**, **Cada N horas** o **Días de la semana**) y la hora (hora de planta), y marca las opciones: **Fotos desde Google Drive**, **Dejar activos intactos** y, si quieres, **Avisarme también cuando termine bien**. Pulsa **Guardar importación automática**. Debajo verás la **próxima importación** y el resultado de la **última** (terminó bien, falló o no corrió porque ya había otra importación). Si falla, los Administradores reciben aviso en la campana y en el celular. Mientras importa, la app queda en solo lectura y el respaldo automático de esa hora no corre: elige una hora de poco uso y lejos del respaldo (la pantalla avisa si quedan a menos de 45 minutos). La bitácora de importaciones la marca como «programado».
  - **Acceso (temporal, sin Google Cloud):** Pon **ambos** spreadsheets en **Compartir → Cualquier persona con el enlace → Lector**. El servidor descarga cada pestaña como CSV público (`/export?format=csv&gid=…`). No hace falta cuenta de servicio ni JSON en `.env`.
  - **IDs opcionales:** `GOOGLE_SHEETS_INVENTORY_ID` y `GOOGLE_SHEETS_ORDERS_ID` en `backend/.env` (hay valores por defecto GTZ).
  - **Seguridad:** Mientras estén públicos, cualquiera con el link puede ver inventario, usuarios y OT. Cuando dejes de usar este modo, vuelve a restringir el acceso (solo personas concretas).
  - **Fotos:** Con **Fotos desde Google Drive** activa, baja las carpetas `GOOGLE_DRIVE_*`; si está apagada, usa `data/Items_Images/` o `data/Formulario Solicitudes_Images/` cuando existan. Mientras corre, el modal **Procesando…** muestra porcentaje y conteo de fotos descargadas.
  - **Pendiente:** actualización automática periódica y (opcional) volver a cuenta de servicio sin Sheets públicos.

## 11. Vincular Telegram (Bot Token y Chat ID)

Las alertas de nuevas solicitudes usan un **Bot Token** y un **Chat ID** de grupo. Se configuran en *Configuración → Opciones de Desarrollador* (tienen prioridad sobre el `.env`).

### Si es la primera vez
1. En Telegram habla con **@BotFather** → `/newbot` → copia el **Bot Token**.
2. Crea un grupo (ej. “MTTO Alertas”), agrega a tu equipo y **añade el bot** al grupo.
3. Obtén el **Chat ID** (número negativo):
   - Agrega temporalmente **@RawDataBot** o **@userinfobot** al grupo y copia `chat.id`, o
   - Envía un mensaje al grupo y abre `https://api.telegram.org/bot<TU_TOKEN>/getUpdates` buscando `"chat":{"id": ...}`.
4. Pega Token y Chat ID en CMMS → Guardar → activa “Alertas por Telegram” en Notificaciones.
5. Prueba creando una orden o solicitud.
6. (Opcional, servidor Ubuntu) Con el healthcheck instalado, esas mismas credenciales sirven para avisos *«GTZ: servidor caído…»* / *«Postgres no responde»*. Conviene dejar también `TELEGRAM_*` en `backend/.env` para que el script externo pueda avisar aunque la API esté apagada.

### Si ya lo tenían y olvidaron las claves
- **Token:** @BotFather → `/mybots` → tu bot → *API Token* → *Show token* (o *Revoke* si se filtró, y actualiza CMMS).
- **Chat ID:** no recrees el grupo; con el bot dentro, usa de nuevo el bot de info o `getUpdates`. El ID del grupo no cambia.
- Si el bot salió del grupo, vuelve a agregarlo y consulta el Chat ID otra vez.

## 12. Asistente GTZ AI (Preview)

El botón flotante **Asistente IA**, en la esquina inferior derecha, abre un panel de chat con respuestas en Markdown, tablas y sugerencias rápidas.

- Consulta datos reales de la app: órdenes de trabajo, detalle de una OT, inventario, activos, resumen de planta, personal en turno y guías de uso.
- Es de **solo lectura**: no crea, edita, cierra ni borra registros. Si le pides una acción, te explica los pasos para hacerla en el módulo correspondiente.
- Respeta los permisos: los técnicos solo ven sus órdenes asignadas y los costos de inventario se ocultan a quien no tiene permiso de administrarlo.
- Tiene un límite de **20 solicitudes cada 5 minutos por usuario**. Si se alcanza, espera unos minutos y vuelve a intentar.
- Si el proveedor de IA devuelve un error, el panel muestra un mensaje genérico; el detalle queda en los logs del servidor.
- La conexión se configura en el `.env` del servidor (`AI_ENABLED`, `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL`, `AI_FALLBACK_MODEL`). Un administrador puede probar el estado y la conexión desde **Opciones de Desarrollador**.
- Esta función usa una API Key del servidor; no compartas las claves en capturas, chats ni reportes.

Guía técnica, proveedores gratuitos y diagnóstico: [`docs/AI_ASSISTANT.md`](AI_ASSISTANT.md).

---
*Para soporte técnico adicional, revisa la sección de ayuda dentro del sistema.*


## Novedades de uso v1.64.0 — 21 de septiembre de 2026

### Entregas parciales de compras
1. Abre una orden aprobada o enviada y pulsa recibir.
2. Introduce únicamente lo que llegó en esta entrega. Cada renglón muestra el acumulado recibido y lo pendiente; deja cero si no llegó ese repuesto.
3. Confirma. El inventario suma solo esta entrega. La orden permanece enviada mientras haya pendientes y pasa a recibida cuando todos los renglones estén completos.
4. Si falla la conexión, reintenta en la misma pantalla: el identificador de entrega impide duplicar existencias. Si otra persona recibió mientras tanto, actualiza el detalle antes de continuar.
No se permiten cantidades superiores a lo pendiente. Cancelar una orden parcialmente entregada no retira del inventario las piezas ya recibidas.

### Importación segura
El orden de selección no cambia el procesamiento: categorías, ubicaciones, proveedores, repuestos, activos derivados, usuarios, movimientos y órdenes. Un error de escritura o un movimiento inválido revierte todo el lote de datos. Corrige el archivo indicado y vuelve a importar. Los identificadores existentes se reutilizan y los movimientos ya registrados se omiten. Los repuestos existentes conservan sus existencias operativas; el stock del archivo se usa al crear un repuesto nuevo. Otros campos del catálogo sí se actualizan.
Las fotos se procesan después de confirmar los datos: un fallo de fotos se informa por separado y no deshace los registros ya guardados. Puedes reintentar la importación de imágenes.
Solo se admite una importación a la vez, incluso con varios procesos del servidor. Al entrar o reconectar, la aplicación recupera el aviso de modo solo lectura.

### Interpretación de indicadores
El cumplimiento MTTR usa solo correctivos finalizados con duración positiva; muestra cuántos se excluyeron por no tener tiempo válido. Cero no equivale a una reparación instantánea exitosa.
La disponibilidad se calcula con la fórmula clásica `MTBF ÷ (MTBF + MTTR) × 100`. Sin correctivas en el periodo (MTBF nulo) no se calcula.
El MTBF se presenta como estimación: 24 h/día × días del periodo × zonas marcadas ÷ correctivas levantadas. No representa una medición exacta de horas reales de operación.


## Novedades v1.66.0 estable — 29 de septiembre de 2026

### Informe semanal y PDF
Selecciona Informe semanal y una fecha de la semana a consultar. El encabezado muestra su número ISO y el intervalo de lunes a domingo. Pulsa un día para abrir el detalle. Descargar PDF guarda el informe seleccionado, incluyendo número de semana en cada página.

El resumen agrupa por fecha de levantamiento y muestra el estado actual. El cumplimiento divide las finalizadas entre las órdenes válidas de esa semana, excluyendo anuladas. La gráfica de finalizadas usa fecha de cierre y puede incluir solicitudes levantadas antes. Al consultar semanas anteriores verás los estados actuales, no una fotografía histórica.

### Consulta pública de solicitudes
Desde el portal de solicitudes abre la consulta de estado. Busca por folio o utiliza zona y nombre del solicitante. Cada resultado muestra el estado y el enlace **Ver detalles**, que abre una ventana con la información de la solicitud: fechas, solicitante, zona, activo, prioridad, tipo, descripción, técnicos asignados, trabajo realizado, diagnóstico y evidencias fotográficas. La vista pública es de solo lectura y no muestra comentarios internos, costos, refacciones ni firmas.

### Inventario, notas y preventivos
El inventario presenta una tabla compacta y navegación plegable. Las notas personales se editan como notas adhesivas de texto libre, sin recordatorios; los pendientes operativos conservan su flujo independiente. En los planes preventivos puedes elegir zona y fecha programada inicial. En el detalle de las órdenes utiliza Asignar técnicos para modificar la asignación cuando tus permisos y el estado lo permitan.


### Inicio — v1.66.1 (29 de septiembre de 2026)

Resumen por periodo aparece primero, debajo del encabezado de Inicio. Sus fechas filtran únicamente las tarjetas y la distribución de mantenimiento dentro del marco. Líneas paradas, Racha sin paro y las demás secciones aparecen debajo, conservando su funcionamiento.

### Resumen compacto — v1.66.2
El marco Resumen por periodo utiliza tarjetas y gráfica más compactas para reducir su altura aproximadamente un 20%, según el ancho de pantalla y contenido. Conserva los filtros y controles; Total recibidas mantiene una cifra ligeramente mayor que las otras tarjetas.

### Personal: estado del horario y personas en turno

El encabezado de Personal interno cuenta a las personas activas que están dentro de su horario en ese momento, sin depender de los filtros del directorio ni de su conexión a la app. Las tarjetas muestran el estado debajo del rol. El cálculo usa la hora de Ciudad de México y se actualiza cada minuto, al volver a la ventana y cuando cambian los horarios.

Día: 07:00–19:00. Noche: 19:00–07:00 del día siguiente. Mixto: lunes a viernes 07:00–16:00 y sábado 07:00–12:00. Los patrones mixtos descansan el domingo. Las horas de salida ya no se cuentan como tiempo en turno. Un registro sin horario no se supone descanso, y tiempo extra/TxT sin horas registradas no se cuenta como presencia actual.

### Horarios: tiempo extra y tiempo por tiempo

Con permiso para gestionar horarios, selecciona una persona en el panel de incidencias. Puedes arrastrar Tiempo extra o Tiempo por tiempo a un día, o elegir fecha y usar los botones del panel. En ambos casos se solicitan entrada y salida. Una salida anterior a la entrada termina al día siguiente.

Tiempo por tiempo permite registrar una deuda con fecha, horas y motivo, y abonar tramos trabajados en distintas fechas. Por ejemplo, una deuda de 9 horas se puede cubrir con tres abonos de 3 horas. El formulario muestra total, abonos y saldo, además del historial. El saldo descuenta todos los abonos registrados, incluidos los programados para fechas futuras; no representa una verificación de asistencia. Quitar un abono devuelve sus horas al saldo. No se permiten abonos superiores al saldo ni horarios superpuestos con otro tiempo extra o abono de la misma persona.

Las incidencias con horas se muestran junto al turno regular, incluso cuando este proviene del calendario Excel. Los datos anteriores se conservan; para TE/TxT importados sin horas, asigna el tramo correspondiente desde el panel. Registrar una deuda no cambia automáticamente el turno del día de la deuda.

### Personal inactivo y búsqueda de solicitantes — v1.67.0

En Horarios, los selectores para asignar patrones e incidencias muestran solo personal activo. Si una persona se da de baja mientras tienes el módulo abierto, las opciones se actualizan automáticamente. Sus turnos anteriores permanecen en el calendario para consulta.

En Personal → Catálogo de solicitantes, utiliza «Buscar solicitante por nombre». Puedes escribir parte del nombre sin distinguir mayúsculas ni acentos. El contador muestra las coincidencias sobre el total del catálogo; limpiar el cuadro vuelve a mostrar todos los solicitantes.


## Inicio: consultar solicitudes por tarjeta — v1.68.0 y v1.69.0 (1 y 20 de octubre de 2026)
Selecciona Desde y Hasta en Resumen por periodo y pulsa Total recibidas, Pendientes, En proceso, Pausadas, Finalizadas o Invalidadas. Una ventana muestra las solicitudes de ese estado cuya fecha de creación está dentro del periodo, incluyendo ambos días completos en hora de Ciudad de México. Total recibidas excluye invalidadas; las vencidas ya están incluidas en su estado y no se suman de nuevo.

En Sala de Control, **Urgentes abiertas** y **Sin asignar** muestran todas las OT abiertas que coinciden con el conteo, sin limitarse al periodo del resumen. Pulsa una solicitud para superponer el detalle; usa la X para volver a la lista y otra X para cerrarla. En cualquier listado, usa Anterior/Siguiente si hay más de 20 resultados. Actualizar consulta los datos recientes. En Resumen por periodo, puedes filtrar con solo una fecha o limpiar ambas para consultar todo el historial.

La tarjeta **Personal en turno ahora** abre los nombres de técnicos y gestionadores activos cuyo horario está vigente en este momento. Usa las horas que marca Horarios en hora de planta.

## Desempeño individual — v1.69.0 (20 de octubre de 2026)
La página de desempeño presenta OT asignadas y finalizadas, tiempos medios de respuesta, reparación y ciclo, horas de labor y vencidas, además de gráficas de actividad y tendencia. El filtro de periodo afecta las métricas y el ranking. En el historial puedes combinar zonas, activo, tipo y estado; seleccionar tiempo de respuesta o reparación y ordenar de mayor a menor o de menor a mayor. Los tiempos no registrados aparecen al final. Al tocar una OT, consulta su detalle en una ventana; **Descargar PDF** genera un informe visual del periodo, filtros, orden y órdenes mostradas.

El puesto compara técnicos y gestionadores activos por OT finalizadas en el periodo. Los administradores no participan; si varias personas están asignadas a una misma orden, cuenta para cada una. El podio destaca los primeros tres puestos con colores y números de posición.

Desde **Personal**, abre una tarjeta de técnico o gestionador y pulsa **Ver desempeño**. El botón de regreso conserva el módulo de origen; desde Personal restaura también pestaña, búsqueda, tipo de vista y visibilidad de inactivos.

### Informes semanales y mensuales

El módulo **Informes** reúne las pestañas **Semanal** y **Mensual**. La semanal conserva sus controles y cálculos; la mensual abre el mes actual y permite consultar meses anteriores. El informe se actualiza al transcurrir el tiempo y al cambiar las órdenes. La ruta anterior `/weekly-report` sigue funcionando; `?period=month` abre la vista mensual.

El mensual muestra cumplimiento, cierres diarios por tipo, una fila por día con cantidades en orden Preventivo / Correctivo / Servicio, backlog, OT levantadas, totales y detalle de solicitudes. Los folios abren el detalle de la orden. El cumplimiento es el porcentaje de finalizadas entre las OT válidas levantadas en ese mes; las invalidadas quedan fuera. El estado es el actual, incluso para meses anteriores. La gráfica cuenta cierres ocurridos dentro del mes, aunque la solicitud se haya creado antes.

**Descargar PDF** exporta la pestaña y el periodo seleccionados, con gráfica, totales, resumen diario y detalle paginado. El PDF mensual usa el número real de días del mes, incluyendo febrero en años bisiestos. Los días futuros aparecen sin actividad.

### MTBF en Indicadores por periodo

En **KPI y Metas → Indicadores por periodo → Salud de planta**, la tarjeta **MTBF** acompaña a Disponibilidad, MTTR y Backlog. Utiliza el mismo selector de periodo, incluidas las fechas personalizadas.

La tarjeta y la gráfica MTBF respetan las zonas guardadas en **Zonas de respuesta**. Se incluyen únicamente equipos pertenecientes a esas zonas y sus OT correctivas levantadas dentro del periodo; las OT sin equipo quedan excluidas. La zona se toma del equipo aunque la OT indique otra. Sin zonas marcadas se incluyen todas, como indica el selector. Al guardar la selección se recalculan ambos.

El valor es una estimación en horas: duración transcurrida del periodo en días × 24 h/día × número de zonas seleccionadas en «Zonas de respuesta» (todas las zonas si no hay selección) / OT correctivas levantadas (creadas) de esas zonas en el periodo, excluidas las anuladas. No representa horas históricas medidas. En Histórico, la observación comienza en la primera OT no anulada.

Un valor mayor es mejor. Sin correctivas levantadas o sin horas operativas calculables se muestra **—**. La meta se configura en horas; un valor de **0** deja la tarjeta **Sin meta**, sin calificarla como cumplida. MTBF también se incluye en la exportación de indicadores.

## Novedades v1.154.0 — 17 de diciembre de 2026

- **Configuración → Características** apaga los módulos por completo: desaparecen del menú, su página no se abre
  ni por enlace directo, sus campos se ocultan en órdenes, planes y fichas de equipo, y sus avisos automáticos se
  detienen. Nuevo interruptor para **Contratistas**; **Kits** se apaga junto con Inventario. Los datos no se borran.
- **Notas y pendientes** ya no tiene la pestaña Avisos; para comunicados al equipo usa **Mensajes**.

## Novedades v1.153.0 — 17 de diciembre de 2026

- **Menú:** **Activos** agrupa Equipos, Medidores y Zonas; **Planeación** agrupa Calendario, Planes Preventivos,
  Carga de trabajo y Horarios. **Registro de salidas** está en Inventario y **Árbol de fallas** en
  Configuración → Árbol de fallas.
- **Disponibilidad** se calcula igual en KPIs y metas y en Estadística → Activos: MTBF ÷ (MTBF + MTTR). En la ficha
  del equipo, los datos de paros capturados se llaman «Entre paros (prom.)» y «Tiempo en marcha».
- **Repuestos:** Estadística → Repuestos cuenta todas las salidas (con y sin OT); Estadística → Costos solo lo
  cargado a las OT del periodo.
- **Cierre de OT** (KPIs, Informe semanal) es el porcentaje de OT levantadas ya finalizadas; **Cumplimiento de
  preventivos** es el de Planes Preventivos.
- KPIs y metas e Inicio ya no repiten tablas de Estadística; tienen enlaces directos a ellas.

## Novedades v1.152.2 — 17 de diciembre de 2026

- **Informe diario por zonas:** paros, fallas (dentro de cada turno), atendido y pendientes se agrupan por zona, en
  orden alfabético y con «Sin zona» al final. El PDF y el Excel tienen la columna **Zona** al inicio y el texto para
  WhatsApp separa cada zona con «📍».

## Novedades v1.152.1 — 17 de diciembre de 2026

- **Informes** es una sola opción del menú: abre el informe **Diario** y con las pestañas de arriba cambias a
  Semanal, Mensual o Histórico.

## Novedades v1.152.0 — 17 de diciembre de 2026

- **Informe diario (Informes → Informe diario):** lo que pasó de ayer 7:00 a hoy 7:00, separado en turno de día
  (7:00–19:00) y de noche (19:00–7:00): fallas, paros de equipo, OT finalizadas, pendientes para el siguiente turno,
  refacciones usadas y notas del supervisor. Botones **Copiar para WhatsApp**, **PDF** y **Excel**. El Administrador
  puede cambiar la **hora de corte**. Los pendientes y estados se muestran como están ahora.
- **Estadística → Órdenes de trabajo:** OT creadas, finalizadas, balance y abiertas; gráfica creadas vs finalizadas;
  equipos con más fallas y tiempo de paro; fallas más frecuentes por problema o causa; tiempos de atención por
  prioridad y tipo. Toca cualquier número o barra para ver la lista de órdenes.

## Novedades v1.151.1 — 17 de diciembre de 2026

- **Celular:** en el menú (☰) aparece **Inventario** con todos sus submódulos, incluido **Activos**, y el menú se
  desplaza completo. En la página de Inventario, debajo de las secciones, hay accesos a **Conteos físicos**,
  **Revisión**, **Kits** y **Activos**.

## Novedades v1.151.0 — 16 de diciembre de 2026

### Celular

- **Activos e Inventario:** el botón **Filtros** junto a la búsqueda abre todos los filtros en una hoja inferior;
  **Ver resultados** la cierra y **Limpiar** los quita. En las tarjetas, el botón **«⋮»** abre las acciones (ver,
  editar, QR, movimiento…). En Inventario la franja roja indica stock bajo.
- **Nueva orden:** el pie (plantilla, Cancelar, Crear Orden) cabe en una fila.
- **Indicadores:** KPIs, Informe semanal, Carga de trabajo, Desempeño y Conteos muestran sus totales en 2×2. En Carga
  de trabajo cada técnico tiene su tarjeta.
- **Configuración y Manual:** toca una sección (o tema) para abrirla; **‹ Secciones** (o **‹ Temas**) regresa a la
  lista.
- **Inicio:** botones cortos, filtro de periodo en dos columnas y tarjetas del resumen completas.
- Al final de cada pantalla queda espacio para que el botón del Asistente IA no tape nada.

## Novedades v1.150.0 — 16 de diciembre de 2026

### Órdenes de trabajo

- **Lista más limpia:** los indicadores (Abiertas, En progreso…) son compactos. Estado, prioridad y zonas quedan a la
  vista; el resto de filtros está en **Más filtros**. En celular, el botón **Filtros** abre todos los filtros en una
  hoja inferior y **Ver resultados** la cierra.
- **Exportar:** Excel (.xlsx), CSV y PDF están en un solo menú **Exportar**.
- **Prioridad visible:** franja de color a la izquierda (roja urgente, azul normal, gris baja) y etiqueta **Urgente** o
  **Bajo**. El SLA dice **SLA vencido** o **SLA en riesgo**.
- **Tarjeta en celular:** folio, estado, título, equipo y zona, técnico, fecha de inicio y límite (en rojo si ya
  venció). Si no tiene técnico aparece **Sin asignar**; si no tiene fecha, **Agendar**.
- **Ficha de la orden:** Duplicar, Consumir kit, Anular y Eliminar están en **Más acciones** (botón «⋯» del pie).
  Relaciones, contratista, cuadrilla y costos se agrupan en un panel que se pliega cuando no tiene datos.

### Celular

- **Calendario:** barra propia (‹ Hoy › y Mes / Semana / Día / Agenda). En vista mes cada día muestra un punto de color
  según su carga y los eventos se ven por folio.
- **Horarios:** la semana completa cabe en la pantalla; cada persona aparece con sus iniciales y nombre.
- **Checklist diario:** cada actividad es una tarjeta con sus líneas (L1, L2…) y su observación. **Todo bien** marca
  con palomita las líneas vacías de esa actividad y la barra **Avance** muestra cuántas van completas.
- **Encabezado:** el reloj muestra la hora en a.m./p.m. sin segundos y el nombre Manvik siempre se ve.

## Novedades v1.149.0 — 15 de diciembre de 2026

### Mejoras generales

- **Verificación en dos pasos:** en **Sesiones** (menú lateral) actívala con una app autenticadora. Guarda los 8
  códigos de respaldo. Si pierdes el celular y los códigos, pide al Administrador **Quitar verificación**.
- **Contraseñas:** mínimo 6 caracteres.
- **Pestaña Cambios** en la ficha del repuesto y del activo: quién cambió qué y cuándo.
- **Campo personalizado** como filtro en Órdenes, Repuestos y Activos; los Excel incluyen esos campos. Activos tiene
  botón **Excel**.
- Los **nombres de campos** que cambies en Configuración se usan también en las fichas, el PDF y los Excel.
- **Compras:** el botón del sistema de compras se configura en **Configuración → Empresa**.
- **Avisos de los lunes (8:30):** revisión de inventario para Administradores y stock bajo con borradores de OC para
  quien gestiona compras.

## Novedades v1.148.0 — 15 de diciembre de 2026

### Planeación

- **Calendario:** los **preventivos estimados** aparecen en recuadro punteado en la fecha en que el plan generará su
  orden. Cada día muestra la **carga**: horas de trabajo contra horas de turno (verde, ámbar o rojo). Un día en
  rojo con triángulo no tiene técnico de turno.
- **Horarios:** arriba verás la **cobertura de los próximos 14 días** con los días sin técnico (o sin turno de
  noche / de día).
- **Planes:** elige si la siguiente fecha es **fija** o se cuenta **desde que se cierra la anterior**. La tarjeta
  **Repuestos 7 días** dice si el stock alcanza para los preventivos de la semana.
- **Avisos:** cada mañana (8:50) se avisa de los días sin técnico y de los repuestos que no alcanzan; en Inicio
  aparecen como chips.

## Novedades v1.147.0 — 15 de diciembre de 2026

### Órdenes y Activos

- **Plantillas:** en **Nueva orden** usa **Usar plantilla** para llenar la orden de un trabajo que se repite, o
  **Guardar como plantilla** para guardar la que estás capturando. Puedes agregar **Pasos a palomear** (uno por
  renglón); el técnico los marca y no se puede finalizar con pasos pendientes.
- **Duplicar:** en el detalle de una orden, **Duplicar** abre una orden nueva con los mismos datos y pasos.
- **Reabrir:** si el trabajo no quedó bien, en una orden finalizada usa **Reabrir** y escribe el motivo. Vuelve a
  Pendiente con los mismos técnicos (reciben el aviso), muestra la etiqueta **Reabierta** y cuenta como retrabajo.
  Necesitas el permiso **Reabrir órdenes** (por defecto Administrador y Gestionador).
- **Equipos críticos:** al elegirlos en una orden nueva, la prioridad se sugiere **Urgente**.
- **Garantía:** en el activo captura **Garantía hasta** y sus condiciones. Mientras siga vigente, al crear una
  orden del equipo verás el aviso para revisar con el proveedor antes de repararlo. Se avisa 30 días antes de que
  venza.

## Novedades v1.146.0 — 15 de diciembre de 2026

### Refacciones: en camino, compras por orden y atrasadas

- **Inventario:** bajo el stock verás **En camino: N** cuando hay material pedido que aún no llega (en rojo si la
  compra está atrasada). Pasa el cursor para ver las compras y la fecha esperada.
- **Compras:** al crear una compra (o en su detalle) elige la **Orden de trabajo** que espera el material. Al
  recibirla, los técnicos de la orden reciben el aviso y queda en la bitácora. Captura siempre la **fecha
  esperada**: si pasa sin recibirse, la compra se marca **ATRASADA**, aparece en el filtro **ATRASADAS** y se avisa
  cada mañana.
- **Órdenes de trabajo:** la sección **Compras de esta orden** muestra lo pedido y lo recibido; con permiso de
  compras, **Solicitar compra** abre una compra ya ligada a la orden.
- **Inicio:** chip **Compras atrasadas** para quien gestiona compras.

## Novedades v1.145.0 — 15 de diciembre de 2026

### Fallas: crear orden desde el checklist, falla repetida y causa sugerida

- **Checklist diario:** en una fila con cruz (falla) pulsa **Crear orden**. El formulario sale con la actividad,
  las líneas con cruz, la observación y el técnico del checklist como solicitante; elige zona y equipo y crea.
  El folio queda en la fila (un clic lo abre) y la orden indica «Detectada en el checklist del …». El botón lo ve
  quien tiene el permiso **Crear órdenes**.
- **Falla repetida:** al elegir el equipo en una orden nueva, y en el detalle de las órdenes correctivas, verás
  cuántos correctivos tuvo en los últimos 30 días (en rojo si son 2 o más) con enlace a cada uno.
- **Árbol de fallas:** al finalizar una correctiva y elegir el Problema, toca una sugerencia de **Lo más
  registrado para este problema** para llenar Causa y Solución (primero las del mismo equipo).
- Corrección: el formulario **Nuevo / Editar plan** ya no tapa el título; el encabezado queda fijo.

## Novedades v1.144.0 — 15 de diciembre de 2026

### Planes preventivos: responsables, pasos y cumplimiento

- **Al crear o editar un plan** (Planes Preventivos → Nuevo Plan o clic en el plan), abajo hay dos secciones:
  - **Responsables:** elige técnicos y/o una cuadrilla. Cada orden que genere el plan les queda asignada y les
    llega el aviso «Te asignaron la orden». Sin responsables la orden sale sin asignar.
  - **Pasos del preventivo:** escribe un paso y pulsa Enter (o el botón +). Puedes pegar una lista completa:
    cada renglón es un paso. Las flechas cambian el orden y el bote lo quita.
- **Las órdenes generadas** traen fecha programada y fecha límite (el día del mantenimiento), la zona del equipo,
  los responsables y los pasos. Las generadas antes de esta versión no tienen fecha.
- **En la orden**, la sección **Pasos del preventivo** muestra el avance «N de M». El técnico asignado toca la
  casilla para marcar **Hecho** o el botón **N/A** si no aplica; queda registrado quién y cuándo. Para
  **Finalizar** la orden todos los pasos deben estar Hechos o N/A. Si no estás asignado, usa «Unirme».
- **Generar ahora** (rayo en la fila, botón en celular o clic derecho): crea la orden en ese momento y la próxima
  fecha del plan avanza una frecuencia. Si ya hay una orden abierta del plan, te pregunta antes.
- **Historial** (reloj): las órdenes del plan con su fecha límite, cierre, técnicos, pasos y resultado
  (A tiempo / Tarde / Vencida / En plazo / Sin fecha / Invalidada). Toca una fila para abrir la orden.
- **Arriba de la lista:** **Cumplimiento** (órdenes de preventivo cerradas a más tardar en su fecha límite),
  **Planes vencidos** y **Sin responsable**. En la tabla, la columna Cumplimiento lo muestra por plan y
  «Abierta: FOL-…» abre la orden pendiente.
- Correcciones: **Pausar / Reactivar** ya funciona y el cambio de **equipo** al editar el plan se guarda.

## Novedades v1.143.0 — 15 de diciembre de 2026

### Inicio rediseñado

Arriba ves **Requiere atención ahora** (solo lo pendiente, con un clic a donde se resuelve) y la fila **Hoy**
(creadas, cerradas, en proceso y la abierta más antigua). El **Resumen por periodo** se puede plegar y los técnicos
ven además **Mis órdenes abiertas** en «Mi día». Ver **4. Módulo Inicio**.

## Novedades v1.142.0 — 12 de diciembre de 2026

### Aviso «Te asignaron la orden»

Cuando te asignan una orden te llega un aviso personal (campana y celular) con el título, la prioridad y quién te
la asignó. Ver **Notificaciones (campana)**.

### Importación automática de Google Sheets

En **Opciones de Desarrollador → Importar ahora desde Google Sheets → Importación automática** eliges cada cuándo y a qué
hora se importa sola, con las mismas casillas del botón manual. Ver la sección de importación de Google Sheets.

## Novedades v1.141.2 — 12 de diciembre de 2026

### Actualizar desde la app en servidores lentos

Si al actualizar aparecía «La vX no arrancó bien; el sistema regresó solo a la versión anterior» aunque la
versión nueva estaba bien, era porque el servidor tardaba más de un minuto en arrancarla. Ahora arranca más
rápido y el sistema espera hasta 5 minutos antes de darla por fallida. Tus datos nunca se tocaron.

## Novedades v1.141.1 — 12 de diciembre de 2026

### Buscar actualizaciones

En el menú lateral, **Info y Manual** → **Actualizaciones** → **«Buscar actualizaciones»**. Consulta en ese
momento si hay una versión nueva. Si la hay, el Administrador pulsa **«Ver novedades y actualizar»** (la misma
ventana del aviso ámbar). Útil si cerraste el aviso con la «X».

## Novedades v1.141.0 — 12 de diciembre de 2026

### Usar la app en inglés

- Cada persona cambia **su** idioma con el botón **EN / ES** del menú lateral (junto a Oscuro, Sesiones y
  Salir). No afecta a los demás y se guarda en su cuenta.
- El Administrador define el **idioma del sistema** en **Configuración → Idioma**: es el que ven quienes no
  han elegido uno, la página de inicio de sesión y el portal de solicitudes.
- En inglés se traducen pantallas, Manual, Glosario, mensajes y avisos, nombres de meses y días, y los PDF y
  Excel que genera la app. Los datos que captura la planta (nombres de activos, personas, notas) y el
  historial de versiones se quedan como se escribieron.

## Novedades v1.140.0 — 12 de diciembre de 2026

### Actualizar desde la app

Cuando hay una versión nueva, abajo a la derecha aparece el aviso ámbar **«Hay una versión nueva: vX»**.

- **Administrador:** toca **«Ver novedades y actualizar»**. La ventana muestra qué trae cada versión y lo que pasará: se respalda la base de datos, la app puede dejar de responder de 3 a 5 minutos y, si la versión nueva no arranca bien, el sistema regresa solo a la actual. Escribe tu contraseña y toca **«Actualizar ahora»**. Verás el avance paso a paso; puedes cerrar la ventana y seguir trabajando (el aviso «Actualizando el sistema» tiene el botón **«Ver avance»**).
- **Demás usuarios:** ven «El administrador la instalará pronto». Durante la actualización aparece «Actualizando el sistema a vX»: guarda lo que estés capturando. Al terminar, la página se recarga sola.
- Si la actualización falla, la ventana lo explica (por ejemplo, «el sistema regresó solo a la v…») y la app sigue funcionando con la versión anterior. Cada intento queda en la bitácora de auditoría.

**Instalación una sola vez (quien administra el servidor):** después de actualizar a esta versión de la forma habitual, en la carpeta de la app del servidor ejecuta `sudo bash ./scripts/install-updater.sh`. Mientras no se instale, la ventana indica que el actualizador del servidor no está instalado.

El despliegue automático desde GitHub queda apagado: las versiones nuevas se instalan cuando el Administrador lo autoriza.

## Novedades v1.139.1 — 12 de diciembre de 2026

### Repuestos descontinuados ocultos por defecto

- En **Inventario → Repuestos** la lista muestra solo los repuestos **activos**.
- Usa el selector **Activos / Descontinuados / Todos** para cambiarlo.
- Si buscas algo que solo existe como descontinuado, aparece el aviso **«Hay N repuestos descontinuados que coinciden… Verlos»**.
- Para que la lista muestre siempre todos: **Configuración → Características → Inventario → Mostrar repuestos descontinuados por defecto** (solo Administrador).
- Los descontinuados no se ofrecen al registrar salidas, órdenes de trabajo, kits, planes, compras ni refacciones de activos.

## Novedades v1.139.0 — 11 de diciembre de 2026

### Adaptar los campos a tu empresa

- Ve a **Configuración → Campos personalizados** (solo Administrador) y elige la pestaña: Órdenes, Activos o Repuestos.
- En **Campos de Manvik**, por cada campo puedes:
  - quitar **Mostrar** para ocultarlo de los formularios (los datos ya capturados se conservan);
  - escribir otro **nombre**, por ejemplo «Reportó» en vez de «Nombre del solicitante»;
  - marcar **Obligatorio** para que no se pueda guardar sin él.
- Pulsa **Guardar campos**. Los formularios abiertos se actualizan solos.
- Los campos indispensables (título, zona, activo, nombre…) siempre se muestran. Para apagar un módulo completo usa **Configuración → Características**.

### Revisión de inventario

- Ve a **Inventario → Revisión de inventario**.
- **Copias de importaciones antiguas:** salidas o entradas repetidas que dejó una importación vieja. Vienen marcadas; pulsa **Eliminar seleccionados**.
- **Posibles dobles capturas:** revisa cada grupo y marca solo los movimientos que sobran.
- **Stock que no cuadra:** después de quitar repetidos, pulsa **Corregir stock**. Si dice «Requiere conteo físico», haz un conteo de ese repuesto.
- Solo el Administrador puede eliminar o corregir; todo queda en la auditoría.

## Novedades v1.138.1 — 9 de diciembre de 2026

### Stock igual a AppSheet aunque el motivo cambie de acentos

- Si un repuesto marcaba menos stock que en AppSheet después de importar, era porque una salida estaba repetida: una copia vieja con acentos (p. ej. «LÍNEA») y la de AppSheet sin ellos («LINEA»).
- Actualiza y vuelve a importar **Items - Inventory**: las copias repetidas se eliminan en todos los repuestos y el stock se recalcula. La vista previa muestra cuántas se quitarán.

## Novedades v1.138.0 — 9 de diciembre de 2026

### Logo y nombre de tu empresa

- Ve a **Configuración → Empresa** (solo Administrador).
- Escribe el **nombre de la empresa** y pulsa **Guardar**.
- Pulsa **Subir logo** y elige una imagen PNG, JPG o WebP de hasta 2 MB (se ve mejor horizontal y con fondo blanco o transparente). Con **Cambiar logo** o **Quitar** lo reemplazas o lo retiras.
- El logo y el nombre aparecen en el inicio de sesión, en el menú lateral, en el reporte de indicadores, el listado de órdenes impreso, la orden de compra y las etiquetas QR. Manvik sigue como nombre de la aplicación.
- **Después de actualizar a esta versión, sube el logo de tu empresa**: el logo que antes venía fijo ya no está incluido.

## Novedades v1.137.0 — 9 de diciembre de 2026

### La app ahora se llama Manvik

- Nuevo nombre y logo (engrane con M) en el inicio de sesión, el menú, la pestaña del navegador y el ícono de la app instalada en el celular. El logo de tu empresa sigue apareciendo.
- No tienes que hacer nada: tus datos, usuarios y respaldos siguen igual. Los cambios guardados sin conexión en los celulares se conservan.
- Las etiquetas QR nuevas dicen **MANVIK-…**; las etiquetas que ya tienes pegadas se siguen leyendo.
- Si instalaste la app en el celular, el ícono puede tardar en cambiar; si no cambia, quítala y vuelve a instalarla desde el navegador.

## Novedades v1.136.0 — 9 de diciembre de 2026

### Stock correcto al importar desde Google Sheets

- Al importar desde Sheets, el **stock de cada repuesto queda igual a la suma de sus movimientos**, como en AppSheet. Antes se quedaba con el valor de la primera importación.
- Si en AppSheet se **edita** o **borra** un movimiento, la siguiente importación lo corrige o lo quita en la app.
- Los movimientos repetidos que dejaban versiones anteriores se eliminan solos.
- Si el archivo de movimientos parece incompleto, no se borra nada y se muestra un aviso.
- Al terminar, el mensaje indica en cuántos repuestos se corrigió el stock (p. ej. «MTTO-0168: 204 → 35»).

## Novedades v1.135.1 — 9 de diciembre de 2026

### Opciones de Desarrollador más ordenada

- Arriba hay un **índice de secciones** que se queda fijo al bajar: **Respaldos**, **Importación**, **Integraciones**, **Seguridad y auditoría**, **Mantenimiento** y **Zona de peligro**. Toca una para ir directo.
- **Respaldos** va primero y a lo ancho: a la izquierda los botones (Crear, Restaurar, Descargar, Restaurar desde archivo) y a la derecha el respaldo automático, la copia de seguridad y la prueba de restauración.
- Todas las tarjetas usan los colores de la app: el verde es para la acción principal; el ámbar y el rojo solo aparecen en avisos y en la zona de peligro.
- Los botones para elegir archivos dicen **Elegir .zip** / **Elegir archivo** y muestran el nombre del archivo elegido.
- En Google Drive, cada campo tiene un nombre claro (Clave de API, Carpeta de inventario…) con el nombre técnico debajo.

## Novedades v1.135.0 — 9 de diciembre de 2026

### Configurar respaldos (frecuencia y disco externo)

En **Configuración → Opciones de Desarrollador → Respaldo del servidor** aparece el cuadro **Respaldo automático** con la frecuencia, el próximo respaldo, dónde se guarda y la copia de seguridad. El botón **Configurar respaldos** abre tres pasos:

1. **Frecuencia:** *Diario* (a una hora), *Cada N horas* (2, 3, 4, 6, 8 o 12, empezando a una hora) o *Días de la semana* (toca los días: L M M J V S D, y la hora). Debajo se lee en palabras, por ejemplo «lunes y jueves a las 03:30».
2. **Dónde se guarda el respaldo automático:** toca el **Disco del servidor** o tu **disco externo** (cada uno muestra cuánto espacio libre tiene). La carpeta se llena sola y la puedes cambiar. **Probar carpeta** revisa que se pueda escribir. Elige los **días a conservar**; la pantalla calcula cuántos respaldos se guardarán y cuánto ocuparán.
3. **Copia de seguridad en otro disco:** marca la casilla y elige el disco. Si quedaría en el mismo disco que el respaldo, la pantalla te avisa.

Toca **Guardar**: se aplica de inmediato, sin reiniciar.

Si el disco externo se desconecta, el respaldo **no** se guarda en el disco del servidor: falla y llega un aviso a la campana de los administradores. Vuelve a conectarlo (o elige otro disco) y usa **Crear respaldo**.

Si tu disco externo no aparece, abre **¿No aparece tu disco externo?** dentro de la ventana: explica cómo dejarlo montado en el servidor (una sola vez) y tiene el botón **Volver a buscar discos**.

Los respaldos que ya tenías se quedan en la carpeta anterior, siguen apareciendo en **Restaurar respaldo** y se borran solos al pasar los días a conservar.

## Novedades v1.134.0 — 9 de diciembre de 2026

### Copiar el nombre de un repuesto

Junto al nombre de cada repuesto hay un botón **copiar** (dos hojas): en la lista, en las tarjetas del celular y en la ficha del repuesto. Al tocarlo aparece «Nombre copiado» y ya puedes pegarlo donde lo necesites (WhatsApp, correo, una cotización). Con **clic derecho** sobre un repuesto también están **Copiar nombre** y **Copiar código**.

En la ficha, el nombre y la descripción ya se pueden seleccionar directamente, sin entrar a **Editar**.

### Borrador de OC desde stock bajo

El botón **Crear borrador OC desde stock bajo** abre primero una vista previa:

- Arriba, el resumen: cuántos borradores, cuántos repuestos, cuántos se omiten y el importe estimado.
- Un bloque por proveedor con sus repuestos: código, nombre, stock contra mínimo, cantidad a pedir, costo unitario e importe. Los que no tienen costo dicen «Sin costo».
- Al final, los que se omiten y por qué: sin proveedor asignado, o porque ya están en una OC abierta (con su folio).

Nada se crea hasta que tocas **Crear N borradores**. Después ves la lista de OC creadas (folio, proveedor, repuestos e importe) y el botón **Ir a Órdenes de Compra**.

## Novedades v1.133.1 — 9 de diciembre de 2026

Corrección en la importación desde Google Sheets: las solicitudes con **N/A** en la columna «Grupo:» se guardaban como **GRUPO A**, lo que inflaba las estadísticas de ese grupo. Ahora quedan sin grupo. Las órdenes ya importadas se corrigen solas en la siguiente importación.

## Novedades v1.133.0 — 8 de diciembre de 2026

Versión de mantenimiento: más estabilidad, sin cambios en la forma de trabajar. Las ventanas de código QR ya no fallan al abrirlas y cerrarlas varias veces, y un enlace a una orden, equipo o artículo que no existe muestra «no encontrado» en lugar de un error.

## Novedades v1.132.0 — 8 de diciembre de 2026

### Trabajar sin señal (técnicos)

Si el celular se queda sin señal, sigues viendo **Mis Órdenes** y el detalle de tus órdenes abiertas: la app las descarga sola mientras tienes conexión. Arriba verás «Sin conexión · datos de hace…», para que sepas qué tan reciente es lo que ves. Lo que cambies se guarda en el celular y se envía solo al volver la señal.

Si algo no se pudo enviar, toca **Ver pendientes**: cada cambio dice en qué orden y qué hiciste. Si otra persona cambió la orden mientras tanto, te lo indica; toca **Abrir orden**, revisa cómo quedó y elige **Reintentar** o **Eliminar**.

Al cerrar sesión se borra del celular la copia de las órdenes.

## Novedades v1.131.0 — 8 de diciembre de 2026

### Avisos y confirmaciones

Los mensajes de la app («Guardado», «Error al…») aparecen ahora como un aviso flotante de color (verde, rojo, ámbar o azul) que se quita solo o con la ✕. Cuando algo pide confirmación (por ejemplo, eliminar) aparece un cuadro de la app con **Cancelar** y el botón de la acción; Escape o Atrás cancelan.

### Botón Atrás

En el celular, el botón o gesto **Atrás** cierra la ventana que tengas abierta (detalle de orden, equipo, artículo…) y te deja en la misma página; antes te sacaba de la pantalla.

### Mi día (técnicos)

Al entrar a **Inicio** ves tus órdenes asignadas, en proceso, vencidas y urgentes; toca cualquiera para ver la lista. La tarjeta **Siguiente sugerida** abre la orden que conviene atender primero (primero la que ya está en proceso, luego las de mayor prioridad y, entre ellas, las vencidas o con fecha límite más cercana).

## Novedades v1.130.0 — 8 de diciembre de 2026

### Errores del sistema (solo Administrador)

Cuando algo falla en el servidor o en la app de alguien, queda registrado solo y te llega un aviso a la campana. En *Configuración → Errores del sistema* ves cada error una sola vez con cuántas veces ocurrió, a cuántos usuarios afectó, cuándo fue la primera y la última vez y el detalle técnico. Al corregirlo, pulsa **Marcar resuelto**; si vuelve a pasar se reabre solo y te avisa. Si a un usuario le aparece la pantalla «Algo salió mal», ya no tiene que reportarlo: el aviso te llega automáticamente. Detalle en [`monitor-errores.md`](monitor-errores.md).

## Novedades v1.129.0 — 8 de diciembre de 2026

### Mis sesiones (todos los usuarios)

En la barra lateral, junto a **Salir**, está el botón **Sesiones**. Muestra tus últimos accesos (fecha, navegador o dispositivo e IP) y los intentos fallidos con tu cuenta. Si ves uno que no reconoces, pulsa **Cerrar sesión en los demás dispositivos** y cambia tu contraseña: este dispositivo sigue dentro y los demás vuelven al inicio de sesión.

- La sesión se mantiene mientras uses la app; a los 7 días de haber iniciado sesión se pide la contraseña de nuevo.
- Cambiar tu contraseña cierra la sesión en tus otros dispositivos.

### Inicios de sesión (solo Administrador)

*Configuración → Inicios de sesión* muestra quién entró, desde qué dispositivo y los intentos fallidos (hasta 6 meses). Puedes filtrar por periodo, ver solo los fallidos y buscar por nombre, correo o IP. **Cerrar sesiones** saca a una persona de todos sus dispositivos (por ejemplo, si perdió el teléfono). Si una cuenta tiene 5 intentos fallidos en 15 minutos recibes un aviso. Detalle en [`sesiones-seguras.md`](sesiones-seguras.md).

## Novedades v1.128.0 — 7 de diciembre de 2026

### Indicador de respaldos (solo Administrador)

En la barra lateral aparece **Respaldo · hace N h** con un punto de color:

- **Verde:** hay respaldo reciente, copia fuera del servidor y la restauración se probó esta semana.
- **Ámbar:** algo hay que revisar (por ejemplo, no hay copia fuera del servidor).
- **Rojo:** los respaldos están en riesgo (más de dos días sin respaldo o la prueba de restauración falló).

Al hacer clic ves qué falta y el botón **Ir a Respaldos**. En *Configuración → Opciones de Desarrollador → Respaldo del servidor* está **Probar restauración ahora**: carga el último respaldo en una base aparte para comprobar que sirve, sin tocar los datos en uso. Además se prueba sola cada domingo, y si un respaldo falla te llega un aviso. Detalle en [`respaldos-comprobados.md`](respaldos-comprobados.md).

## Novedades v1.127.0 — 7 de diciembre de 2026

- **KPI y Metas → Cumplimiento MTTR:** las OT correctivas cerradas sin tiempo registrado (cronómetro en 0) ya no cuentan como reparadas a tiempo. Se excluyen del porcentaje y la tarjeta indica cuántas fueron («N sin tiempo válido»). Por eso el porcentaje puede bajar: refleja mejor la realidad. Para que cuenten, usa Iniciar/Finalizar en la OT.
- **Actualizaciones más seguras (para quien administra el servidor):** antes de instalar una versión nueva se compila y se prueba; si algo falla no se instala. Se respalda la base antes de actualizar y, si la versión nueva no arranca, el sistema vuelve solo a la anterior. Detalle en [`despliegue-seguro.md`](despliegue-seguro.md).

## Novedades v1.126.0 — 7 de diciembre de 2026

### Jerarquía de equipos (Activos → detalle → Jerarquía)

Para saber de qué máquina forma parte cada motor, bomba o reductor, y cuánto cuesta la máquina completa.

1. **Agregar un componente:** en el detalle del equipo, pestaña **Jerarquía** → **Agregar componente** (o, al crear un activo, el campo **Pertenece a**). El componente toma la zona del equipo padre.
2. **Ver la familia:** la pestaña muestra la ruta (Zona › Equipo › Componente), los indicadores **Solo este equipo** y **Con sus componentes** (OT, abiertas, correctivas, paros, costo y MTBF estimado), un árbol donde cada renglón suma lo que cuelga de él y las últimas OT de toda la familia. Elige 90 días, 12 meses o Todo.
3. **Mover un componente** (p. ej. el motor pasó a otra máquina): **Cambiar equipo padre**, elige el nuevo y escribe el motivo. Se mueve con sus subcomponentes y queda en el **Historial de montajes**. Sus OT pasadas siguen con el componente.

En la tabla de Activos se ve «↳ de Inyectora 4» bajo cada componente, y en el detalle de una OT, «Componente de …».

### Horas estimadas vs reales

Para planear la semana con horas y no solo con número de OT.

- **Estimar** (Administrador o Gestionador): al crear la OT («⏱ Horas estimadas») o después, en el detalle de la OT → **Estimar / Cambiar**. En un plan preventivo, «Horas estimadas por ejecución»: cada OT que genere nace estimada.
- **En la OT** se ve cuánto lleva y cuánto falta («Lleva 1 h 33 min de 3 h · faltan 1 h 27 min»); la barra se pone roja si se pasa.
- **Carga de trabajo:** columna **Comprometido** = horas que le faltan a cada técnico de sus OT estimadas contra sus horas de turno; la sugerencia de asignación elige a quien tenga menos comprometido.
- **Desempeño del equipo:** columna **Eficiencia** = estimado ÷ real de las OT cerradas con estimación (100 % = tardó lo previsto). Es informativa, no cambia el índice.
- **Planes Preventivos:** columna **Horas** con la etiqueta *Bien dimensionado*, *Tarda más* o *Tarda menos* según la mediana de las últimas OT cerradas; **Usar X h** corrige el plan y sus OT pendientes de un clic.

Las horas son el tiempo del cronómetro de la OT (Iniciar/Pausar/Finalizar), no horas-hombre. Detalle en [`jerarquia-y-horas.md`](jerarquia-y-horas.md).

- **Corrección:** al editar un activo ya no se pierde su categoría.

## Novedades v1.125.0 — 7 de diciembre de 2026

### Conteos físicos (Inventario → Conteos físicos)

Para comprobar que lo que dice el sistema es lo que hay en el estante, y corregirlo con un registro.

1. **Crear** (Administrador o Gestionador): elige la ubicación y/o categoría; la vista previa dice cuántos artículos entran. Asigna a quien contará (le llega un aviso) y deja activado **Conteo ciego** para que no vea la existencia del sistema y cuente lo que realmente hay.
2. **Contar** (desde el celular): escribe la cantidad de cada artículo; se guarda sola y **Enter** pasa al siguiente. **Escanear** lee el QR de la etiqueta y lleva al artículo. Puedes dejar una nota (caja dañada, estaba en otra ubicación…). Si prefieres papel, **Hoja de conteo** genera un PDF.
3. **Enviar a revisión** cuando termines.
4. **Revisar**: quien gestiona ve, por artículo, existencia del sistema, diferencia y su valor. Si una diferencia es grande o dudosa, **Reabrir para recontar**.
5. **Aplicar ajustes**: las existencias se corrigen y cada diferencia queda en **Movimientos** como «Ajuste por conteo físico CF-…». Los artículos sin contar no se ajustan.

La lista muestra la **exactitud de inventario** de los últimos 90 días y el valor de faltantes y sobrantes. Los ajustes por conteo no se cuentan como salidas en *Registro de salidas*. Detalle en [`conteo-fisico.md`](conteo-fisico.md).

## Novedades v1.124.0 — 7 de diciembre de 2026

### Registro de salidas (Estadística → Registro de salidas, solo Administrador)

Responde **quién está registrando las salidas de refacciones y quién no**. No cuenta solo salidas: compara lo que cada persona registró contra las OT que cerró.

- **Cobertura:** de las OT finalizadas en el periodo donde la persona estaba asignada, qué porcentaje tiene al menos una salida ligada. Si el supervisor capturó la salida por el técnico, la OT sí cuenta.
- **Comparación contra el equipo:** no todas las OT llevan refacción, por eso cada persona se compara contra la cobertura del equipo (la marca negra en la barra).
- **Semáforo:** *No registra* (rojo), *Revisar* (ámbar), *Registra* (verde). En gris: *Ausente* (Horarios dice que no trabajó: vacaciones, incapacidad, falta o permiso) y *Sin actividad* (no cerró OT ni registró salidas). El botón **¿Cómo se calcula?** explica las reglas en pantalla.
- **Detalle por persona:** al hacer clic se ven sus **OT cerradas sin salida** (cada una abre la orden), sus últimas salidas y un resumen (días trabajados, salidas sin OT, capturadas para otros, importadas de Sheets).
- **Calidad del dato:** avisa si la importación de Sheets creó usuarios automáticamente (suele ser un correo mal escrito: esas salidas no se le cuentan a la persona real) y lista los movimientos de usuarios fuera del equipo evaluado.
- **Periodo:** 7, 14, 30 o 90 días, o un rango de fechas. Exporta a **Excel** (hoja por persona y hoja de OT sin salida) y **PDF**.
- En celular, la tabla se muestra como tarjetas.

Se evalúa a los usuarios activos con rol Técnico o Gestionador. Detalle técnico en [`registro-salidas.md`](registro-salidas.md).

- **Corrección:** los cálculos del servidor que usan Horarios (Desempeño del equipo, Carga de trabajo y este tablero) ya cuentan el **primer día** de cada patrón de turno, igual que la pantalla de Horarios.
- **Canal:** estable.

## Novedades v1.123.5 — 4 de diciembre de 2026

- **Nuevo:** las pruebas ahora sí corren con un comando: `npm test` en backend (23 pruebas unitarias, sin base de datos) y en frontend (21 pruebas). Antes el comando del backend era solo un texto de relleno y el frontend no tenía comando.
- **Corrección:** 4 pruebas de patrones de turno esperaban el diseño viejo de un solo patrón; ahora verifican el diseño actual de historial con vigencias (al asignar se crea un periodo nuevo y se cierra el vigente el día anterior).
- **Nuevo:** `npm run test:integration` en backend corre las 12 pruebas de integración, cada una en su base temporal. Requieren PostgreSQL y el `.env` del servidor.
- **Canal:** estable.

## Novedades v1.123.4 — 4 de diciembre de 2026

- **Nuevo:** la app abre más rápido en el celular: el paquete inicial pasó de ~958 KB a ~301 KB. El escáner QR, el panel del asistente de IA y la ventana de versión ahora se descargan solo cuando se usan, no al abrir la app. Todo funciona igual, solo cambia cuándo se descarga.
- **Canal:** estable.

## Novedades v1.123.3 — 4 de diciembre de 2026

- **Nuevo:** en celular, la barra inferior (OT, Mensajes, Escanear, Inventario, Inicio) sale por defecto para todos los roles, no solo para técnicos. Se puede desactivar en Configuración → Interfaz móvil.
- **Nuevo:** en celular, las tablas de Usuarios, Solicitantes e Inventario arrancan en vista de tarjetas; el selector Tabla / Tarjetas sigue disponible y recuerda tu elección.
- **Nuevo:** en celular, los modales ocupan toda la pantalla. Los paneles laterales y las hojas inferiores no cambian.
- **Canal:** estable.

## Novedades v1.72.0 — 2 de noviembre de 2026

- **Nuevo:** Asistente GTZ AI (Nivel 2) con panel flotante, respuestas en Markdown y herramientas de solo lectura sobre órdenes, inventario, activos, turnos y guías.
- **Inicio:** botón **Excel** en **Resumen por periodo** para descargar las cifras y todas las órdenes del rango filtrado, con el histórico completo cuando no hay fechas.
- **Seguridad:** permisos por rol, técnicos limitados a sus órdenes, costos ocultos sin `MANAGE_INVENTORY` y rate limit de 20 solicitudes cada 5 minutos por usuario.
- **Configuración:** proveedor compatible con OpenAI, fallback de modelo y modo gratuito con modelos `:free` de OpenRouter. Detalle en [`AI_ASSISTANT.md`](AI_ASSISTANT.md).
- **Diagnóstico:** estado del asistente y prueba de conexión en Opciones de Desarrollador.
- **Canal:** estable.
