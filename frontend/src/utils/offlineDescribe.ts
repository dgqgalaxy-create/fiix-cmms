import { apiPath } from './offlineReadPolicy';

/**
 * Descripción en palabras de un cambio guardado sin conexión (bandeja de pendientes), en lugar
 * de «PATCH http://…/api/work-orders/uuid». Sin dependencias del navegador: se prueba en Node.
 */

const STATUS: Record<string, string> = {
  PENDIENTE: 'Pendiente',
  EN_PROCESO: 'En proceso',
  EN_ESPERA: 'En espera',
  FINALIZADO: 'Finalizada',
  ANULADO: 'Anulada',
};

const SECTIONS: Array<[RegExp, string]> = [
  [/^\/work-orders/, 'Orden de trabajo'],
  [/^\/checklists?/, 'Checklist'],
  [/^\/inventory/, 'Inventario'],
  [/^\/assets/, 'Equipo'],
  [/^\/meters/, 'Medidor'],
  [/^\/notes/, 'Nota'],
  [/^\/messages|^\/chat/, 'Mensaje'],
  [/^\/requests/, 'Solicitud'],
];

export type QueuedChangeInfo = {
  /** «Orden de trabajo», «Checklist»… */
  section: string;
  /** Qué se hizo, en palabras: «Cambiar estado a En espera», «Unirse a la orden»… */
  action: string;
  /** Id de la orden de trabajo afectada (para mostrar el folio y abrirla), si aplica. */
  workOrderId: string | null;
  /** El servidor respondió que otra persona ya cambió el registro (HTTP 409). */
  conflict: boolean;
};

function fieldsOf(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object') return {};
  const b = body as { fields?: unknown };
  // Cambios con fotos: los campos viajan aparte de los archivos.
  if (b.fields && typeof b.fields === 'object') return b.fields as Record<string, unknown>;
  return body as Record<string, unknown>;
}

export function describeQueuedChange(method: string, url: string, body: unknown, lastError?: string): QueuedChangeInfo {
  const path = apiPath(url);
  const m = (method || '').toUpperCase();
  const section = SECTIONS.find(([re]) => re.test(path))?.[1] ?? 'Cambio';
  const wo = path.match(/^\/work-orders\/([^/]+)(\/[^/]+)?/);
  const workOrderId = wo && wo[1] !== 'bulk' ? wo[1] : null;
  const sub = wo?.[2]?.slice(1) ?? '';
  const f = fieldsOf(body);
  const hasPhotos = !!(body && typeof body === 'object' && Array.isArray((body as { files?: unknown }).files) && (body as { files: unknown[] }).files.length);

  let action: string;
  if (m === 'DELETE') action = 'Eliminar';
  else if (workOrderId && sub === 'join') action = 'Unirse a la orden';
  else if (workOrderId && sub) action = `Registrar ${sub.replace(/-/g, ' ')}`;
  else if (workOrderId && typeof f.status === 'string' && STATUS[f.status]) action = `Cambiar estado a ${STATUS[f.status]}`;
  else if (workOrderId) action = 'Actualizar datos de la orden';
  else if (m === 'POST') action = 'Registrar';
  else action = 'Actualizar';
  if (hasPhotos) action += ' (con fotos)';

  return { section, action, workOrderId, conflict: /\b409\b|conflicto/i.test(lastError || '') };
}
