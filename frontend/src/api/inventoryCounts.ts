import api from './axios';

export type CountStatus = 'EN_CONTEO' | 'EN_REVISION' | 'APLICADO' | 'CANCELADO';

export interface CountSummary {
  lines: number;
  counted: number;
  pending: number;
  progress_pct: number;
  // Solo para quien puede ver existencias (gestión o conteo no ciego / aplicado).
  accuracy_pct?: number | null;
  with_variance?: number;
  large_variances?: number;
  shortage_lines?: number;
  surplus_lines?: number;
  shortage_value?: number;
  surplus_value?: number;
  net_value?: number;
  absolute_value?: number;
}

interface PersonRef {
  id: string;
  name: string;
}

export interface InventoryCount {
  id: string;
  folio: number;
  folio_label: string;
  name: string;
  status: CountStatus;
  blind: boolean;
  notes: string | null;
  scope_label: string;
  location: PersonRef | null;
  category: PersonRef | null;
  created_by: PersonRef;
  assigned_to: PersonRef | null;
  applied_by: PersonRef | null;
  created_at: string;
  submitted_at: string | null;
  applied_at: string | null;
  cancelled_at: string | null;
  summary: CountSummary;
}

export interface InventoryCountLine {
  id: string;
  item: {
    id: string;
    internal_code: string;
    name: string;
    uom: string;
    qty_mode: string;
    image_url: string | null;
    location: string | null;
    category: string | null;
  };
  counted_qty: number | null;
  counted_at: string | null;
  counted_by: PersonRef | null;
  note: string | null;
  adjusted: boolean;
  // Solo visibles para quien puede ver existencias.
  expected_qty?: number;
  system_qty?: number | null;
  current_stock?: number;
  unit_cost?: number;
  counted?: boolean;
  variance?: number | null;
  variance_value?: number | null;
  variance_pct?: number | null;
  large?: boolean;
}

export interface CountOptions {
  locations: Array<{ id: string; name: string; items: number }>;
  categories: Array<{ id: string; name: string; items: number }>;
  users: Array<{ id: string; name: string; role: string }>;
  max_lines: number;
}

export interface CountScope {
  location_id?: string | null;
  category_id?: string | null;
  item_ids?: string[];
  only_with_stock?: boolean;
}

export const listInventoryCounts = async (status: 'open' | 'closed' | 'all') =>
  (await api.get<{ can_manage: boolean; counts: InventoryCount[] }>('/inventory-counts', { params: { status } })).data;

export const getInventoryCountOptions = async () => (await api.get<CountOptions>('/inventory-counts/options')).data;

export const previewInventoryCount = async (scope: CountScope) =>
  (await api.post<{ items: number; busy: number; max_lines: number }>('/inventory-counts/preview', scope)).data;

export const createInventoryCount = async (
  payload: CountScope & { name?: string; assigned_to_id?: string | null; blind?: boolean; notes?: string }
) => (await api.post<{ id: string; folio_label: string; items: number; busy_excluded: number }>('/inventory-counts', payload)).data;

export const getInventoryCount = async (id: string) =>
  (
    await api.get<{ can_manage: boolean; can_count: boolean; count: InventoryCount; lines: InventoryCountLine[] }>(
      `/inventory-counts/${id}`
    )
  ).data;

export const recordInventoryCountLine = async (id: string, lineId: string, payload: { counted_qty: number | null; note?: string | null }) =>
  (await api.put<{ line: InventoryCountLine }>(`/inventory-counts/${id}/lines/${lineId}`, payload)).data;

export const submitInventoryCount = async (id: string) => (await api.post(`/inventory-counts/${id}/submit`)).data;
export const reopenInventoryCount = async (id: string) => (await api.post(`/inventory-counts/${id}/reopen`)).data;
export const cancelInventoryCount = async (id: string) => (await api.post(`/inventory-counts/${id}/cancel`)).data;
export const applyInventoryCount = async (id: string) =>
  (
    await api.post<{ status: CountStatus; counted: number; adjusted: number; shortage_value: number; surplus_value: number }>(
      `/inventory-counts/${id}/apply`
    )
  ).data;

/** Mensaje de error del servidor (axios) o uno genérico. */
export const apiErrorMessage = (error: unknown, fallback: string): string =>
  (error as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;

export const apiErrorDetails = <T>(error: unknown): T | undefined =>
  (error as { response?: { data?: { details?: T } } })?.response?.data?.details;
