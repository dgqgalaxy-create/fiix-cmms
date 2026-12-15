import api from './axios';

/** Respuesta de GET /api/home/overview: «Hoy» y alertas de otros módulos para Inicio. */
export type HomeOverview = {
  today: string;
  created_today: number;
  closed_today: number;
  oldest_open: { id: string; folio: number | null; title: string; created_at: string; days: number } | null;
  pm_overdue: number;
  pm_due_today: number;
  /** null = módulo de inventario apagado. */
  low_stock: number | null;
  /** null = módulo de checklist apagado. */
  checklist_today: { exists: boolean; status: 'DRAFT' | 'COMPLETED' | 'REVIEWED' | 'NON_COMPLIANCE' | null; id: string | null } | null;
  approvals_pending: number;
  /** Compras aprobadas/enviadas cuya fecha esperada ya pasó; null = módulo de compras apagado. */
  late_purchases: number | null;
};

export const getHomeOverview = async (signal?: AbortSignal): Promise<HomeOverview> =>
  (await api.get('/home/overview', { signal })).data;
