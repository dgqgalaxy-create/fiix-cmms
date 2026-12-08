import { getWorkOrderById, getWorkOrdersPage } from '../api/workOrders';

/**
 * Prepara al técnico para trabajar sin señal: con conexión, descarga en segundo plano su lista
 * «Mis Órdenes» y el detalle de cada orden abierta. Las respuestas quedan en la copia sin
 * conexión (offlineReadCache) por el mismo camino que cualquier lectura.
 */

/** Mismos parámetros que usa la pestaña «Mis Órdenes» (Dashboard → buildListParams). */
export const MINE_LIST_PARAMS = { tab: 'mine' as const, sort: 'newest' as const, page: 1, limit: 20 };
/** Detalles descargados como máximo por pasada. */
export const WARMUP_MAX_DETAILS = 30;
/** Una pasada como mucho cada 20 minutos por pestaña. */
const WARMUP_INTERVAL_MS = 20 * 60 * 1000;

let lastRun = 0;
let running: Promise<number> | null = null;

export function warmOfflineReads(force = false): Promise<number> {
  if (running) return running;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return Promise.resolve(0);
  const now = Date.now();
  if (!force && now - lastRun < WARMUP_INTERVAL_MS) return Promise.resolve(0);
  lastRun = now;
  running = (async () => {
    let done = 0;
    try {
      const page = await getWorkOrdersPage(MINE_LIST_PARAMS);
      const open = page.data.filter((wo) => wo.status !== 'FINALIZADO' && wo.status !== 'ANULADO');
      // Una a la vez: no competir con lo que el técnico está abriendo.
      for (const wo of open.slice(0, WARMUP_MAX_DETAILS)) {
        if (!navigator.onLine) break;
        try {
          await getWorkOrderById(wo.id);
          done += 1;
        } catch {
          /* una orden que falla no detiene las demás */
        }
      }
    } catch {
      lastRun = 0; // reintentar en la próxima ocasión
    }
    return done;
  })().finally(() => {
    running = null;
  });
  return running;
}
