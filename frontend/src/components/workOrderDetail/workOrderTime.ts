import type { WorkOrder } from '../../api/workOrders';

/** Textos y tiempos del detalle de la orden. Funciones puras (con pruebas). */

const STATUS_LABELS: Record<string, string> = {
  PENDIENTE: 'Pendiente',
  EN_PROCESO: 'En Proceso',
  EN_ESPERA: 'En Espera',
  FINALIZADO: 'Finalizado',
  ANULADO: 'Anulado',
};

export const statusLabel = (status: string) => STATUS_LABELS[status] || status.replace(/_/g, ' ');

/** «Ana López» → «AL». */
export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((n) => n[0])
    .join('')
    .toUpperCase();

const hm = (ms: number) => {
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  const remainingMins = minutes % 60;
  return hours > 0 ? `${hours}h ${remainingMins}m` : `${minutes}m`;
};

type TimedOrder = Pick<WorkOrder, 'accumulated_time_ms' | 'status' | 'last_resumed_at' | 'started_at' | 'completed_at'>;

/**
 * Tiempo de trabajo efectivo: lo acumulado entre pausas más el tramo en curso si está en
 * proceso. Órdenes antiguas sin acumulado: de inicio a fin.
 */
export function workedTimeLabel(wo: TimedOrder, now = Date.now()): string {
  let diffMs = 0;
  if (wo.accumulated_time_ms) diffMs += wo.accumulated_time_ms;
  if (wo.status === 'EN_PROCESO' && wo.last_resumed_at) {
    diffMs += now - new Date(wo.last_resumed_at).getTime();
  }
  if (diffMs === 0 && wo.started_at && wo.completed_at) {
    diffMs = new Date(wo.completed_at).getTime() - new Date(wo.started_at).getTime();
  }
  if (diffMs <= 0) return '0 min';
  return hm(diffMs);
}

/** Tiempo en pausa (de inicio a fin menos lo trabajado); null si es menos de un minuto o no aplica. */
export function pausedTimeLabel(wo: TimedOrder): string | null {
  if (!wo.started_at || !wo.completed_at || !wo.accumulated_time_ms) return null;
  const grossMs = new Date(wo.completed_at).getTime() - new Date(wo.started_at).getTime();
  const pausedMs = grossMs - wo.accumulated_time_ms;
  if (pausedMs <= 60000) return null;
  return hm(pausedMs);
}
