import type { Router, Request, Response, NextFunction } from 'express';

/**
 * Todas las tablas usan UUID como id. Un id mal formado en la URL («/work-orders/abc») llegaba
 * hasta PostgreSQL, que lo rechaza, y el controlador respondía 500 (y el monitor lo registraba
 * como error del sistema). Con este guardia esa ruta se salta: si otra ruta coincide (p. ej. una
 * fija como «/summary» declarada después), la atiende; si no, la API responde 404.
 */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parámetros de ruta que siempre son UUID (los demás —folio, entity, file…— no se tocan). */
export const UUID_PARAM_NAMES = [
  'id',
  'workOrderId',
  'userId',
  'assetId',
  'technicianId',
  'messageId',
  'entityId',
  'rowId',
  'relationId',
  'readingId',
  'problemId',
  'causeId',
  'lineId',
  'fileId',
  'docId',
  'costId',
  'sectionId',
  'triggerId',
] as const;

export function isUuid(value: unknown): boolean {
  return typeof value === 'string' && UUID_RE.test(value);
}

function skipRouteUnlessUuid(_req: Request, _res: Response, next: NextFunction, value: unknown) {
  if (isUuid(value)) next();
  else next('route');
}

export function guardUuidParams(router: Router): Router {
  for (const name of UUID_PARAM_NAMES) router.param(name, skipRouteUnlessUuid);
  return router;
}
