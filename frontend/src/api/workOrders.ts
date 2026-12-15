import api, { BACKEND_URL } from './axios';
import { addOfflineRequest } from '../utils/offlineQueue';
import {
  putOfflinePhotoBlob,
  type OfflineMultipartBody,
} from '../utils/offlinePhotoQueue';

/** Cambios de una orden (formulario de la ficha, calendario, etc.). Las fotos van como archivo. */
export type WorkOrderUpdatePayload = {
  status?: string;
  hold_reason?: string;
  resolution_notes?: string;
  signature_clean_area?: string;
  signature_delivery?: string;
  before_image?: File | Blob | null;
  after_image?: File | Blob | null;
  used_items?: unknown[];
  failure_problem_id?: string;
  failure_cause_id?: string;
  failure_remedy_id?: string;
  assigned_technicians_ids?: string[];
  [key: string]: unknown;
};

/** Datos de una orden nueva: objeto JSON o FormData (con foto de la falla). */
export type WorkOrderCreatePayload = FormData | Record<string, unknown>;

export interface WorkOrder {
  /** Análisis de causa raíz (RCA) al cerrar una correctiva. */
  failure_problem_id?: string | null;
  failure_cause_id?: string | null;
  failure_remedy_id?: string | null;
  failure_problem?: { id: string; name: string } | null;
  /** Aprobación previa (NONE si no la requiere). */
  approval_status?: string | null;
  contractor?: { id: string; name?: string } | null;
  crew?: { id: string; name?: string } | null;
  /** true si la orden tuvo actividad después de la última visita del usuario. */
  has_updates?: boolean;
  last_activity_at?: string;
  id: string;
  folio: number;
  title: string;
  /** Fila del checklist diario de donde salió la orden (hallazgo «No OK»). */
  checklist_row?: { id: string; activity_name: string; checklist: { id: string; date: string } } | null;
  asset_id?: string;
  description?: string;
  status: 'PENDIENTE' | 'EN_PROCESO' | 'EN_ESPERA' | 'FINALIZADO' | 'ANULADO';
  hold_reason?: string;
  asset: {
    id: string;
    name: string;
    internal_code?: string;
    /** Equipo al que pertenece (jerarquía), solo en el detalle. */
    parent?: { id: string; name: string; internal_code: string } | null;
    is_critical?: boolean;
    /** Garantía (solo en el detalle). */
    warranty_until?: string | null;
    warranty_notes?: string | null;
  };
  zone_id?: string;
  zone?: {
    id: string;
    name: string;
  };
  priority: 'URGENTE' | 'NORMAL' | 'BAJO';
  maintenance_type: 'SERVICIO' | 'PREVENTIVO' | 'CORRECTIVO';
  category_id?: string | null;
  category?: { id: string; name: string } | null;
  machine_stopped: boolean;
  requester_name?: string;
  production_group: 'A' | 'B' | 'C' | 'D' | 'NA';
  created_by: {
    id: string;
    name: string;
  };
  assigned_technicians?: {
    id: string;
    name: string;
  }[];
  created_at: string;
  updated_at: string;
  started_at?: string;
  paused_at?: string;
  last_resumed_at?: string;
  accumulated_time_ms?: number;
  /** Horas de trabajo estimadas (reloj de la OT). */
  estimated_hours?: number | null;
  /** Veces que se reabrió tras finalizarse, y el último motivo. */
  reopen_count?: number;
  reopened_at?: string | null;
  reopen_reason?: string | null;
  completed_at?: string;
  scheduled_date?: string;
  due_date?: string;
  request_image_url?: string;
  before_image_url?: string;
  after_image_url?: string;
  signature_clean_area?: string;
  signature_delivery?: string;
  resolution_notes?: string;
  maintenance_plan_id?: string;
  sla?: {
    overall: 'OK' | 'RISK' | 'BREACHED' | 'N/A';
    response: 'OK' | 'RISK' | 'BREACHED' | 'N/A';
    hold: 'OK' | 'RISK' | 'BREACHED' | 'N/A';
    resolution: 'OK' | 'RISK' | 'BREACHED' | 'N/A';
    elapsed?: {
      response_h: number | null;
      hold_h: number | null;
      resolution_h: number | null;
    };
  };
  inventory_transactions?: Array<{
    id: string;
    amount: number;
    unit_cost?: number | null;
    reason: string;
    item: {
      id: string;
      name: string;
      internal_code: string;
      uom: string;
      purchase_cost?: number | null;
    };
  }>;
  parts_cost_total?: number;
  comments_count?: number;
  latest_comment?: {
    id: string;
    body: string;
    created_at: string;
    has_attachment?: boolean;
    author?: { id: string; name: string };
  } | null;
}

