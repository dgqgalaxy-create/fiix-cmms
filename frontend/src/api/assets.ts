import api from './axios';
import type { WorkOrder } from './workOrders';

export interface AssetPart {
  id: string;
  quantity: number;
  item?: {
    id: string;
    name: string;
    internal_code: string;
    stock: number;
    purchase_cost?: number | null;
    uom: string;
  } | null;
}

export interface DepreciationInfo {
  configured: boolean;
  cost: number | null;
  residual: number;
  useful_life_years: number | null;
  acquisition_date: string | null;
  monthly: number;
  accumulated: number;
  book_value: number | null;
  elapsed_months: number;
  total_months: number | null;
  percent_depreciated: number;
  fully_depreciated: boolean;
}

export interface Asset {
  /** Datos de depreciación en línea recta. */
  acquisition_date?: string | null;
  useful_life_years?: number | null;
  residual_value?: number | null;
  /** Garantía: último día cubierto (AAAA-MM-DD) y condiciones. */
  warranty_until?: string | null;
  warranty_notes?: string | null;
  /** Posición en el plano de su zona (porcentaje 0-100). */
  plan_x?: number | null;
  plan_y?: number | null;
  depreciation?: DepreciationInfo;
  id: string;
  internal_code: string;
  name: string;
  brand: string;
  model: string;
  serial_number?: string;
  description?: string;
  status: 'OPERATIVO' | 'EN_MANTENIMIENTO' | 'FUERA_DE_SERVICIO';
  /** Letra A–E sincronizada desde la sección (MTTO); null → X. */
  section?: 'A' | 'B' | 'C' | 'D' | 'E' | null;
  /** Sección/subzona de la zona. */
  zone_section_id?: string | null;
  zone_section?: {
    id: string;
    name: string;
    zone_id: string;
  } | null;
  /** Activo fijo (F) o controlable (C). */
  asset_kind: 'FIJO' | 'CONTROLABLE';
  category_id?: string | null;
  category?: { id: string; name: string } | null;
  /** Equipo crítico (prioridad alta para mantenimiento). */
  is_critical: boolean;
  /** Equipo obsoleto (oculto de los listados por defecto). */
  is_obsolete: boolean;
  zone_id: string;
  image_url?: string;
  document_url?: string;
  zone?: {
    id: string;
    name: string;
    has_sections?: boolean;
    sections?: { id: string; name: string }[];
  };
  vendor_id?: string;
  price?: number;
  vendor?: {
    id: string;
    name: string;
  };
  /** Refacciones que usa este activo (con su cantidad). */
  parts?: AssetPart[];
  created_at?: string;
  /** Jerarquía: equipo al que pertenece (null = equipo principal). */
  parent_id?: string | null;
  parent?: { id: string; name: string; internal_code: string } | null;
  _count?: { children?: number };
  /** Estadísticas agregadas para columnas opcionales de la tabla. */
  stats?: {
    totalWos: number;
    openWos: number;
    stoppages: number;
    lastWoAt?: string | null;
    activePms: number;
    nextPmDue?: string | null;
  } | null;
}

export type AssetListParams = {
  page?: number;
  limit?: number;
  q?: string;
  zoneId?: string;
  zoneSectionId?: string;
  status?: string;
  critical?: string;
  categoryId?: string;
  includeObsolete?: string;
  parentId?: string;
  rootOnly?: string;
  /** Campo personalizado (clave) y valor a filtrar (M-8). */
  cf?: string;
  cfv?: string;
};

