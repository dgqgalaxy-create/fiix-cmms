/**
 * Qué lecturas (GET) se guardan para consultarlas sin conexión y cómo se identifican.
 * Sin dependencias del navegador: se prueba en Node.
 */

/** Rutas de la API (sin /api) que el técnico necesita en campo. */
const CACHEABLE_READS: RegExp[] = [
  /^\/work-orders(\/[^/]+)?$/, // lista y detalle de órdenes
  /^\/work-orders\/mine-open-count$/,
  /^\/assets(\/[^/]+)?$/, // lista y ficha de equipos
  /^\/inventory\/items$/, // repuestos para consumir en la orden
  /^\/zones$/,
];

/** Lecturas que nunca se guardan aunque coincidan (cifras de gestión, exportaciones). */
const NEVER_CACHE = /\/(summary|export|line-stoppage|requesters|stats|kpi)/i;

/** Días que se conserva una lectura guardada. Pasado ese plazo ya no se muestra. */
export const OFFLINE_READ_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Lecturas guardadas por usuario como máximo (se borran las más antiguas). */
export const OFFLINE_READ_MAX_ENTRIES = 200;
/** Respuestas más grandes que esto no se guardan (listas completas de administración). */
export const OFFLINE_READ_MAX_BYTES = 1_500_000;

/** Ruta de la API sin origen ni prefijo /api ni consulta: «/work-orders/abc». */
export function apiPath(fullUrl: string): string {
  const noQuery = fullUrl.split('?')[0].split('#')[0];
  const noOrigin = noQuery.replace(/^[a-z]+:\/\/[^/]+/i, '');
  const noApi = noOrigin.replace(/^\/api(?=\/|$)/, '');
  return noApi.replace(/\/+$/, '') || '/';
}

export function isCacheableRead(fullUrl: string): boolean {
  const path = apiPath(fullUrl);
  if (NEVER_CACHE.test(path)) return false;
  return CACHEABLE_READS.some((re) => re.test(path));
}

/**
 * Llave estable de una lectura: usuario + ruta + parámetros ordenados (el mismo filtro escrito
 * en otro orden es la misma lectura). Se ignoran parámetros vacíos y de «anti caché».
 */
export function readCacheKey(userId: string, fullUrl: string): string {
  const [, query = ''] = fullUrl.split('?');
  const params = new URLSearchParams(query);
  const pairs: Array<[string, string]> = [];
  params.forEach((v, k) => {
    if (v === '' || v === 'undefined' || k === '_' || k === 't') return;
    pairs.push([k, v]);
  });
  pairs.sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  const qs = pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  return `${userId}|${apiPath(fullUrl)}${qs ? `?${qs}` : ''}`;
}

export function isFreshRead(savedAt: number, now: number, maxAge = OFFLINE_READ_MAX_AGE_MS): boolean {
  return Number.isFinite(savedAt) && savedAt <= now + 60_000 && now - savedAt <= maxAge;
}

/** Llaves a borrar para dejar a cada usuario con `max` lecturas (se quitan las más viejas). */
export function keysToEvict(
  entries: Array<{ key: string; userId: string; savedAt: number }>,
  max = OFFLINE_READ_MAX_ENTRIES,
  now = Date.now(),
): string[] {
  const out: string[] = [];
  const byUser = new Map<string, Array<{ key: string; savedAt: number }>>();
  for (const e of entries) {
    if (!isFreshRead(e.savedAt, now)) {
      out.push(e.key);
      continue;
    }
    const list = byUser.get(e.userId) ?? [];
    list.push(e);
    byUser.set(e.userId, list);
  }
  for (const list of byUser.values()) {
    if (list.length <= max) continue;
    list.sort((a, b) => b.savedAt - a.savedAt);
    for (const e of list.slice(max)) out.push(e.key);
  }
  return out;
}

/** «hace 5 min», «hace 3 h», «hace 2 días»: antigüedad de lo que se muestra sin conexión. */
export function describeAge(savedAt: number, now: number): string {
  const min = Math.max(0, Math.round((now - savedAt) / 60_000));
  if (min < 1) return 'hace un momento';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return `hace ${d} día${d === 1 ? '' : 's'}`;
}
