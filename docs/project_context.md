# Contexto Global del Proyecto (CMMS)

## Versión actual (estable)

v1.126.0, 7 de diciembre de 2026: jerarquía de equipos (equipo → componente → subcomponente, indicadores y MTBF de la familia, historial de montajes) y horas estimadas vs reales en OT y planes preventivos (horas comprometidas en Carga de trabajo, eficiencia en Desempeño del equipo, dimensionamiento de preventivos). [Alcance y despliegue](releases/v1.126.0.md). **Canal estable.**

## Versión estable vigente

v1.66.0, 29 de septiembre de 2026. Punto de restauración: `v1.66.0-stable` / `backup/v1.66.0-stable`. Ver [mejoras y validación](releases/v1.66.0.md).

## ¿Qué estamos construyendo?
Un Sistema Computarizado de Gestión de Mantenimiento (CMMS / GMAO) self-hosted para entornos industriales. Nombre del producto: **GTZ CMMS**.

## Filosofía de Diseño
- **Estética industrial:** base slate/emerald, interfaces limpias y usables en escritorio y móvil (capa específica para técnicos en celular).
- **Rendimiento:** React + Vite, paginación y actualización en tiempo casi real sin F5.
- **Automatización:** menos clics (imágenes de refacciones, stock crítico → borrador OC, PMs por calendario, SLA).

## Módulos Desarrollados (Completados)
1. **Autenticación y Usuarios:** Roles ADMINISTRADOR, GESTIONADOR, TECNICO con matriz de permisos.
2. **Inicio (`/home`):** Resumen operativo (Pareto, tarjetas de estado, cierres de la semana). *No* es el módulo de KPIs/MTTR ni el calendario de turnos.
3. **KPIs (`/kpis`):** MTTR/MTBF, costos, dashboard de técnicos, metas; informe **MTTR/MTBF por línea (L1–L5)** con periodo seleccionable y desglose por equipo.
4. **Calendario / Roster:** Turnos, excepciones y festivos (módulo aparte de Inicio).
5. **Gestión de Activos:** Catálogo, zonas, historial «de un vistazo», QR; tabla **personalizable por usuario** (columnas a mostrar y orden, guardado en el navegador).
6. **Órdenes de Trabajo:** Creación, estados, evidencias, consumo de refacciones al cerrar, presencia/bloqueo suave, Socket.IO.
7. **Directorio y Solicitantes:** Personal interno vs solicitantes externos.
8. **Mantenimientos Preventivos:** Frecuencias por Días / Semanas / Meses / Años + cron que genera OTs. *(Medidores/CBM: backlog.)*
9. **Análisis de Causa Raíz (RCA):** Árbol **Problema → Causa → Solución** (opcional al cerrar correctivas).
10. **Inventario y Compras:** Refacciones, ubicaciones, proveedores, stock crítico, OC digitales; búsqueda de imágenes vía API DuckDuckGo (no Puppeteer).
11. **Portal `/request`:** Reporte público sin login; foto opcional.
12. **Checklist Diario:** Un checklist por día; tareas Check / Número / Texto; columnas configurables.
13. **Manual de Usuario:** Integrado en la app + `docs/manual_usuario.md` de referencia.
14. **SLA y notificaciones:** Umbrales por prioridad; Telegram + in-app; campana.
15. **Capa móvil técnico:** Barra Mis OT / Escanear / Inventario / Inicio.
16. **Despliegue:** `install.sh` y `update.sh` (Docker Compose `docker-compose.yml`); producción UI+API en `:3000`, nginx o Cloudflare Tunnel opcional.
17. **Asistente GTZ AI:** chat flotante de solo lectura sobre PostgreSQL con 7 herramientas, permisos por rol, rate limit, fallback de modelo y diagnóstico desde Opciones de Desarrollador.

## Datos y documentación
- Seeds/importadores históricos: `backend/src/seed_*.ts`, herramientas en Opciones de desarrollador.
- `docs/` guarda manual, roadmap, contexto y estrategia (markdown). Los PDF de planta, si existen, son referencia externa.

## Próximo a implementar (ver detalle en `docs/roadmap.md`)
- **Importación Google Sheets + Drive:** Fase 1 (v1.46.1) — botón «Importar ahora» vía CSV público temporal (Sheets con enlace → Lector). Auto-sync y fotos Drive después. Ver `docs/roadmap.md`.
- **Mañana:** (1) integrar fotos; (2) fijar `America/Mexico_City` en parseo de fechas CSV + racha/récord (evitar ±1 día Mac vs servidor UTC).

## Tecnologías
- **Frontend:** React, TypeScript, Tailwind CSS v4, Vite, Lucide, Socket.IO client, PWA (parcial).
- **Backend:** Node.js 22+, Express, TypeScript, Prisma, PostgreSQL, Socket.IO, node-cron, Multer (`uploads/`).
- **Ops:** Docker, Docker Compose, `install.sh` / `update.sh`; producción `:3000` (UI+API); desarrollo UI Vite `:5173`.
