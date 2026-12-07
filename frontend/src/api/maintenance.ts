import axiosInstance from './axios';
import type { Asset } from './assets';
import type { Item } from './inventory';

export interface PlanItem {
  id: string;
  item_id: string;
  item?: Item;
  quantity_required: number;
}

export interface MaintenancePlan {
  id: string;
  title: string;
  description?: string;
  asset_id: string;
  asset?: Asset;
  frequency_type: 'DIAS' | 'SEMANAS' | 'MESES' | 'ANUAL';
  frequency_value: number;
  last_triggered_at?: string;
  next_due_date: string;
  days_in_advance: number;
  is_active: boolean;
  required_items: PlanItem[];
  /** Horas estimadas por ejecución; se copian a cada OT generada. */
  estimated_hours?: number | null;
  /** Estimación contra horas reales de sus últimas OT cerradas (solo lectura). */
  labor?: PlanLabor;
}

export type PlanSizing = 'SIN_ESTIMACION' | 'SIN_DATOS' | 'SUBESTIMADO' | 'SOBRESTIMADO' | 'ADECUADO';

export interface PlanLabor {
  sizing: PlanSizing;
  samples: number;
  avg_real_hours: number | null;
  ratio: number | null;
  suggested_hours: number | null;
}

export const getMaintenancePlans = async () => {
  const response = await axiosInstance.get<MaintenancePlan[]>('/maintenance/plans');
  return response.data;
};

export const createMaintenancePlan = async (data: Partial<MaintenancePlan>) => {
  const response = await axiosInstance.post<MaintenancePlan>('/maintenance/plans', data);
  return response.data;
};

export const updateMaintenancePlan = async (id: string, data: Partial<MaintenancePlan>) => {
  const response = await axiosInstance.patch<MaintenancePlan>(`/maintenance/plans/${id}`, data);
  return response.data;
};

export const deleteMaintenancePlan = async (id: string) => {
  await axiosInstance.delete(`/maintenance/plans/${id}`);
};

/** Ajusta solo la estimación del plan; con applyToOpen también la de sus OT pendientes. */
export const updateMaintenancePlanEstimate = async (id: string, estimatedHours: number | null, applyToOpen = false) =>
  (
    await axiosInstance.patch<{ id: string; estimated_hours: number | null; updated_orders: number }>(
      `/maintenance/plans/${id}/estimate`,
      { estimated_hours: estimatedHours, apply_to_open: applyToOpen }
    )
  ).data;
