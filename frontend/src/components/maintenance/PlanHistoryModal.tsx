import { useEffect, useState } from 'react';
import { History, Loader2 } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { getPlanHistory, type PlanHistory, type PlanOrderTiming } from '../../api/maintenance';
import { formatWorkOrderFolio } from '../../utils/folio';
import { formatDate } from '../../utils/dateUtils';

const TIMING: Record<PlanOrderTiming, { label: string; className: string }> = {
  A_TIEMPO: { label: 'A tiempo', className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300' },
  TARDE: { label: 'Tarde', className: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300' },
  VENCIDA: { label: 'Vencida', className: 'bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300' },
  EN_PLAZO: { label: 'En plazo', className: 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300' },
  SIN_FECHA: { label: 'Sin fecha', className: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' },
  ANULADA: { label: 'Invalidada', className: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400' },
};

const STATUS_LABEL: Record<string, string> = {
  PENDIENTE: 'Pendiente',
  EN_PROCESO: 'En proceso',
  EN_ESPERA: 'En espera',
  FINALIZADO: 'Finalizada',
  ANULADO: 'Invalidada',
};

/** Órdenes que generó un plan preventivo y su cumplimiento (cerrada a más tardar en su fecha límite). */
export function PlanHistoryModal({ planId, title, onClose, onOpenOrder }: {
  planId: string;
  title: string;
  onClose: () => void;
  onOpenOrder: (id: string) => void;
}) {
  const [data, setData] = useState<PlanHistory | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getPlanHistory(planId)
      .then((result) => { if (!cancelled) setData(result); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [planId]);

  const summary = data?.summary;
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`Historial · ${title}`}
      description="Órdenes que generó este plan. A tiempo = cerrada a más tardar en su fecha límite."
      size="lg"
      icon={<History size={20} className="mt-0.5 text-blue-600 dark:text-blue-400" />}
    >
      {failed ? (
        <p className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300">No se pudo cargar el historial del plan.</p>
      ) : !data ? (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Cargando historial…</div>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Cumplimiento" value={summary?.pct === null || summary?.pct === undefined ? '—' : `${summary.pct}%`} tone={summary?.pct === null || summary?.pct === undefined ? 'slate' : summary.pct >= 90 ? 'emerald' : summary.pct >= 70 ? 'amber' : 'rose'} />
            <Stat label="A tiempo" value={String(summary?.on_time ?? 0)} tone="emerald" />
            <Stat label="Tarde" value={String(summary?.late ?? 0)} tone="amber" />
            <Stat label="Vencidas abiertas" value={String(summary?.overdue_open ?? 0)} tone={summary?.overdue_open ? 'rose' : 'slate'} />
          </div>
          {data.orders.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">Este plan todavía no ha generado órdenes.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2">Folio</th>
                    <th className="px-3 py-2">Fecha límite</th>
                    <th className="px-3 py-2">Cerrada</th>
                    <th className="px-3 py-2">Técnicos</th>
                    <th className="px-3 py-2">Pasos</th>
                    <th className="px-3 py-2">Resultado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.orders.map((order) => (
                    <tr key={order.id} onClick={() => onOpenOrder(order.id)} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-800 dark:text-slate-100">
                        {formatWorkOrderFolio(order.folio)}
                        <span className="block text-[11px] font-normal text-slate-500">{STATUS_LABEL[order.status] ?? order.status}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600 dark:text-slate-300">{order.due_date ? formatDate(order.due_date) : '—'}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600 dark:text-slate-300">{order.completed_at ? formatDate(order.completed_at) : '—'}</td>
                      <td className="max-w-[10rem] truncate px-3 py-2 text-slate-600 dark:text-slate-300" title={order.technicians.map((tech) => tech.name).join(', ')}>
                        {order.technicians.length ? order.technicians.map((tech) => tech.name.split(' ')[0]).join(', ') : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-600 dark:text-slate-300">{order.tasks_total ? `${order.tasks_done}/${order.tasks_total}` : '—'}</td>
                      <td className="px-3 py-2">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${TIMING[order.timing].className}`}>{TIMING[order.timing].label}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.orders.some((order) => order.timing === 'SIN_FECHA') && (
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">«Sin fecha»: órdenes generadas antes de la v1.144.0, sin fecha límite; no cuentan para el cumplimiento.</p>
          )}
        </>
      )}
    </Modal>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone: 'emerald' | 'amber' | 'rose' | 'slate' }) {
  const toneClass = {
    emerald: 'text-emerald-700 dark:text-emerald-300',
    amber: 'text-amber-700 dark:text-amber-300',
    rose: 'text-rose-700 dark:text-rose-300',
    slate: 'text-slate-800 dark:text-slate-100',
  }[tone];
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
      <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</p>
      <p className={`mt-1 text-2xl font-black leading-none tabular-nums ${toneClass}`}>{value}</p>
    </div>
  );
}
