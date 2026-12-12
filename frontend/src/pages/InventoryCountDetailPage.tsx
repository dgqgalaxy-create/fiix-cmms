import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  Download,
  EyeOff,
  Loader2,
  MessageSquare,
  Printer,
  RotateCcw,
  ScanLine,
  Search,
  Send,
  ShieldCheck,
} from 'lucide-react';
import jsPDF from 'jspdf';
import * as XLSX from 'xlsx';
import {
  apiErrorDetails,
  apiErrorMessage,
  applyInventoryCount,
  cancelInventoryCount,
  getInventoryCount,
  recordInventoryCountLine,
  reopenInventoryCount,
  submitInventoryCount,
  type InventoryCount,
  type InventoryCountLine,
} from '../api/inventoryCounts';
import { Button, Modal } from '../components/ui';
import { CountStatusPill, ProgressBar } from '../components/inventory/CountStatusPill';
import { useAuth } from '../context/AuthContext';
import { useSocketRefresh } from '../hooks/useSocketRefresh';
import { formatCurrency } from '../utils/currency';
import { formatDateTime } from '../utils/dateUtils';
import { parseCmmsQr } from '../utils/cmmsQr';
import { localizePdf, localizeRows, tx } from '../i18n/exportText';

const QRScannerModal = lazy(() => import('../components/common/QRScannerModal').then((m) => ({ default: m.QRScannerModal })));

type Filter = 'all' | 'pending' | 'counted' | 'variance' | 'large';

