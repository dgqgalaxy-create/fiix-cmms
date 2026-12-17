import api from './axios';

export type ReportShift = 'DIA' | 'NOCHE';

export interface DailyReportOrder {
  id: string;
  folio: number;
  title: string;
  status: string;
  priority: string;
  maintenance_type: string;
  machine_stopped: boolean;
  production_group: string | null;
  hold_reason: string | null;
  resolution_notes: string | null;
  requester_name: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  asset: { id: string; name: string; code: string } | null;
  zone: string | null;
  problem: string | null;
  cause: string | null;
  remedy: string | null;
  technicians: string[];
  created_by: string | null;
  created_shift: ReportShift | null;
  completed_shift: ReportShift | null;
  response_min: number | null;
  work_min: number;
  open_days: number | null;
  worked_in_window: boolean;
}

export interface DailyReportDowntime {
  id: string;
  reason: string | null;
  started_at: string;
  ended_at: string | null;
  still_down: boolean;
  asset: { id: string; name: string; code: string } | null;
  zone: string | null;
  work_order: { id: string; folio: number } | null;
  minutes_in_period: number;
  total_minutes: number;
  started_shift: ReportShift | null;
}

export interface DailyReportPart {
  id: string;
  code: string;
  name: string;
  uom: string;
  quantity: number;
  cost: number;
  work_orders: number[];
}

export interface DailyReportNote {
  notes: string;
  updated_by_name: string | null;
  updated_at: string;
}

export interface DailyReport {
  date: string;
  latest_date: string;
  cutoff_hour: number;
  in_progress: boolean;
  window: { start: string; mid: string; end: string };
  shifts: Record<ReportShift, string>;
  generated_at: string;
  inventory_enabled: boolean;
  summary: {
    failures: number;
    failures_by_shift: Record<ReportShift, number>;
    failures_machine_stopped: number;
    failures_still_open: number;
    completed: number;
    completed_by_shift: Record<ReportShift, number>;
    completed_by_type: Record<'CORRECTIVO' | 'PREVENTIVO' | 'SERVICIO', number>;
    downtime_events: number;
    downtime_minutes: number;
    still_down: number;
    pending: number;
    parts_cost: number;
    parts_lines: number;
  };
  failures: DailyReportOrder[];
  completed: DailyReportOrder[];
  pending: DailyReportOrder[];
  downtimes: DailyReportDowntime[];
  parts: DailyReportPart[] | null;
  note: DailyReportNote | null;
}

export const getDailyReport = async (date?: string, signal?: AbortSignal): Promise<DailyReport> => {
  const { data } = await api.get<DailyReport>('/reports/daily', { params: date ? { date } : {}, signal });
  return data;
};

export const saveDailyReportNotes = async (date: string, notes: string): Promise<DailyReportNote | null> => {
  const { data } = await api.put<{ note: DailyReportNote | null }>('/reports/daily/notes', { date, notes });
  return data.note;
};

export const saveDailyReportCutoff = async (cutoffHour: number): Promise<number> => {
  const { data } = await api.put<{ cutoff_hour: number }>('/reports/daily/settings', { cutoff_hour: cutoffHour });
  return data.cutoff_hour;
};
