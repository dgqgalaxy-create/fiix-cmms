import api from './axios';

export interface AgingBucket {
  key: string;
  label: string;
  count: number;
}

export interface AgingOrder {
  id: string;
  folio: number;
  title: string;
  status: string;
  priority: string;
  days: number;
  created_at: string;
  scheduled_date?: string | null;
  asset?: { id: string; name: string; internal_code: string } | null;
  technicians?: { id: string; name: string }[];
}

export interface AgingResponse {
  total: number;
  buckets: AgingBucket[];
  oldest: AgingOrder[];
  orders: AgingOrder[];
}

export interface ConsumptionItem {
  id: string;
  name: string;
  internal_code: string;
  uom: string;
  category: string | null;
  quantity: number;
  cost: number;
  movements: number;
}

export interface ConsumptionResponse {
  from: string;
  to: string;
  total_cost: number;
  total_quantity: number;
  /** Salidas cargadas a una OT / sin OT (suman total_cost). */
  with_order_cost?: number;
  without_order_cost?: number;
  items: ConsumptionItem[];
  categories: { category: string; quantity: number; cost: number }[];
}

export interface ReliabilityRow {
  asset: { id: string; name: string; internal_code: string; is_critical?: boolean };
  stops: number;
  /** OT correctivas levantadas en el periodo. */
  failures: number;
  /** OT correctivas finalizadas en el periodo (base del MTTR). */
  repaired: number;
  /** Tiempo de los paros capturados (no entra en la disponibilidad). */
  downtime_hours: number;
  mtbf_hours: number | null;
  mttr_hours: number | null;
  /** MTBF ÷ (MTBF + MTTR) × 100, igual que KPIs y metas. Sin fallas → null. */
  availability_pct: number | null;
}

export interface ReliabilityResponse {
  from: string;
  to: string;
  assets: ReliabilityRow[];
}

export interface CostOrder {
  id: string;
  folio: number;
  title: string;
  status: string;
  maintenance_type: string;
  asset?: { id: string; name: string; internal_code: string } | null;
  hours: number;
  average_rate: number;
  labor_cost: number;
  parts_cost: number;
  total_cost: number;
  technicians: string[];
  created_at: string;
  completed_at?: string | null;
}

export interface CostsResponse {
  from: string;
  to: string;
  totals: {
    labor: number;
    parts: number;
    extra: number;
    total: number;
    orders: number;
    hours: number;
    extras_by_category?: { name: string; amount: number }[];
  };
  orders: CostOrder[];
  assets: { asset: { id: string; name: string; internal_code: string }; labor: number; parts: number; extra: number; total: number; orders: number }[];
}

const rangeParams = (from?: string, to?: string) => ({
  ...(from ? { from } : {}),
  ...(to ? { to } : {}),
});

export const getStatsAging = async (): Promise<AgingResponse> =>
  (await api.get('/stats/aging')).data;

export const getStatsConsumption = async (from?: string, to?: string): Promise<ConsumptionResponse> =>
  (await api.get('/stats/consumption', { params: rangeParams(from, to) })).data;

export const getStatsReliability = async (from?: string, to?: string): Promise<ReliabilityResponse> =>
  (await api.get('/stats/reliability', { params: rangeParams(from, to) })).data;

export const getStatsCosts = async (from?: string, to?: string): Promise<CostsResponse> =>
  (await api.get('/stats/costs', { params: rangeParams(from, to) })).data;

export interface RequestsResponse {
  from: string;
  to: string;
  total: number;
  open: number;
  average_attention_hours: number | null;
  by_month: { month: string; count: number }[];
  by_status: { status: string; count: number }[];
  top_requesters: { name: string; count: number; open: number }[];
  orders: { id: string; folio: number; title: string; status: string; requester_name?: string | null; created_at: string }[];
}

export const getStatsRequests = async (from?: string, to?: string): Promise<RequestsResponse> =>
  (await api.get('/stats/requests', { params: rangeParams(from, to) })).data;
// ---------------------------------------------------------------------------
// Cumplimiento de salidas de inventario por persona (/stats/inventory-compliance)
// ---------------------------------------------------------------------------

export type ComplianceStatus = 'green' | 'amber' | 'red' | 'idle' | 'absent';