interface CountData {
  can_manage: boolean;
  can_count: boolean;
  count: InventoryCount;
  lines: InventoryCountLine[];
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

const fmtQty = (value: number | null | undefined): string => {
  if (value === null || value === undefined) return '—';
  return Number.isInteger(value) ? String(value) : value.toLocaleString(undefined, { maximumFractionDigits: 4 });
};

const signed = (value: number): string => (value > 0 ? `+${fmtQty(value)}` : fmtQty(value));

/** Resumen calculado en el navegador a partir de las líneas (se actualiza al capturar). */
function summarize(lines: InventoryCountLine[]) {
  let counted = 0;
  let withVariance = 0;
  let large = 0;
  let shortage = 0;
  let surplus = 0;
  for (const line of lines) {
    if (line.counted_qty === null) continue;
    counted += 1;
    if (line.variance === undefined || line.variance === null || line.variance === 0) continue;
    withVariance += 1;
    if (line.large) large += 1;
    if (line.variance < 0) shortage += Math.abs(line.variance_value ?? 0);
    else surplus += line.variance_value ?? 0;
  }
  return {
    total: lines.length,
    counted,
    pending: lines.length - counted,
    progress: lines.length ? (counted / lines.length) * 100 : 0,
    accuracy: counted ? Math.round(((counted - withVariance) / counted) * 1000) / 10 : null,
    withVariance,
    large,
    shortage,
    surplus,
    net: surplus - shortage,
  };
}

function ConfirmModal({
  isOpen,
  title,
  description,
  confirmLabel,
  variant = 'primary',
  busy,
  onConfirm,
  onClose,
  children,
}: {
  isOpen: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  variant?: 'primary' | 'danger';
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Volver
          </Button>
          <Button variant={variant} onClick={onConfirm} disabled={busy}>
            {busy && <Loader2 size={16} className="animate-spin" />}
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Modal>
  );
}

function LineRow({
  line,
  editable,
  showNumbers,
  highlighted,
  onSave,
  onEnter,
}: {
  line: InventoryCountLine;
  editable: boolean;
  showNumbers: boolean;
  highlighted: boolean;
  onSave: (line: InventoryCountLine, qty: number | null, note: string | null | undefined) => Promise<string | null>;
  onEnter: (lineId: string) => void;
}) {
  const [draft, setDraft] = useState(line.counted_qty === null ? '' : String(line.counted_qty));
  const [note, setNote] = useState(line.note ?? '');
  const [showNote, setShowNote] = useState(Boolean(line.note));
  const [state, setState] = useState<SaveState>('idle');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [syncedFrom, setSyncedFrom] = useState(line.counted_qty);

  // Si la línea cambia desde el servidor (otro dispositivo), se refleja aquí.
  if (syncedFrom !== line.counted_qty && state !== 'saving') {
    setSyncedFrom(line.counted_qty);
    setDraft(line.counted_qty === null ? '' : String(line.counted_qty));
  }

  const commit = async (): Promise<boolean> => {
    const trimmed = draft.trim().replace(',', '.');
    const qty = trimmed === '' ? null : Number(trimmed);
    const noteValue = note.trim() || null;
    const qtyUnchanged = qty === line.counted_qty;
    const noteUnchanged = (line.note ?? null) === noteValue;
    if (qtyUnchanged && noteUnchanged) return true;
    let invalid: string | null = null;
    if (qty !== null && (!Number.isFinite(qty) || qty < 0)) invalid = 'Escribe una cantidad igual o mayor a 0.';
    else if (qty !== null && line.item.qty_mode !== 'DECIMAL' && !Number.isInteger(qty))
      invalid = `Este artículo se cuenta en enteros (${line.item.uom}); no admite decimales.`;
    if (invalid) {
      setState('error');
      setErrorText(invalid);
      return false;
    }
    setState('saving');
    const failure = await onSave(line, qty, noteUnchanged ? undefined : noteValue);
    setState(failure ? 'error' : 'saved');
    setErrorText(failure);
    return !failure;
  };

  const counted = line.counted_qty !== null;
  const variance = line.variance ?? null;
  const varianceTone =
    variance === null || variance === 0
      ? 'text-slate-500'
      : variance < 0
        ? 'text-rose-600 dark:text-rose-400'
        : 'text-emerald-600 dark:text-emerald-400';

  return (
    <div
      id={`count-line-${line.id}`}
      className={`grid gap-2 px-3 py-3 transition-colors sm:px-4 md:grid-cols-[minmax(0,2.4fr)_minmax(0,1.6fr)_minmax(0,1.6fr)] md:items-center ${
        highlighted ? 'bg-amber-50 dark:bg-amber-950/30' : ''
      }`}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {counted ? (
            <CheckCircle2 size={15} className="shrink-0 text-emerald-500" aria-label="Contado" />
          ) : (
            <span className="h-[15px] w-[15px] shrink-0 rounded-full border-2 border-slate-300 dark:border-slate-600" aria-label="Sin contar" />
          )}
          <span className="truncate text-sm font-bold text-slate-800 dark:text-slate-100">{line.item.name}</span>
        </div>
        <div className="ml-[23px] truncate text-[11.5px] text-slate-500">
          {line.item.internal_code} · {line.item.location ?? 'Sin ubicación'} · {line.item.uom}
        </div>
        {line.counted_by && (
          <div className="ml-[23px] text-[10.5px] text-slate-400">
            {line.counted_by.name}
            {line.counted_at ? ` · ${formatDateTime(line.counted_at)}` : ''}
          </div>
        )}
      </div>

      <div className="ml-[23px] flex items-center gap-2 md:ml-0">
        {editable ? (
          <>
            <input
              data-count-input={line.id}
              type="number"
              inputMode={line.item.qty_mode === 'DECIMAL' ? 'decimal' : 'numeric'}
              step={line.item.qty_mode === 'DECIMAL' ? 'any' : 1}
              min={0}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setState('idle');
                setErrorText(null);
              }}
              onBlur={() => void commit()}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void commit().then((ok) => {
                    if (ok) onEnter(line.id);
                  });
                }
              }}
              placeholder="Contado"
              aria-label={`Cantidad contada de ${line.item.name}`}
              className={`w-28 rounded-xl border bg-white px-3 py-2 text-right font-mono text-base tabular-nums outline-none focus:ring-2 focus:ring-emerald-500 dark:bg-slate-900 ${
                state === 'error' ? 'border-rose-400' : 'border-slate-200 dark:border-slate-700'
              }`}
            />
            <span className="w-5">
              {state === 'saving' && <Loader2 size={15} className="animate-spin text-slate-400" />}
              {state === 'saved' && <CheckCircle2 size={15} className="text-emerald-500" />}
              {state === 'error' && <AlertTriangle size={15} className="text-rose-500" />}
            </span>
            <button
              type="button"
              onClick={() => setShowNote((value) => !value)}
              className={`rounded-lg p-1.5 ${note ? 'text-amber-600' : 'text-slate-400'} hover:bg-slate-100 dark:hover:bg-slate-800`}
              title="Agregar nota (ej. caja dañada, ubicación equivocada)"
              aria-label="Nota"
            >
              <MessageSquare size={15} />
            </button>
          </>
        ) : (
          <span className="font-mono text-base font-bold tabular-nums text-slate-800 dark:text-slate-100">
            {counted ? fmtQty(line.counted_qty) : <span className="text-sm font-normal text-slate-400">Sin contar</span>}
          </span>
        )}
      </div>

      {errorText && (
        <p role="alert" className="ml-[23px] text-[12px] font-semibold text-rose-600 md:order-last md:col-span-3 dark:text-rose-400">
          {errorText}
        </p>
      )}

      {showNumbers ? (
        <div className="ml-[23px] grid grid-cols-3 gap-2 text-[12px] md:ml-0 md:text-right">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Sistema</div>
            <div className="font-semibold tabular-nums text-slate-600 dark:text-slate-300">
              {fmtQty(counted ? line.system_qty : line.current_stock)}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Diferencia</div>
            <div className={`font-bold tabular-nums ${varianceTone}`}>
              {variance === null ? '—' : signed(variance)}
              {line.large && <span className="ml-1 rounded bg-rose-100 px-1 text-[9.5px] font-black text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">!</span>}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Valor</div>
            <div className={`font-semibold tabular-nums ${varianceTone}`}>
              {line.variance_value === null || line.variance_value === undefined ? '—' : formatCurrency(line.variance_value)}
            </div>
          </div>
        </div>
      ) : (
        <div className="hidden md:block" />
      )}

      {(showNote || (!editable && line.note)) && (
        <div className="ml-[23px] md:col-span-3 md:ml-[23px]">
          {editable ? (
            <input
              value={note}
              onChange={(event) => setNote(event.target.value)}
              onBlur={() => void commit()}
              maxLength={300}
              placeholder="Nota para quien revisa (opcional)"
              className="w-full max-w-xl rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12.5px] outline-none focus:ring-2 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-900"
            />
          ) : (
            <p className="text-[12px] italic text-amber-700 dark:text-amber-300">Nota: {line.note}</p>
          )}
        </div>
      )}
    </div>
  );
}

