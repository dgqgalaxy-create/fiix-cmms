import type { WorkOrder } from '../api/workOrders';

export const OPEN_STATUSES = new Set(['PENDIENTE', 'EN_PROCESO', 'EN_ESPERA']);

/** Orden sugerida para trabajar: la que está en proceso, luego urgentes, vencidas, fecha límite y antigüedad. */
export function pickNextOrder(orders: WorkOrder[], now: number): WorkOrder | null {
  const due = (wo: WorkOrder) => (wo.due_date ? new Date(wo.due_date).getTime() : Number.POSITIVE_INFINITY);
  const score = (wo: WorkOrder) => [
    wo.status === 'EN_PROCESO' ? 0 : 1,
    wo.priority === 'URGENTE' ? 0 : wo.priority === 'NORMAL' ? 1 : 2,
    due(wo) < now ? 0 : 1,
    due(wo),
    new Date(wo.created_at).getTime(),
  ];
  return (
    [...orders].sort((a, b) => {
      const sa = score(a);
      const sb = score(b);
      for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) return sa[i] - sb[i];
      return 0;
    })[0] ?? null
  );
}

export function greetingFor(hour: number): string {
  return hour < 12 ? 'Buenos días' : hour < 19 ? 'Buenas tardes' : 'Buenas noches';
}
