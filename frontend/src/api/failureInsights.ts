import api from './axios';

export interface RecentFailureOrder {
  id: string;
  folio: number;
  title: string;
  status: string;
  created_at: string;
  failure_problem: { name: string } | null;
}

export interface RecentFailures {
  days: number;
  count: number;
  orders: RecentFailureOrder[];
}

/** Correctivos del equipo en los últimos 30 días (aviso de falla repetida). */
export const getRecentAssetFailures = async (assetId: string, excludeId?: string): Promise<RecentFailures> => {
  const response = await api.get('/work-orders/recent-failures', { params: { asset_id: assetId, ...(excludeId ? { exclude: excludeId } : {}) } });
  return response.data;
};

export interface RcaSuggestion {
  cause_id: string;
  cause_name: string;
  remedy_id: string | null;
  remedy_name: string | null;
  count: number;
  asset_count: number;
}

/** Causa → solución más registradas para un problema (primero las del mismo equipo). */
export const getRcaSuggestions = async (problemId: string, assetId?: string): Promise<RcaSuggestion[]> => {
  const response = await api.get('/rca/suggestions', { params: { problem_id: problemId, ...(assetId ? { asset_id: assetId } : {}) } });
  return response.data.suggestions ?? [];
};

export interface ChecklistWorkOrder {
  id: string;
  folio: number;
  status: string;
  checklist_row_id: string;
}

/** Órdenes creadas desde las filas «No OK» de un checklist. */
export const getChecklistWorkOrders = async (checklistId: string): Promise<ChecklistWorkOrder[]> => {
  const response = await api.get(`/checklists/${checklistId}/work-orders`);
  return response.data;
};