export type PaginatedAssets = {
  data: Asset[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
};

export const getAssets = async (params?: AssetListParams): Promise<Asset[]> => {
  const response = await api.get('/assets', { params });
  if (response.data?.data && Array.isArray(response.data.data)) return response.data.data;
  return response.data;
};

export const getAssetsPage = async (
  params: AssetListParams = {},
  signal?: AbortSignal
): Promise<PaginatedAssets> => {
  const response = await api.get('/assets', {
    params: {
      page: params.page ?? 1,
      limit: params.limit ?? 20,
      ...params,
    },
    signal,
  });
  if (response.data?.data && Array.isArray(response.data.data)) return response.data;
  const data = response.data as Asset[];
  return {
    data,
    total: data.length,
    page: 1,
    limit: data.length || 20,
    totalPages: 1,
  };
};

export const getAssetById = async (id: string): Promise<Asset> => {
  const response = await api.get(`/assets/${id}`);
  return response.data;
};

/** Datos de un activo nuevo o editado: objeto JSON o FormData (con foto o ficha técnica). */
export type AssetPayload = FormData | Record<string, unknown>;

/** Indicadores del activo (pestañas «De un vistazo» y «Métricas»). */
export type AssetMetrics = {
  mtbf_hours: number;
  mttr_hours: number;
  monthly_stats: Array<{ label: string; failures: number; downtime: number }>;
  history: WorkOrder[];
  overview?: {
    parts_cost_total?: number;
    total_cost?: number;
    asset_price?: number | null;
    recent_orders?: Array<Pick<WorkOrder, 'id' | 'folio' | 'title' | 'status' | 'maintenance_type' | 'created_at'>>;
    top_failures?: Array<{ problem: string; cause?: string | null; count: number }>;
    upcoming_pms?: Array<{ id: string; title: string; next_due_date: string }>;
    critical_stock?: Array<{ id: string; name: string; internal_code?: string | null; stock: number; minimum_inventory: number; uom?: string | null }>;
  };
};

export const createAsset = async (data: AssetPayload) => {
  const response = await api.post('/assets', data);
  return response.data;
};

export const updateAsset = async (id: string, data: AssetPayload) => {
  const response = await api.patch(`/assets/${id}`, data);
  return response.data;
};

export const deleteAsset = async (id: string) => {
  const response = await api.delete(`/assets/${id}`);
  return response.data;
};

export const getAssetMetrics = async (id: string): Promise<AssetMetrics> => {
  const response = await api.get(`/assets/${id}/metrics`);
  return response.data;
};

// ===== Jerarquía de equipos =====

export interface HierarchyStats {
  total_wos: number;
  open_wos: number;
  corrective_wos: number;
  stoppages: number;
  parts_cost: number;
  external_cost: number;
  total_cost: number;
  downtime_hours: number;
  labor_hours: number;
}

export interface HierarchyNode {
  id: string;
  name: string;
  internal_code: string;
  status: Asset['status'];
  is_critical: boolean;
  is_obsolete: boolean;
  own: HierarchyStats;
  rollup: HierarchyStats;
  children: HierarchyNode[];
}

export type HierarchyPeriod = '90' | '365' | 'all';

export interface AssetHierarchy {
  asset: { id: string; name: string; internal_code: string };
  zone: { id: string; name: string } | null;
  zone_section: { id: string; name: string } | null;
  path: Array<{ id: string; name: string; internal_code: string }>;
  period: HierarchyPeriod;
  since: string | null;
  tree: HierarchyNode;
  components: number;
  totals: { own: HierarchyStats; family: HierarchyStats; family_mtbf_hours: number | null };
  recent_orders: Array<{
    id: string;
    folio: number;
    title: string;
    status: string;
    maintenance_type: string;
    machine_stopped: boolean;
    created_at: string;
    completed_at: string | null;
    asset_id: string;
    asset_name: string;
    is_component: boolean;
  }>;
  moves: Array<{
    id: string;
    from_parent_id: string | null;
    from_parent_name: string | null;
    to_parent_id: string | null;
    to_parent_name: string | null;
    note: string | null;
    moved_at: string;
    moved_by: { id: string; name: string } | null;
  }>;
  can_manage: boolean;
}

export const getAssetHierarchy = async (id: string, period: HierarchyPeriod = '365') =>
  (await api.get<AssetHierarchy>(`/assets/${id}/hierarchy`, { params: { period } })).data;

/** Cambia el equipo padre (null = equipo principal) y deja constancia en el historial. */
export const moveAsset = async (id: string, parentId: string | null, note?: string) =>
  (await api.patch<{ id: string; parent_id: string | null; changed: boolean }>(`/assets/${id}/parent`, { parent_id: parentId, note: note ?? '' })).data;

// ===== Explorador de Líneas y Costos =====

export interface LineCostAsset {
  id: string;
  internal_code: string;
  name: string;
  brand: string;
  model: string;
  serial_number?: string | null;
  status: Asset['status'];
  section?: string | null;
  asset_kind: 'FIJO' | 'CONTROLABLE';
  is_obsolete: boolean;
  is_critical: boolean;
  zone_id: string;
  zone_section_id?: string | null;
  price?: number | null;
  image_url?: string | null;
  vendor?: { name: string } | null;
  /** Refacciones que usa este activo (con su cantidad). */
  parts: AssetPart[];
  /** Gasto del periodo (repuestos consumidos en OTs). */
  cost: number;
  /** Valor del activo (precio de compra). */
  assetValue: number;
  /** Órdenes de trabajo con consumo en el periodo. */
  woCount: number;
}

export interface LineCostSection {
  id: string;
  name: string;
  cost: number;
  assetValue: number;
  woCount: number;
  assetCount: number;
  assets: LineCostAsset[];
}

export interface LineCostZone {
  id: string;
  name: string;
  has_sections: boolean;
  cost: number;
  assetValue: number;
  woCount: number;
  assetCount: number;
  sections: LineCostSection[];
}

export interface LineCostsResponse {
  startDate: string;
  endDate: string;
  /** Configuración global de líneas visibles (null = todas). */
  visibleZoneIds: string[] | null;
  zones: LineCostZone[];
}

export const getLineCosts = async (params?: {
  startDate?: string;
  endDate?: string;
  includeObsolete?: string;
}): Promise<LineCostsResponse> => {
  const response = await api.get('/assets/line-costs', { params });
  return response.data;
};

/** Guarda la configuración global de líneas visibles (solo Admin). */
export const updateLineCostsVisibleZones = async (zoneIds: string[]) => {
  const response = await api.put('/assets/line-costs/visible-zones', { zoneIds });
  return response.data;
};