export type WorkOrderListParams = {
  zoneIds?: string;
  page?: number;
  limit?: number;
  tab?: 'active' | 'mine' | 'history';
  status?: string;
  priority?: string;
  categoryId?: string;
  maintenanceType?: 'PREVENTIVO' | 'CORRECTIVO' | 'SERVICIO';
  unassigned?: boolean;
  approvalPending?: boolean;
  q?: string;
  requester?: string;
  startDate?: string;
  endDate?: string;
  scheduledFrom?: string;
  scheduledTo?: string;
  completedFrom?: string;
  completedTo?: string;
  assignedTo?: string;
  openOnly?: boolean;
  excludeCancelled?: boolean;
  includeUnscheduled?: boolean;
  overdue?: boolean;
  sort?: 'newest' | 'oldest' | 'priority';
  /** Campo personalizado (clave) y valor a filtrar (M-8). */
  cf?: string;
  cfv?: string;
};

export type Paginated<T> = {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
};

function isPaginatedWorkOrders(data: unknown): data is Paginated<WorkOrder> {
  return (
    !!data &&
    typeof data === 'object' &&
    Array.isArray((data as Paginated<WorkOrder>).data) &&
    typeof (data as Paginated<WorkOrder>).total === 'number'
  );
}

export const getWorkOrders = async (
  params?: WorkOrderListParams,
  signal?: AbortSignal
): Promise<WorkOrder[]> => {
  const response = await api.get('/work-orders', {
    params: params
      ? {
          ...params,
          unassigned: params.unassigned ? '1' : undefined,
          approvalPending: params.approvalPending ? '1' : undefined,
          openOnly: params.openOnly ? '1' : undefined,
          includeUnscheduled: params.includeUnscheduled ? '1' : undefined,
          overdue: params.overdue ? '1' : undefined,
        }
      : undefined,
    signal,
  });
  if (isPaginatedWorkOrders(response.data)) return response.data.data;
  return response.data;
};

export const getWorkOrdersPage = async (
  params: WorkOrderListParams,
  signal?: AbortSignal
): Promise<Paginated<WorkOrder>> => {
  const response = await api.get('/work-orders', {
    params: {
      page: params.page ?? 1,
      limit: params.limit ?? 20,
      ...params,
      unassigned: params.unassigned ? '1' : undefined,
      approvalPending: params.approvalPending ? '1' : undefined,
      openOnly: params.openOnly ? '1' : undefined,
      includeUnscheduled: params.includeUnscheduled ? '1' : undefined,
      overdue: params.overdue ? '1' : undefined,
    },
    signal,
  });
  if (isPaginatedWorkOrders(response.data)) return response.data;
  const data = response.data as WorkOrder[];
  return {
    data,
    total: data.length,
    page: 1,
    limit: data.length || 20,
    totalPages: 1,
  };
};

export const getMineOpenCount = async (): Promise<number> => {
  const response = await api.get('/work-orders/mine-open-count');
  return Number(response.data?.count || 0);
};

export const getWorkOrderById = async (id: string): Promise<WorkOrder> => {
  const response = await api.get(`/work-orders/${id}`);
  return response.data;
};

export const getWorkOrdersSummary = async (
  startDate?: string,
  endDate?: string,
  signal?: AbortSignal
): Promise<Record<string, number>> => {
  const response = await api.get('/work-orders/summary', { params: { startDate, endDate }, signal });
  return response.data;
};

export type ProductionLine = 'L1' | 'L2' | 'L3' | 'L4' | 'L5';

export interface LineStoppageWorkOrder {
  id: string;
  folio: number;
  title: string;
  assetName: string;
  status: string;
  created_at: string;
}

export interface LineStoppageStatus {
  lines: ProductionLine[];
  stoppedLines: Array<{
    line: ProductionLine;
    workOrders: LineStoppageWorkOrder[];
  }>;
  /** Calendar days since last corrective L1–L5 stoppage; 0 if any line is currently stopped; null if never. */
  daysWithoutStoppage: number | null;
  /** All-time best streak: max calendar-day gap between consecutive stoppage events, including current. */
  bestStreakDays: number | null;
  lastStoppageAt: string | null;
  lastStoppage: {
    id: string;
    folio: number;
    title: string;
    line: string;
    assetName: string;
    created_at: string;
  } | null;
}

export const getLineStoppageStatus = async (signal?: AbortSignal): Promise<LineStoppageStatus> => {
  const response = await api.get('/work-orders/line-stoppage', { signal });
  return response.data;
};

export const getUniqueRequesters = async (): Promise<string[]> => {
  const response = await api.get('/work-orders/requesters');
  return response.data;
};

export const createWorkOrder = async (data: WorkOrderCreatePayload) => {
  const response = await api.post('/work-orders', data);
  return response.data;
};

