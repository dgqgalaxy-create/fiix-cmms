import { jsPDF } from 'jspdf';
import type { DailyReport } from '../api/dailyReport';
import { localizePdf } from '../i18n/exportText';
import { formatWorkOrderFolio } from './folio';
import { formatTime } from './dateUtils';
import {
  STATUS_LABELS,
  TYPE_LABELS,
  SHIFT_NAMES,
  assetName,
  NO_ZONE_LABEL,
  sortByZone,
  attendedBy,
  failureCode,
  folio,
  formatMinutes,
  formatReportDay,
  formatReportMoment,
} from './dailyReport';

const BOTTOM = 193;

/** Informe diario en PDF (A4 horizontal): resumen, paros, fallas, atendido, pendientes, refacciones y notas. */
export function buildDailyReportPdf(report: DailyReport, companyName?: string | null) {
  const doc = localizePdf(new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' }));
  const width = 273;
  let y = 0;
  const text = (value: string, x: number, top: number, size = 9, bold = false, color = '#1e293b') => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(color);
    doc.text(value, x, top);
  };
  const header = () => {
    text('Informe diario de mantenimiento', 12, 15, 17, true);
    if (companyName) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor('#475569');
      doc.text(companyName, 285, 15, { align: 'right' });
    }
    text(
      `${formatReportDay(report.date)} · del ${formatReportMoment(report.window.start)} al ${formatReportMoment(report.window.end)}${report.in_progress ? ' (periodo en curso)' : ''}`,
      12,
      22,
    );
    text(`Hora de planta. Generado: ${formatReportMoment(report.generated_at)}`, 12, 27, 8, false, '#64748b');
    doc.setDrawColor('#cbd5e1');
    doc.line(12, 30, 285, 30);
    y = 37;
  };
  const newPage = () => { doc.addPage(); header(); };
  const heading = (value: string) => {
    if (y + 16 > BOTTOM) newPage();
    text(value, 12, y, 12, true);
    y += 5;
  };
  const paragraph = (value: string) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const lines: string[] = doc.splitTextToSize(value, width);
    for (const line of lines) {
      if (y + 5 > BOTTOM) newPage();
      text(line, 12, y, 9);
      y += 4.4;
    }
    y += 3;
  };
  const table = (headers: string[], rows: string[][], widths: number[]) => {
    const lineHeight = 3.4;
    const split = (cells: string[], bold = false): string[][] => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(8);
      return cells.map((cell, i) => doc.splitTextToSize(cell || '-', widths[i] - 4));
    };
    const paint = (cells: string[][], height: number, head: boolean) => {
      let x = 12;
      cells.forEach((lines, i) => {
        doc.setFillColor(head ? '#e2e8f0' : '#ffffff');
        doc.setDrawColor('#cbd5e1');
        doc.rect(x, y, widths[i], height, 'FD');
        lines.forEach((line, j) => text(line, x + 2, y + 4 + j * lineHeight, 8, head));
        x += widths[i];
      });
      y += height;
    };
    const heads = split(headers, true);
    const headHeight = Math.max(...heads.map((lines) => lines.length)) * lineHeight + 4;
    const drawHead = () => paint(heads, headHeight, true);
    if (y + headHeight + 10 > BOTTOM) newPage();
    drawHead();
    for (const row of rows) {
      const cells = split(row);
      const count = Math.max(...cells.map((lines) => lines.length));
      const full = count * lineHeight + 4;
      if (y + full > BOTTOM && full <= 154 - headHeight) { newPage(); drawHead(); }
      let offset = 0;
      while (offset < count) {
        const fits = Math.floor((BOTTOM - y - 4) / lineHeight);
        if (fits < 1) { newPage(); drawHead(); continue; }
        const take = Math.min(fits, count - offset);
        paint(cells.map((lines) => lines.slice(offset, offset + take)), take * lineHeight + 4, false);
        offset += take;
        if (offset < count) { newPage(); drawHead(); }
      }
    }
    y += 6;
  };

  header();
  const s = report.summary;
  heading('Resumen');
  table(
    ['Indicador', SHIFT_NAMES.DIA + ` (${report.shifts.DIA})`, SHIFT_NAMES.NOCHE + ` (${report.shifts.NOCHE})`, 'Total'],
    [
      ['Fallas reportadas', String(s.failures_by_shift.DIA), String(s.failures_by_shift.NOCHE), String(s.failures)],
      ['OT finalizadas', String(s.completed_by_shift.DIA), String(s.completed_by_shift.NOCHE), String(s.completed)],
      ['Fallas con máquina parada', '', '', String(s.failures_machine_stopped)],
      ['Fallas que siguen abiertas', '', '', String(s.failures_still_open)],
      ['Paros (tiempo en el periodo)', '', '', `${s.downtime_events} · ${formatMinutes(s.downtime_minutes)}`],
      ['Equipos que siguen parados', '', '', String(s.still_down)],
      ['Pendientes para el siguiente turno', '', '', String(s.pending)],
    ],
    [110, 55, 55, 53],
  );

  if (report.downtimes.length) {
    heading('Paros de equipo');
    table(
      ['Zona', 'Equipo', 'Inicio', 'Fin', 'Duración', 'OT', 'Motivo'],
      sortByZone(report.downtimes).map((d) => [
        d.zone ?? NO_ZONE_LABEL,
        d.asset?.name ?? '-',
        formatReportMoment(d.started_at),
        d.ended_at ? formatReportMoment(d.ended_at) : 'SIGUE PARADO',
        formatMinutes(d.total_minutes),
        d.work_order ? formatWorkOrderFolio(d.work_order.folio) : '-',
        d.reason ?? '-',
      ]),
      [34, 48, 34, 34, 22, 22, 79],
    );
  }

  heading('Fallas del periodo');
  if (!report.failures.length) paragraph('Sin fallas reportadas en el periodo.');
  for (const shift of ['DIA', 'NOCHE'] as const) {
    const rows = report.failures.filter((o) => o.created_shift === shift);
    if (!rows.length) continue;
    text(`${SHIFT_NAMES[shift]} (${report.shifts[shift]})`, 12, y, 9, true, '#475569');
    y += 3;
    table(
      ['Zona', 'Hora', 'Folio', 'Equipo', 'Falla reportada', 'Código de falla', 'Atendió', 'Estado', 'Qué se hizo'],
      sortByZone(rows).map((o) => [
        o.zone ?? NO_ZONE_LABEL,
        formatTime(new Date(o.created_at)),
        folio(o),
        assetName(o),
        `${o.title}${o.machine_stopped ? ' (máquina parada)' : ''}`,
        failureCode(o) || '-',
        attendedBy(o),
        STATUS_LABELS[o.status] ?? o.status,
        o.resolution_notes ?? '-',
      ]),
      [28, 14, 20, 32, 46, 30, 28, 22, 53],
    );
  }

  heading('Atendido (OT finalizadas)');
  if (!report.completed.length) paragraph('Ninguna OT finalizada en el periodo.');
  else table(
    ['Zona', 'Finalizada', 'Folio', 'Tipo', 'Equipo', 'Título', 'Técnicos', 'Trabajo', 'Notas de cierre'],
    sortByZone(report.completed).map((o) => [
      o.zone ?? NO_ZONE_LABEL,
      o.completed_at ? formatReportMoment(o.completed_at) : '-',
      folio(o),
      TYPE_LABELS[o.maintenance_type] ?? o.maintenance_type,
      assetName(o),
      o.title,
      attendedBy(o),
      o.work_min ? formatMinutes(o.work_min) : '-',
      o.resolution_notes ?? '-',
    ]),
    [28, 28, 20, 20, 32, 46, 30, 16, 53],
  );

  heading('Pendientes para el siguiente turno');
  if (!report.pending.length) paragraph('Sin pendientes.');
  else table(
    ['Zona', 'Folio', 'Equipo', 'Título', 'Estado', 'Prioridad', 'Técnicos', 'Abierta'],
    sortByZone(report.pending).map((o) => [
      o.zone ?? NO_ZONE_LABEL,
      folio(o),
      assetName(o),
      `${o.title}${o.machine_stopped ? ' (máquina parada)' : ''}`,
      o.status === 'EN_ESPERA' && o.hold_reason ? `En espera: ${o.hold_reason}` : STATUS_LABELS[o.status] ?? o.status,
      o.priority === 'URGENTE' ? 'Urgente' : o.priority === 'BAJO' ? 'Baja' : 'Normal',
      attendedBy(o),
      o.open_days !== null ? `${o.open_days} d` : '-',
    ]),
    [30, 20, 36, 66, 42, 20, 38, 21],
  );

  if (report.parts && report.parts.length) {
    heading('Refacciones usadas');
    table(
      ['Código', 'Repuesto', 'Cantidad', 'OT'],
      report.parts.map((p) => [p.code, p.name, `${p.quantity} ${p.uom}`, p.work_orders.map((f) => formatWorkOrderFolio(f)).join(', ') || '-']),
      [34, 120, 40, 79],
    );
  }

  if (report.note?.notes) {
    heading('Notas del supervisor');
    paragraph(report.note.notes);
  }

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i += 1) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor('#64748b');
    doc.text(`Página ${i} de ${pages}`, 285, 204, { align: 'right' });
  }
  return doc;
}

export function downloadDailyReportPdf(report: DailyReport, companyName?: string | null) {
  buildDailyReportPdf(report, companyName).save(`Informe-diario_${report.date}.pdf`);
}
