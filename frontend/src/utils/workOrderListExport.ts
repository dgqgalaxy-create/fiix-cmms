/**
 * Lógica pura del listado de órdenes (Dashboard): rango de fechas del filtro y filas para CSV y
 * Excel. Sin imports para poder probarla en Node; los formateadores los pasa quien llama.
 */

export type DateFilter = 'ALL' | 'CUSTOM' | 'TODAY' | 'THIS_WEEK' | 'LAST_WEEK' | 'THIS_MONTH' | 'LAST_MONTH' | string;

/** Fecha local en YYYY-MM-DD. */
export const ymd = (d: Date) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

/** Rango (inclusive) que corresponde al filtro de fecha. Semana de domingo a sábado. */
export function dateFilterRange(
  filter: DateFilter,
  custom: { start?: string; end?: string },
  now: Date,
): { startDate?: string; endDate?: string } {
  if (filter === 'ALL') return {};
  if (filter === 'CUSTOM') return { startDate: custom.start || undefined, endDate: custom.end || undefined };
  if (filter === 'TODAY') {
    const t = ymd(now);
    return { startDate: t, endDate: t };
  }
  if (filter === 'THIS_WEEK') {
    const start = new Date(now);
    start.setDate(now.getDate() - now.getDay());
    return { startDate: ymd(start), endDate: ymd(now) };
  }
  if (filter === 'LAST_WEEK') {
    const start = new Date(now);
    start.setDate(now.getDate() - now.getDay() - 7);
    const end = new Date(now);
    end.setDate(now.getDate() - now.getDay() - 1);
    return { startDate: ymd(start), endDate: ymd(end) };
  }
  if (filter === 'THIS_MONTH') {
    return { startDate: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), endDate: ymd(now) };
  }
  if (filter === 'LAST_MONTH') {
    return {
      startDate: ymd(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
      endDate: ymd(new Date(now.getFullYear(), now.getMonth(), 0)),
    };
  }
  return {};
}

/** Datos mínimos de una orden para exportar. */
export type ExportableOrder = {
  folio?: number | null;
  title?: string | null;
  description?: string | null;
  asset?: { name?: string | null } | null;
  zone?: { name?: string | null } | null;
  requester_name?: string | null;
  maintenance_type?: string | null;
  machine_stopped?: boolean | null;
  priority?: string | null;
  status?: string | null;
  created_at: string;
  assigned_technicians?: Array<{ name: string }> | null;
};

export type ExportFormatters = {
  folio: (folio: number | null | undefined) => string;
  date: (iso: string) => string;
  dateTime: (iso: string) => string;
};

/** Falla reportada: descripción completa; si falta, el título. */
export const failureText = (wo: Pick<ExportableOrder, 'description' | 'title'>) =>
  (wo.description?.trim() || wo.title || '').trim();

const csvCell = (v: string) => `"${v.replace(/"/g, '""')}"`;

export const CSV_HEADERS = ['Folio', 'Falla', 'Equipo', 'Zona', 'Solicitante', 'Tipo', 'Paro maquina', 'Prioridad', 'Estado', 'Fecha Creacion'];

/** CSV (sin BOM) del listado. Los textos libres van entre comillas con comillas duplicadas. */
export function workOrdersCsv(list: ExportableOrder[], fmt: ExportFormatters): string {
  const rows = list.map((wo) =>
    [
      fmt.folio(wo.folio),
      csvCell(failureText(wo)),
      csvCell(wo.asset?.name || ''),
      csvCell(wo.zone?.name || ''),
      csvCell(wo.requester_name || ''),
      wo.maintenance_type || '',
      wo.machine_stopped ? 'Si' : 'No',
      wo.priority || '',
      wo.status || '',
      fmt.date(wo.created_at),
    ].join(','),
  );
  return [CSV_HEADERS.join(','), ...rows].join('\n');
}

/** Filas para la hoja de Excel del listado. */
export function workOrdersExcelRows(list: ExportableOrder[], fmt: ExportFormatters) {
  return list.map((wo) => ({
    Folio: fmt.folio(wo.folio),
    Falla: failureText(wo),
    Equipo: wo.asset?.name || '',
    Zona: wo.zone?.name || '',
    Solicitante: wo.requester_name || '',
    Tipo: wo.maintenance_type || '',
    'Paro máquina': wo.machine_stopped ? 'Sí' : 'No',
    Prioridad: wo.priority || '',
    Estado: wo.status || '',
    Técnicos: wo.assigned_technicians?.map((t) => t.name).join(', ') || '',
    'Fecha creación': fmt.dateTime(wo.created_at),
  }));
}
