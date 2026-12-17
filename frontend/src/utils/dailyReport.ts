import type { DailyReport, DailyReportOrder, ReportShift } from '../api/dailyReport';
import type { ExcelSheet } from './excelExport';
import { formatWorkOrderFolio } from './folio';
import { formatTime } from './dateUtils';
import { appLocale } from '../i18n/locale';
import { REPORT_TZ } from './weeklyReport';

export const STATUS_LABELS: Record<string, string> = {
  PENDIENTE: 'Pendiente',
  EN_PROCESO: 'En proceso',
  EN_ESPERA: 'En espera',
  FINALIZADO: 'Finalizado',
  ANULADO: 'Anulado',
};

export const TYPE_LABELS: Record<string, string> = {
  CORRECTIVO: 'Correctivo',
  PREVENTIVO: 'Preventivo',
  SERVICIO: 'Servicio',
};

export const PRIORITY_LABELS: Record<string, string> = {
  URGENTE: 'Urgente',
  NORMAL: 'Normal',
  BAJO: 'Baja',
};

export const SHIFT_NAMES: Record<ReportShift, string> = { DIA: 'Turno de día', NOCHE: 'Turno de noche' };

/** «2 h 10 min», «45 min», «1 d 3 h». */
export function formatMinutes(total: number | null | undefined): string {
  if (total === null || total === undefined || !Number.isFinite(total)) return '—';
  const min = Math.max(0, Math.round(total));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h < 24) return m ? `${h} h ${m} min` : `${h} h`;
  const d = Math.floor(h / 24);
  const hh = h % 24;
  return hh ? `${d} d ${hh} h` : `${d} d`;
}

/** «mar 16/12 7:00» en hora de planta. */
export function formatReportMoment(iso: string): string {
  const date = new Date(iso);
  const day = date.toLocaleDateString(appLocale(), { timeZone: REPORT_TZ, weekday: 'short', day: '2-digit', month: '2-digit' });
  return `${day} ${formatTime(date)}`;
}