export interface ComplianceMissingOrder {
  id: string;
  folio: number;
  title: string;
  completed_at: string;
  maintenance_type: string;
  asset_name: string | null;
}

export interface ComplianceRecentOut {
  id: string;
  created_at: string;
  item_code: string | null;
  item_name: string | null;
  quantity: number;
  value: number;
  reason: string;
  work_order_id: string | null;
  work_order_folio: number | null;
  imported: boolean;
}

export interface ComplianceRow {
  user_id: string;
  name: string;
  role: string;
  status: ComplianceStatus;
  status_reason: string;
  small_sample: boolean;
  has_schedule: boolean;
  days_worked: number;
  days_absent: number;
  absences: Record<string, number>;
  orders_closed: number;
  orders_with_outs: number;
  orders_without_outs: number;
  orders_covered_by_others: number;
  coverage_pct: number | null;
  ratio_vs_team: number | null;
  outs: number;
  outs_value: number;
  outs_with_order: number;
  outs_without_order: number;
  outs_for_others: number;
  outs_imported: number;
  ins: number;
  days_with_outs: number;
  last_out_at: string | null;
  last_movement_at: string | null;
  days_since_last_out: number | null;
  missing_orders: ComplianceMissingOrder[];
  recent_outs: ComplianceRecentOut[];
}

export interface ComplianceOutsider {
  user_id: string;
  name: string;
  email: string;
  role: string;
  is_active: boolean;
  outs: number;
  ins: number;
  imported: number;
  likely_auto_created: boolean;
}

export interface ComplianceReport {
  from: string;
  to: string;
  rules: { min_orders: number; red_ratio: number; amber_ratio: number };
  summary: {
    people: number;
    green: number;
    amber: number;
    red: number;
    idle: number;
    absent: number;
    orders_closed: number;
    orders_with_outs: number;
    orders_without_outs: number;
    team_coverage_pct: number | null;
    outs: number;
    outs_value: number;
    outs_without_order: number;
    outs_imported: number;
  };
  rows: ComplianceRow[];
  data_quality: {
    outsiders: ComplianceOutsider[];
    outs_without_order_pct: number | null;
    imported_pct: number | null;
    people_without_schedule: number;
  };
  generated_at: string;
}

export const getInventoryCompliance = async (params: {
  period?: number;
  from?: string;
  to?: string;
}): Promise<ComplianceReport> =>
  (await api.get('/stats/inventory-compliance', { params })).data;

export interface OrdersOverviewOrder {
  id: string;
  folio: number;
  title: string;
  status: string;
  priority: string;
  maintenance_type: string;
  machine_stopped: boolean;
  asset: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface TimeStat {
  count: number;
  avg: number | null;
  median: number | null;
}

export interface TimeRow {
  count: number;
  response: TimeStat;
  repair: TimeStat;
  total: TimeStat;
}

export interface FailureGroup {
  rows: { id: string; name: string; count: number; order_ids: string[] }[];
  uncoded: { count: number; order_ids: string[] };
}

export interface OrdersOverviewResponse {
  from: string;
  to: string;
  days: number;
  granularity: 'day' | 'week' | 'month';
  totals: {
    created: number;
    completed: number;
    balance: number;
    open_now: number;
    created_still_open: number;
    failures: number;
    created_by_type: Record<'CORRECTIVO' | 'PREVENTIVO' | 'SERVICIO', number>;
    completed_by_type: Record<'CORRECTIVO' | 'PREVENTIVO' | 'SERVICIO', number>;
  };
  series: { key: string; created: number; completed: number; created_ids: string[]; completed_ids: string[] }[];
  top_assets: { id: string; name: string; code: string; failures: number; downtime_minutes: number; order_ids: string[] }[];
  problems: FailureGroup;
  causes: FailureGroup;
  times: {
    all: TimeRow;
    by_priority: (TimeRow & { key: string })[];
    by_type: (TimeRow & { key: string })[];
  };
  created_ids: string[];
  completed_ids: string[];
  created_open_ids: string[];
  orders: OrdersOverviewOrder[];
}

/** Estadística de órdenes del periodo (días de planta YYYY-MM-DD, ambos incluidos). */
export const getStatsOrdersOverview = async (from: string, to: string): Promise<OrdersOverviewResponse> =>
  (await api.get('/stats/orders-overview', { params: { from, to } })).data;