/** Encola PATCH multipart con fotos en IndexedDB (blobs + metadatos). */
async function queueOfflineWorkOrderWithPhotos(id: string, data: WorkOrderUpdatePayload) {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const files: OfflineMultipartBody['files'] = [];
  const fields: Record<string, string> = {};

  if (data.status) fields.status = String(data.status);
  if (data.hold_reason) fields.hold_reason = String(data.hold_reason);
  if (data.resolution_notes) fields.resolution_notes = String(data.resolution_notes);
  if (data.signature_clean_area) fields.signature_clean_area = String(data.signature_clean_area);
  if (data.signature_delivery) fields.signature_delivery = String(data.signature_delivery);
  if (data.used_items) fields.used_items = JSON.stringify(data.used_items);
  if (data.failure_problem_id) fields.failure_problem_id = String(data.failure_problem_id);
  if (data.failure_cause_id) fields.failure_cause_id = String(data.failure_cause_id);
  if (data.failure_remedy_id) fields.failure_remedy_id = String(data.failure_remedy_id);
  if (data.assigned_technicians_ids !== undefined) {
    fields.assigned_technicians_ids = JSON.stringify(data.assigned_technicians_ids);
  }

  if (data.before_image instanceof Blob) {
    const key = `wo-${id}-before-${stamp}`;
    const name = (data.before_image as File).name || 'before.jpg';
    const type = data.before_image.type || 'image/jpeg';
    await putOfflinePhotoBlob(key, data.before_image, name, type);
    files.push({ field: 'before_image', blobKey: key, name, type });
  }
  if (data.after_image instanceof Blob) {
    const key = `wo-${id}-after-${stamp}`;
    const name = (data.after_image as File).name || 'after.jpg';
    const type = data.after_image.type || 'image/jpeg';
    await putOfflinePhotoBlob(key, data.after_image, name, type);
    files.push({ field: 'after_image', blobKey: key, name, type });
  }

  const body: OfflineMultipartBody = {
    __offlineMultipart: true,
    fields,
    files,
  };

  const headers: Record<string, string> = {};

  await addOfflineRequest(`${BACKEND_URL}/api/work-orders/${id}`, 'PATCH', headers, body);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('manvik-offline-sync-done'));
  }
}

export const updateWorkOrder = async (id: string, data: WorkOrderUpdatePayload) => {
  const hasImages = !!(data.before_image || data.after_image);

  // Sin conexión: guarda estado + fotos en IndexedDB y sincroniza al volver la señal.
  if (hasImages && !navigator.onLine) {
    await queueOfflineWorkOrderWithPhotos(id, data);
    return { success: true, offline: true, offline_images_queued: true };
  }

  if (hasImages) {
    const formData = new FormData();
    if (data.status) formData.append('status', data.status);
    if (data.hold_reason) formData.append('hold_reason', data.hold_reason);
    if (data.resolution_notes) formData.append('resolution_notes', data.resolution_notes);
    if (data.signature_clean_area) formData.append('signature_clean_area', data.signature_clean_area);
    if (data.signature_delivery) formData.append('signature_delivery', data.signature_delivery);
    if (data.before_image) formData.append('before_image', data.before_image);
    if (data.after_image) formData.append('after_image', data.after_image);
    if (data.used_items) formData.append('used_items', JSON.stringify(data.used_items));
    if (data.failure_problem_id) formData.append('failure_problem_id', data.failure_problem_id);
    if (data.failure_cause_id) formData.append('failure_cause_id', data.failure_cause_id);
    if (data.failure_remedy_id) formData.append('failure_remedy_id', data.failure_remedy_id);
    if (data.assigned_technicians_ids !== undefined) {
      formData.append('assigned_technicians_ids', JSON.stringify(data.assigned_technicians_ids));
    }

    const response = await api.patch(`/work-orders/${id}`, formData);
    return response.data;
  } else {
    const response = await api.patch(`/work-orders/${id}`, data);
    return response.data;
  }
};

/**
 * Elimina una OT (solo con permiso DELETE_WORK_ORDERS + contraseña maestra).
 * El backend revierte inventario, borra archivos y deja rastro en auditoría.
 */
export const deleteWorkOrder = async (id: string, devPassword: string) => {
  const response = await api.delete(`/work-orders/${id}`, {
    headers: { 'x-dev-password': devPassword },
    timeout: 30_000,
  });
  return response.data;
};

export const joinWorkOrder = async (id: string) => {
  const response = await api.post(`/work-orders/${id}/join`);
  return response.data;
};

/** Marca la orden como revisada por el usuario actual (apaga el aviso). */
export const markWorkOrderSeen = async (id: string): Promise<void> => {
  await api.post(`/work-orders/${id}/seen`);
};
/** Guarda las horas estimadas de una OT (Administrador / Gestionador). null = sin estimación. */
export const updateWorkOrderEstimate = async (id: string, estimatedHours: number | null) =>
  (await api.patch<{ id: string; estimated_hours: number | null }>(`/work-orders/${id}/estimate`, { estimated_hours: estimatedHours })).data;

/** Reabre una orden finalizada con motivo (permiso «Reabrir órdenes»). */
export const reopenWorkOrder = async (id: string, reason: string): Promise<void> => {
  await api.post(`/work-orders/${id}/reopen`, { reason });
};