/** Fecha larga del día del informe: «miércoles, 17 de diciembre de 2026». */
export function formatReportDay(date: string): string {
  const text = new Date(`${date}T12:00:00Z`).toLocaleDateString(appLocale(), { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const folio = (order: { folio: number }) => formatWorkOrderFolio(order.folio);

export const NO_ZONE_LABEL = 'Sin zona';

export interface ZoneGroup<T> {
  zone: string | null;
  label: string;
  rows: T[];
}

/** Agrupa por zona (orden alfabético, «Sin zona» al final) y respeta el orden original dentro de cada zona. */
export function groupByZone<T extends { zone: string | null }>(rows: T[]): ZoneGroup<T>[] {
  const groups = new Map<string, ZoneGroup<T>>();
  for (const row of rows) {
    const key = row.zone?.trim() || '';
    let group = groups.get(key);
    if (!group) {
      group = { zone: key || null, label: key || NO_ZONE_LABEL, rows: [] };
      groups.set(key, group);
    }
    group.rows.push(row);
  }
  return [...groups.values()].sort((a, b) => {
    if (!a.zone) return b.zone ? 1 : 0;
    if (!b.zone) return -1;
    return a.zone.localeCompare(b.zone, 'es', { numeric: true, sensitivity: 'base' });
  });
}

/** Las mismas filas, ordenadas por zona (para tablas del PDF y del Excel). */
export const sortByZone = <T extends { zone: string | null }>(rows: T[]): T[] => groupByZone(rows).flatMap((group) => group.rows);

/** Equipo sin la zona (cuando la zona ya va como encabezado o columna). */
export const assetName = (order: { asset: { name: string; code: string } | null }) => order.asset?.name ?? 'Sin equipo';

export function failureCode(order: DailyReportOrder): string {
  return [order.problem, order.cause].filter(Boolean).join(' → ');
}

export function attendedBy(order: DailyReportOrder): string {
  return order.technicians.length ? order.technicians.join(', ') : 'Sin asignar';
}

const LIST_LIMIT = 25;

function capped<T>(rows: T[], render: (row: T) => string): string[] {
  const lines = rows.slice(0, LIST_LIMIT).map(render);
  if (rows.length > LIST_LIMIT) lines.push(`… y ${rows.length - LIST_LIMIT} más (ver el informe completo en Manvik)`);
  return lines;
}

/** Lista agrupada por zona: «📍 Zona (n)» y debajo sus renglones. Sin zonas capturadas, lista simple. */
function cappedByZone<T extends { zone: string | null }>(rows: T[], render: (row: T) => string): string[] {
  const groups = groupByZone(rows);
  if (groups.length === 1 && !groups[0].zone) return capped(rows, render);
  const out: string[] = [];
  let shown = 0;
  for (const group of groups) {
    if (shown >= LIST_LIMIT) break;
    const take = group.rows.slice(0, LIST_LIMIT - shown);
    out.push(`📍 ${group.label} (${group.rows.length})`);
    out.push(...take.map(render));
    shown += take.length;
  }
  if (rows.length > shown) out.push(`… y ${rows.length - shown} más (ver el informe completo en Manvik)`);
  return out;
}

/** Resumen listo para pegar en WhatsApp (*negritas* y viñetas). */
export function buildWhatsappText(report: DailyReport): string {
  const s = report.summary;
  const out: string[] = [];
  out.push('*Informe diario de mantenimiento*');
  out.push(`Del ${formatReportMoment(report.window.start)} al ${formatReportMoment(report.window.end)}${report.in_progress ? ' (periodo en curso)' : ''}`);
  out.push('');
  out.push('*Resumen*');
  out.push(`• Fallas reportadas: ${s.failures} (día ${s.failures_by_shift.DIA} · noche ${s.failures_by_shift.NOCHE})${s.failures_machine_stopped ? ` — ${s.failures_machine_stopped} con máquina parada` : ''}`);
  out.push(`• OT finalizadas: ${s.completed} (${s.completed_by_type.CORRECTIVO} correctivas · ${s.completed_by_type.PREVENTIVO} preventivas · ${s.completed_by_type.SERVICIO} servicios)`);
  out.push(`• Paros: ${s.downtime_events}${s.downtime_events ? ` · ${formatMinutes(s.downtime_minutes)}` : ''}${s.still_down ? ` · ${s.still_down} sigue(n) parado(s)` : ''}`);
  out.push(`• Pendientes para el siguiente turno: ${s.pending}`);

  if (report.downtimes.length) {
    out.push('');
    out.push('*Paros de equipo*');
    out.push(...cappedByZone(report.downtimes, (d) => {
      const when = d.still_down
        ? `desde ${formatReportMoment(d.started_at)}, *SIGUE PARADO*`
        : `${formatReportMoment(d.started_at)} a ${formatTime(new Date(d.ended_at as string))} (${formatMinutes(d.total_minutes)})`;
      const wo = d.work_order ? ` · ${formatWorkOrderFolio(d.work_order.folio)}` : '';
      return `• ${d.asset?.name ?? 'Equipo'}: ${when}${wo}${d.reason ? ` · ${d.reason}` : ''}`;
    }));
  }

  out.push('');
  out.push('*Fallas del periodo*');
  if (!report.failures.length) out.push('• Sin fallas reportadas.');
  for (const shift of ['DIA', 'NOCHE'] as const) {
    const rows = report.failures.filter((o) => o.created_shift === shift);
    if (!rows.length) continue;
    out.push(`_${SHIFT_NAMES[shift]} (${report.shifts[shift]})_`);
    out.push(...cappedByZone(rows, (o) => {
      const parts = [
        `${formatTime(new Date(o.created_at))} ${folio(o)} · ${assetName(o)} — ${o.title}`,
        o.machine_stopped ? 'máquina parada' : '',
        failureCode(o) ? `Falla: ${failureCode(o)}` : '',
        `Atendió: ${attendedBy(o)}`,
        `Estado: ${STATUS_LABELS[o.status] ?? o.status}`,
        o.resolution_notes ? `Se hizo: ${o.resolution_notes.replace(/\s+/g, ' ').trim()}` : '',
      ].filter(Boolean);
      return `• ${parts.join('. ')}`;
    }));
  }

  out.push('');
  out.push('*Atendido (OT finalizadas)*');
  if (!report.completed.length) out.push('• Ninguna OT finalizada en el periodo.');
  out.push(...cappedByZone(report.completed, (o) => {
    const extra = [attendedBy(o), o.work_min ? formatMinutes(o.work_min) : ''].filter(Boolean).join(', ');
    return `• ${folio(o)} ${TYPE_LABELS[o.maintenance_type] ?? o.maintenance_type} · ${assetName(o)} — ${o.title} (${extra})`;
  }));

  out.push('');
  out.push('*Pendientes para el siguiente turno*');
  if (!report.pending.length) out.push('• Sin pendientes.');
  out.push(...cappedByZone(report.pending, (o) => {
    const state = o.status === 'EN_ESPERA' && o.hold_reason ? `En espera: ${o.hold_reason}` : STATUS_LABELS[o.status] ?? o.status;
    const flags = [o.machine_stopped ? 'máquina parada' : '', o.priority === 'URGENTE' ? 'urgente' : ''].filter(Boolean).join(', ');
    return `• ${folio(o)} · ${assetName(o)} — ${o.title} · ${state}${flags ? ` (${flags})` : ''}${o.open_days ? ` · ${o.open_days} d abierta` : ''}`;
  }));

  if (report.parts && report.parts.length) {
    out.push('');
    out.push('*Refacciones usadas*');
    out.push(...capped(report.parts, (p) => `• ${p.code} ${p.name}: ${p.quantity} ${p.uom}${p.work_orders.length ? ` (${p.work_orders.map((f) => formatWorkOrderFolio(f)).join(', ')})` : ''}`));
  }

  if (report.note?.notes) {
    out.push('');
    out.push('*Notas del supervisor*');
    out.push(report.note.notes.trim());
  }
  return out.join('\n');
}

/** Hojas del Excel del informe diario. */
export function buildDailyReportSheets(report: DailyReport): ExcelSheet[] {
  const s = report.summary;
  const orderRow = (o: DailyReportOrder) => ({
    Zona: o.zone ?? NO_ZONE_LABEL,
    Folio: folio(o),
    Levantada: formatReportMoment(o.created_at),
    Turno: o.created_shift ? SHIFT_NAMES[o.created_shift] : '',
    Tipo: TYPE_LABELS[o.maintenance_type] ?? o.maintenance_type,
    Prioridad: PRIORITY_LABELS[o.priority] ?? o.priority,
    'Máquina parada': o.machine_stopped ? 'Sí' : 'No',
    Equipo: o.asset?.name ?? '',
    Código: o.asset?.code ?? '',
    Título: o.title,
    Problema: o.problem ?? '',
    Causa: o.cause ?? '',
    Solución: o.remedy ?? '',
    Técnicos: o.technicians.join(', '),
    Estado: STATUS_LABELS[o.status] ?? o.status,
    'Motivo de espera': o.hold_reason ?? '',
    'Respuesta (min)': o.response_min ?? '',
    'Trabajo (min)': o.work_min || '',
    Finalizada: o.completed_at ? formatReportMoment(o.completed_at) : '',
    'Notas de cierre': o.resolution_notes ?? '',
  });
  const sheets: ExcelSheet[] = [
    {
      name: 'Resumen',
      rows: [
        { Indicador: 'Periodo', Valor: `${formatReportMoment(report.window.start)} a ${formatReportMoment(report.window.end)}` },
        { Indicador: 'Fallas reportadas', Valor: s.failures },
        { Indicador: `Fallas ${SHIFT_NAMES.DIA.toLowerCase()} (${report.shifts.DIA})`, Valor: s.failures_by_shift.DIA },
        { Indicador: `Fallas ${SHIFT_NAMES.NOCHE.toLowerCase()} (${report.shifts.NOCHE})`, Valor: s.failures_by_shift.NOCHE },
        { Indicador: 'Fallas con máquina parada', Valor: s.failures_machine_stopped },
        { Indicador: 'Fallas que siguen abiertas', Valor: s.failures_still_open },
        { Indicador: 'OT finalizadas', Valor: s.completed },
        { Indicador: 'Correctivas finalizadas', Valor: s.completed_by_type.CORRECTIVO },
        { Indicador: 'Preventivas finalizadas', Valor: s.completed_by_type.PREVENTIVO },
        { Indicador: 'Servicios finalizados', Valor: s.completed_by_type.SERVICIO },
        { Indicador: 'Paros', Valor: s.downtime_events },
        { Indicador: 'Tiempo de paro en el periodo (min)', Valor: s.downtime_minutes },
        { Indicador: 'Equipos que siguen parados', Valor: s.still_down },
        { Indicador: 'Pendientes para el siguiente turno', Valor: s.pending },
        { Indicador: 'Notas del supervisor', Valor: report.note?.notes ?? '' },
      ],
      columnWidths: [38, 80],
    },
    { name: 'Fallas', rows: sortByZone(report.failures).map(orderRow) },
    {
      name: 'Paros',
      rows: sortByZone(report.downtimes).map((d) => ({
        Zona: d.zone ?? NO_ZONE_LABEL,
        Equipo: d.asset?.name ?? '',
        Código: d.asset?.code ?? '',
        Inicio: formatReportMoment(d.started_at),
        Fin: d.ended_at ? formatReportMoment(d.ended_at) : 'Sigue parado',
        'Minutos en el periodo': d.minutes_in_period,
        'Duración total (min)': d.total_minutes,
        OT: d.work_order ? formatWorkOrderFolio(d.work_order.folio) : '',
        Motivo: d.reason ?? '',
      })),
    },
    { name: 'Atendido', rows: sortByZone(report.completed).map(orderRow) },
    { name: 'Pendientes', rows: sortByZone(report.pending).map(orderRow) },
  ];
  if (report.parts) {
    sheets.push({
      name: 'Refacciones',
      rows: report.parts.map((p) => ({
        Código: p.code,
        Repuesto: p.name,
        Cantidad: p.quantity,
        Unidad: p.uom,
        Costo: Math.round(p.cost * 100) / 100,
        OT: p.work_orders.map((f) => formatWorkOrderFolio(f)).join(', '),
      })),
    });
  }
  return sheets;
}
