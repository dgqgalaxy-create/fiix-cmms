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
  /** Pasos que se copian a cada OT generada para palomearlos. */
  tasks?: string[];
  /** Responsables que se asignan solos a cada OT generada. */
  assigned_user_ids?: string[];
  crew_id?: string | null;
  crew?: { id: string; name: string } | null;
  /** Solo lectura (GET): nombres de los responsables. */
  assignees?: { id: string; name: string; is_active: boolean }[];
  /** Solo lectura: OT abierta más reciente del plan. */
  open_order?: { id: string; folio: number; due_date: string | null } | null;
  /** Solo lectura: OT cerradas a tiempo / tarde (con fecha límite). */
  compliance?: { on_time: number; late: number; pct: number | null };
}

export type PlanOrderTiming = 'A_TIEMPO' | 'TARDE' | 'VENCIDA' | 'EN_PLAZO' | 'SIN_FECHA' | 'ANULADA';

export interface PlanHistory {
  plan: { id: string; title: string };
  orders: {
    id: string;
    folio: number;
    status: string;
    created_at: string;
    scheduled_date: string | null;
    due_date: string | null;
    completed_at: string | null;
    hours: number;
    technicians: { id: string; name: string }[];
    tasks_total: number;
    tasks_done: number;
    timing: PlanOrderTiming;
  }[];
  summary: { generated: number; closed: number; on_time: number; late: number; overdue_open: number; pct: number | null };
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

/** Crea ya la OT del plan. Sin `force`, responde 409 si el plan tiene una OT abierta. */
export const generatePlanNow = async (id: string, force = false) =>
  (await axiosInstance.post<{ id: string; folio: number; next_due_date: string }>(`/maintenance/plans/${id}/generate`, { force })).data;

export const getPlanHistory = async (id: string) =>
  (await axiosInstance.get<PlanHistory>(`/maintenance/plans/${id}/history`)).data;
