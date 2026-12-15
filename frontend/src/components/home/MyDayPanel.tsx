import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlarmClock, ArrowRight, ClipboardList, Flame, PlayCircle, Sun } from 'lucide-react';
import type { WorkOrder } from '../../api/workOrders';
import { formatWorkOrderFolio } from '../../utils/folio';
import { formatDate } from '../../utils/dateUtils';
import { OPEN_STATUSES, pickNextOrder, greetingFor } from '../../utils/myDay';

const PRIORITY_RANK: Record<string, number> = { URGENTE: 0, NORMAL: 1, BAJO: 2 };
const STATUS_LABEL: Record<string, string> = { PENDIENTE: 'Pendiente', EN_PROCESO: 'En proceso', EN_ESPERA: 'En espera' };
const STATUS_BADGE: Record<string, string> = {
  PENDIENTE: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  EN_PROCESO: 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300',
  EN_ESPERA: 'bg-violet-100 text-violet-800 dark:bg-violet-950/50 dark:text-violet-300',
};

/**
 * «Mi día» en Inicio para técnicos: lo que tiene asignado, lo que está en curso, lo vencido y
 * qué conviene atender primero. Cada cifra lleva a Órdenes de trabajo ya filtradas.
 */
export function MyDayPanel({ workOrders, userId, name }: { workOrders: WorkOrder[]; userId: string; name?: string }) {
  // Momento de referencia fijo mientras la pantalla está abierta (la lista se refresca sola).
  const [now] = useState(() => Date.now());
  const stats = useMemo(() => {
    const mine = workOrders.filter((wo) => OPEN_STATUSES.has(wo.status) && wo.assigned_technicians?.some((t) => t.id === userId));
    return {
      mine,
      inProgress: mine.filter((wo) => wo.status === 'EN_PROCESO').length,
      overdue: mine.filter((wo) => wo.due_date && new Date(wo.due_date).getTime() < now).length,
      urgent: mine.filter((wo) => wo.priority === 'URGENTE').length,
      next: pickNextOrder(mine, now),
    };
  }, [workOrders, userId, now]);
  /** Lista corta «Mis órdenes»: en proceso primero, luego por prioridad y antigüedad (sin repetir la sugerida). */
  const myList = useMemo(() => {
    const rank = (wo: WorkOrder) => (wo.status === 'EN_PROCESO' ? 0 : 1) * 10 + (PRIORITY_RANK[wo.priority] ?? 5);
    return stats.mine
      .filter((wo) => wo.id !== stats.next?.id)
      .sort((a, b) => rank(a) - rank(b) || new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
      .slice(0, 5);
  }, [stats]);

  const tiles = [
    { label: 'Asignadas', value: stats.mine.length, to: '/dashboard?tab=mine', icon: ClipboardList, tone: 'text-sky-600 dark:text-sky-400' },
    { label: 'En proceso', value: stats.inProgress, to: '/dashboard?tab=mine&status=EN_PROCESO', icon: PlayCircle, tone: 'text-emerald-600 dark:text-emerald-400' },
    { label: 'Vencidas', value: stats.overdue, to: '/dashboard?tab=mine&overdue=1', icon: AlarmClock, tone: stats.overdue ? 'text-red-600 dark:text-red-400' : 'text-slate-400' },
    { label: 'Urgentes', value: stats.urgent, to: '/dashboard?tab=mine&priority=URGENTE', icon: Flame, tone: stats.urgent ? 'text-orange-600 dark:text-orange-400' : 'text-slate-400' },
  ];
  const next = stats.next;

  return (
    <section aria-labelledby="my-day-title" className="mb-6 rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white p-4 shadow-sm dark:border-emerald-900/60 dark:from-emerald-950/40 dark:to-slate-900">
      <h2 id="my-day-title" className="flex items-center gap-2 text-lg font-bold text-slate-800 dark:text-slate-100">
        <Sun size={20} className="text-amber-500" /> {greetingFor(new Date(now).getHours())}{name ? `, ${name.split(' ')[0]}` : ''}
      </h2>
      <p className="text-sm text-slate-600 dark:text-slate-300">
        {stats.mine.length === 0 ? 'No tienes órdenes abiertas asignadas. ¡Buen trabajo!' : 'Esto es lo que tienes pendiente hoy.'}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map(({ label, value, to, icon: Icon, tone }) => (
          <Link
            key={label}
            to={to}
            className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 transition-colors hover:border-emerald-300 hover:bg-emerald-50/50 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-emerald-700"
          >
            <Icon size={22} className={tone} aria-hidden />
            <span>
              <span className="block text-2xl font-black leading-none text-slate-900 dark:text-slate-100">{value}</span>
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{label}</span>
            </span>
          </Link>
        ))}
      </div>
      {next && (
        <Link
          to={`/dashboard?tab=mine&wo=${next.id}`}
          className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-slate-900 px-4 py-3 text-white transition-colors hover:bg-slate-800 dark:bg-emerald-700 dark:hover:bg-emerald-600"
        >
          <span className="min-w-0">
            <span className="block text-[11px] font-bold uppercase tracking-wide text-emerald-300 dark:text-emerald-100">Siguiente sugerida</span>
            <span className="block truncate text-sm font-semibold">
              {formatWorkOrderFolio(next.folio)} · {next.title}
            </span>
            <span className="block text-xs text-slate-300 dark:text-emerald-100/80">
              {next.status === 'EN_PROCESO' ? 'En proceso' : next.priority === 'URGENTE' ? 'Urgente' : 'Pendiente'}
              {next.due_date ? ` · fecha límite ${formatDate(next.due_date)}` : ''}
            </span>
          </span>
          <ArrowRight size={20} className="shrink-0" aria-hidden />
        </Link>
      )}
      {myList.length > 0 && (
        <div className="mt-3">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Mis órdenes abiertas</h3>
            <Link to="/dashboard?tab=mine" className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400">Ver todas</Link>
          </div>
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
            {myList.map((wo) => (
              <li key={wo.id}>
                <Link to={`/dashboard?tab=mine&wo=${wo.id}`} className="flex items-center gap-2 px-3 py-2 text-sm transition-colors hover:bg-emerald-50/60 dark:hover:bg-emerald-950/30">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${wo.priority === 'URGENTE' ? 'bg-rose-500' : wo.priority === 'NORMAL' ? 'bg-amber-500' : 'bg-emerald-500'}`} aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-slate-800 dark:text-slate-100">{`${formatWorkOrderFolio(wo.folio)} · ${wo.title}`}</span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${STATUS_BADGE[wo.status] ?? STATUS_BADGE.PENDIENTE}`}>{STATUS_LABEL[wo.status] ?? wo.status}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