export function InventoryCountDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [data, setData] = useState<CountData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ message: string; details?: Array<{ item: string; needed: number; available: number }> } | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [scanning, setScanning] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'submit' | 'apply' | 'reopen' | 'cancel' | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getInventoryCount(id)
      .then((response) => {
        if (cancelled) return;
        setData(response);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) setError(apiErrorMessage(err, 'No se pudo cargar el conteo.'));
      });
    return () => {
      cancelled = true;
    };
  }, [id, reloadTick]);

  const reload = useCallback(() => setReloadTick((tick) => tick + 1), []);
  useSocketRefresh('refresh_inventory_counts', reload);

  const count = data?.count;
  const lines = useMemo(() => data?.lines ?? [], [data]);
  const showNumbers = lines.some((line) => line.system_qty !== undefined) || Boolean(data?.can_manage);
  const editable = Boolean(data?.can_count);
  const summary = useMemo(() => summarize(lines), [lines]);

  const visibleLines = useMemo(() => {
    const term = search.trim().toLowerCase();
    return lines.filter((line) => {
      if (term && !`${line.item.internal_code} ${line.item.name}`.toLowerCase().includes(term)) return false;
      if (filter === 'pending') return line.counted_qty === null;
      if (filter === 'counted') return line.counted_qty !== null;
      if (filter === 'variance') return Boolean(line.variance);
      if (filter === 'large') return Boolean(line.large);
      return true;
    });
  }, [lines, search, filter]);

  const saveLine = useCallback(
    async (line: InventoryCountLine, qty: number | null, note: string | null | undefined): Promise<string | null> => {
      try {
        const response = await recordInventoryCountLine(id, line.id, { counted_qty: qty, ...(note !== undefined ? { note } : {}) });
        setData((current) =>
          current ? { ...current, lines: current.lines.map((item) => (item.id === line.id ? response.line : item)) } : current
        );
        return null;
      } catch (err) {
        return apiErrorMessage(err, 'No se pudo guardar la cantidad. Revisa tu conexión e inténtalo de nuevo.');
      }
    },
    [id]
  );

  const focusLine = useCallback((lineId: string) => {
    window.requestAnimationFrame(() => {
      const row = document.getElementById(`count-line-${lineId}`);
      row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const input = document.querySelector<HTMLInputElement>(`[data-count-input="${lineId}"]`);
      input?.focus();
      input?.select();
    });
  }, []);

  /** Enter: salta al siguiente artículo sin contar de la lista visible. */
  const focusNext = useCallback(
    (lineId: string) => {
      const index = visibleLines.findIndex((line) => line.id === lineId);
      const next = visibleLines.slice(index + 1).find((line) => line.counted_qty === null) ?? visibleLines[index + 1];
      if (next) focusLine(next.id);
    },
    [visibleLines, focusLine]
  );

  const handleScan = (code: string) => {
    setScanning(false);
    const parsed = parseCmmsQr(code);
    const key = parsed.id.trim().toLowerCase();
    const line = lines.find((item) => item.item.id.toLowerCase() === key || item.item.internal_code.toLowerCase() === key);
    if (!line) {
      setNotice(`El código «${parsed.id || code}» no es de un artículo de este conteo.`);
      return;
    }
    setNotice(null);
    setFilter('all');
    setSearch('');
    setHighlight(line.id);
    window.setTimeout(() => setHighlight((current) => (current === line.id ? null : current)), 4000);
    focusLine(line.id);
  };

  const runAction = async (action: 'submit' | 'apply' | 'reopen' | 'cancel') => {
    setBusy(true);
    setActionError(null);
    try {
      if (action === 'submit') await submitInventoryCount(id);
      if (action === 'reopen') await reopenInventoryCount(id);
      if (action === 'cancel') await cancelInventoryCount(id);
      if (action === 'apply') {
        const result = await applyInventoryCount(id);
        setNotice(
          result.adjusted
            ? `Conteo aplicado: ${result.adjusted} ajuste(s) registrados en Movimientos.`
            : 'Conteo aplicado: todo coincidió, no hubo ajustes.'
        );
      }
      setConfirm(null);
      reload();
    } catch (err) {
      setConfirm(null);
      setActionError({
        message: apiErrorMessage(err, 'No se pudo completar la acción.'),
        details: apiErrorDetails<Array<{ item: string; needed: number; available: number }>>(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const exportExcel = () => {
    if (!count) return;
    const rows = lines.map((line) => ({
      Código: line.item.internal_code,
      Artículo: line.item.name,
      Ubicación: line.item.location ?? '',
      Unidad: line.item.uom,
      'Sistema al contar': line.system_qty ?? '',
      Contado: line.counted_qty ?? '',
      Diferencia: line.variance ?? '',
      'Costo unitario': line.unit_cost ?? '',
      'Valor diferencia': line.variance_value ?? '',
      'Contó': line.counted_by?.name ?? '',
      'Fecha conteo': line.counted_at ? formatDateTime(line.counted_at) : '',
      Nota: line.note ?? '',
    }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(localizeRows(rows)), tx(count.folio_label));
    XLSX.writeFile(book, `conteo-${count.folio_label}.xlsx`);
  };

  /** Hoja para contar en papel (sin existencias del sistema). */
  const printSheet = () => {
    if (!count) return;
    const doc = localizePdf(new jsPDF({ unit: 'mm', format: 'letter' }));
    const header = (page: number) => {
      doc.setFontSize(14);
      doc.setTextColor(20);
      doc.text(`Conteo físico ${count.folio_label}`, 12, 14);
      doc.setFontSize(9);
      doc.setTextColor(100);
      doc.text(`${count.name} · ${count.scope_label}`.slice(0, 120), 12, 20);
      doc.text(`Cuenta: ${count.assigned_to?.name ?? '________________'}     Fecha: ____________     Hoja ${page}`, 12, 25);
      doc.setFontSize(8);
      doc.setTextColor(30);
      const cols: Array<[string, number]> = [['Código', 12], ['Artículo', 42], ['Ubicación', 120], ['Unidad', 152], ['Contado', 172]];
      for (const [label, x] of cols) doc.text(label, x, 33);
      doc.setDrawColor(200);
      doc.line(12, 35, 204, 35);
    };
    let page = 1;
    header(page);
    let y = 41;
    for (const line of lines) {
      if (y > 262) {
        doc.addPage();
        page += 1;
        header(page);
        y = 41;
      }
      doc.setFontSize(8.5);
      doc.setTextColor(30);
      doc.text(line.item.internal_code.slice(0, 18), 12, y);
      doc.text(line.item.name.slice(0, 44), 42, y);
      doc.text((line.item.location ?? '').slice(0, 18), 120, y);
      doc.text(line.item.uom.slice(0, 10), 152, y);
      doc.setDrawColor(170);
      doc.line(172, y + 1, 204, y + 1);
      y += 7.5;
    }
    doc.save(`hoja-conteo-${count.folio_label}.pdf`);
  };

  if (error) {
    return (
      <div className="mx-auto max-w-xl space-y-3 p-6">
        <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" /> {error}
        </div>
        <Button variant="secondary" onClick={() => navigate('/inventory/counts')}>
          <ArrowLeft size={16} /> Volver a conteos
        </Button>
      </div>
    );
  }

  if (!data || !count) {
    return (
      <div className="p-10 text-center text-sm text-slate-500">
        <Loader2 className="mx-auto mb-2 animate-spin text-emerald-600" size={22} /> Cargando conteo…
      </div>
    );
  }

  const isManager = data.can_manage;
  const filters: Array<{ key: Filter; label: string; count: number; managerOnly?: boolean }> = [
    { key: 'all', label: 'Todos', count: summary.total },
    { key: 'pending', label: 'Sin contar', count: summary.pending },
    { key: 'counted', label: 'Contados', count: summary.counted },
    { key: 'variance', label: 'Con diferencia', count: summary.withVariance, managerOnly: true },
    { key: 'large', label: 'Diferencia grande', count: summary.large, managerOnly: true },
  ];

  return (
    <div className="mx-auto max-w-[1300px] space-y-4 p-3 pb-24 sm:p-5">
      {/* Encabezado */}
      <div>
        <Link to="/inventory/counts" className="inline-flex items-center gap-1 text-[12px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
          <ArrowLeft size={14} /> Conteos físicos
        </Link>
        <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-black text-slate-500">{count.folio_label}</span>
              <CountStatusPill status={count.status} />
              {count.blind && (
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  <EyeOff size={12} /> Conteo ciego
                </span>
              )}
            </div>
            <h1 className="mt-1 text-xl font-black tracking-tight text-slate-900 dark:text-white sm:text-2xl">{count.name}</h1>
            <p className="text-[12.5px] text-slate-500">
              {count.scope_label} · Cuenta: <b>{count.assigned_to?.name ?? count.created_by.name}</b> · Creado por {count.created_by.name}{' '}
              {formatDateTime(count.created_at)}
            </p>
            {count.notes && <p className="mt-1 text-[12.5px] italic text-slate-600 dark:text-slate-300">{count.notes}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={printSheet} title="Hoja para contar en papel">
              <Printer size={14} /> Hoja de conteo
            </Button>
            {isManager && (
              <Button variant="secondary" size="sm" onClick={exportExcel}>
                <Download size={14} /> Excel
              </Button>
            )}
            {editable && count.status === 'EN_CONTEO' && (
              <Button size="sm" onClick={() => setConfirm('submit')} disabled={summary.counted === 0}>
                <Send size={14} /> Enviar a revisión
              </Button>
            )}
            {isManager && (count.status === 'EN_CONTEO' || count.status === 'EN_REVISION') && (
              <Button variant="ghost" size="sm" onClick={() => setConfirm('cancel')}>
                <Ban size={14} /> Cancelar conteo
              </Button>
            )}
            {isManager && count.status === 'EN_REVISION' && (
              <Button variant="secondary" size="sm" onClick={() => setConfirm('reopen')}>
                <RotateCcw size={14} /> Reabrir para recontar
              </Button>
            )}
            {isManager && count.status === 'EN_REVISION' && (
              <Button size="sm" onClick={() => setConfirm('apply')}>
                <ShieldCheck size={14} /> Aplicar ajustes
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Mensajes */}
      {notice && (
        <div className="flex items-start gap-2 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-800 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-300">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs font-bold">
            Cerrar
          </button>
        </div>
      )}
      {actionError && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
          <p className="flex items-start gap-2 font-semibold">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {actionError.message}
          </p>
          {actionError.details && actionError.details.length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-8 text-[12.5px]">
              {actionError.details.map((detail) => (
                <li key={detail.item}>
                  {detail.item}: faltante de {fmtQty(detail.needed)}, existencia actual {fmtQty(detail.available)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {count.status === 'EN_REVISION' && !isManager && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
          Enviaste este conteo a revisión. Si hay que recontar algo, lo reabrirán y te llegará un aviso.
        </div>
      )}

      {/* Avance y resultados */}
      <div className={`grid gap-3 ${showNumbers ? 'sm:grid-cols-2 xl:grid-cols-4' : ''}`}>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <div className="mb-1 flex items-center justify-between text-[11px] font-bold uppercase tracking-wide text-slate-500">
            <span>Avance</span>
            <span className="tabular-nums">
              {summary.counted} de {summary.total}
            </span>
          </div>
          <ProgressBar value={summary.progress} tone={count.status === 'EN_CONTEO' ? 'sky' : 'emerald'} />
          <p className="mt-1.5 text-[11.5px] text-slate-500">
            {summary.pending ? `${summary.pending} artículo(s) por contar` : 'Todos los artículos están contados'}
          </p>
        </div>
        {showNumbers && (
          <>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Exactitud</div>
              <p className="mt-1 text-2xl font-black text-slate-900 dark:text-white">{summary.accuracy === null ? '—' : `${summary.accuracy} %`}</p>
              <p className="text-[11.5px] text-slate-500">
                {summary.withVariance} con diferencia{summary.large ? ` · ${summary.large} grande(s)` : ''}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Faltantes / sobrantes</div>
              <p className="mt-1 text-lg font-black">
                <span className="text-rose-600 dark:text-rose-400">−{formatCurrency(summary.shortage)}</span>{' '}
                <span className="text-slate-300">/</span>{' '}
                <span className="text-emerald-600 dark:text-emerald-400">+{formatCurrency(summary.surplus)}</span>
              </p>
              <p className="text-[11.5px] text-slate-500">Valor a costo de catálogo</p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Ajuste neto</div>
              <p className={`mt-1 text-2xl font-black ${summary.net < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-white'}`}>
                {formatCurrency(summary.net)}
              </p>
              <p className="text-[11.5px] text-slate-500">
                {count.status === 'APLICADO' ? `Aplicado por ${count.applied_by?.name ?? '—'}` : 'Se aplica al aprobar el conteo'}
              </p>
            </div>
          </>
        )}
      </div>

      {showNumbers && summary.shortage > 0 && user?.role === 'ADMINISTRADOR' && (
        <p className="px-1 text-[12px] text-slate-500">
          Los faltantes suelen ser salidas que no se registraron. Revisa quién no registra salidas en{' '}
          <Link to="/stats/inventory-compliance" className="font-bold text-emerald-700 underline dark:text-emerald-400">
            Registro de salidas
          </Link>
          .
        </p>
      )}

      {/* Lista */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-3 sm:px-4 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5">
            {filters
              .filter((option) => !option.managerOnly || showNumbers)
              .map((option) => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setFilter(option.key)}
                  className={`rounded-full px-2.5 py-1 text-[11.5px] font-bold transition-colors ${
                    filter === option.key
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {option.label} ({option.count})
                </button>
              ))}
          </div>
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <label className="flex flex-1 items-center gap-1.5 rounded-xl border border-slate-200 px-2.5 py-1.5 dark:border-slate-700 sm:flex-none">
              <Search size={14} className="text-slate-400" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Código o nombre"
                className="w-full bg-transparent text-[13px] outline-none sm:w-44 dark:text-slate-200"
              />
            </label>
            {editable && (
              <Button variant="secondary" size="sm" onClick={() => setScanning(true)}>
                <ScanLine size={15} /> Escanear
              </Button>
            )}
          </div>
        </div>

        {editable && count.status === 'EN_CONTEO' && (
          <p className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-[11.5px] text-slate-500 dark:border-slate-800 dark:bg-slate-950/40">
            Escribe lo que hay físicamente en el estante. Se guarda solo al salir del campo; <b>Enter</b> pasa al siguiente artículo.
            {count.blind && ' Es un conteo ciego: no se muestra la existencia del sistema.'}
          </p>
        )}

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {visibleLines.length === 0 && (
            <p className="px-4 py-10 text-center text-sm text-slate-500">Ningún artículo coincide con el filtro o la búsqueda.</p>
          )}
          {visibleLines.map((line) => (
            <LineRow
              key={line.id}
              line={line}
              editable={editable}
              showNumbers={showNumbers}
              highlighted={highlight === line.id}
              onSave={saveLine}
              onEnter={focusNext}
            />
          ))}
        </div>
      </div>

      {/* Cierre de la captura (quien cuenta) */}
      {editable && count.status === 'EN_CONTEO' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <span className="text-[13px] text-slate-600 dark:text-slate-300">
            <b className="tabular-nums">{summary.counted}</b> de {summary.total} contados.{' '}
            {summary.pending ? 'Cuando termines, envíalo a revisión.' : '¡Listo! Ya puedes enviarlo a revisión.'}
          </span>
          <Button size="sm" onClick={() => setConfirm('submit')} disabled={summary.counted === 0}>
            <Send size={14} /> Enviar a revisión
          </Button>
        </div>
      )}

      {scanning && (
        <Suspense fallback={null}>
          <QRScannerModal isOpen={scanning} onClose={() => setScanning(false)} onScan={handleScan} />
        </Suspense>
      )}

      <ConfirmModal
        isOpen={confirm === 'submit'}
        title="Enviar a revisión"
        description="Ya no podrás cambiar las cantidades, salvo que lo reabran para recontar."
        confirmLabel="Enviar"
        busy={busy}
        onConfirm={() => void runAction('submit')}
        onClose={() => setConfirm(null)}
      >
        {summary.pending > 0 ? (
          <p className="flex items-start gap-2 text-sm text-amber-700 dark:text-amber-300">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            Quedan {summary.pending} artículo(s) sin contar. No se ajustarán.
          </p>
        ) : (
          <p className="text-sm text-slate-600 dark:text-slate-300">Contaste los {summary.total} artículos.</p>
        )}
      </ConfirmModal>

      <ConfirmModal
        isOpen={confirm === 'apply'}
        title="Aplicar ajustes de inventario"
        description="Las existencias del sistema se corrigen con lo contado. Cada diferencia queda como un movimiento en Inventario → Movimientos."
        confirmLabel="Aplicar ajustes"
        busy={busy}
        onConfirm={() => void runAction('apply')}
        onClose={() => setConfirm(null)}
      >
        <ul className="space-y-1.5 text-sm text-slate-700 dark:text-slate-200">
          <li className="flex justify-between">
            <span>Artículos con diferencia</span>
            <b className="tabular-nums">{summary.withVariance}</b>
          </li>
          <li className="flex justify-between">
            <span>Faltantes</span>
            <b className="tabular-nums text-rose-600">−{formatCurrency(summary.shortage)}</b>
          </li>
          <li className="flex justify-between">
            <span>Sobrantes</span>
            <b className="tabular-nums text-emerald-600">+{formatCurrency(summary.surplus)}</b>
          </li>
          <li className="flex justify-between border-t border-slate-100 pt-1.5 dark:border-slate-800">
            <span>Ajuste neto</span>
            <b className="tabular-nums">{formatCurrency(summary.net)}</b>
          </li>
        </ul>
        {summary.pending > 0 && (
          <p className="mt-3 text-[12.5px] text-amber-700 dark:text-amber-300">{summary.pending} artículo(s) sin contar no se ajustan.</p>
        )}
        {summary.large > 0 && (
          <p className="mt-1 text-[12.5px] text-rose-600 dark:text-rose-400">
            {summary.large} diferencia(s) grande(s): si dudas, reabre el conteo y pide recontar esos artículos.
          </p>
        )}
      </ConfirmModal>

      <ConfirmModal
        isOpen={confirm === 'reopen'}
        title="Reabrir para recontar"
        description="El conteo vuelve a captura y la persona asignada recibe un aviso. Lo ya contado se conserva y se puede corregir."
        confirmLabel="Reabrir"
        busy={busy}
        onConfirm={() => void runAction('reopen')}
        onClose={() => setConfirm(null)}
      />

      <ConfirmModal
        isOpen={confirm === 'cancel'}
        title="Cancelar conteo"
        description="No se ajusta ninguna existencia y los artículos quedan libres para otro conteo. No se puede deshacer."
        confirmLabel="Cancelar conteo"
        variant="danger"
        busy={busy}
        onConfirm={() => void runAction('cancel')}
        onClose={() => setConfirm(null)}
      />

      {!editable && count.status === 'EN_CONTEO' && !isManager && (
        <p className="px-1 text-[12px] text-slate-500">
          <ClipboardCheck size={13} className="mr-1 inline" />
          Solo la persona asignada puede capturar este conteo.
        </p>
      )}
    </div>
  );
}
