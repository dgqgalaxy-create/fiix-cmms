import { useEffect, useState } from 'react';
import { Check, ListChecks, Loader2, MinusCircle } from 'lucide-react';
import { getWorkOrderTasks, updateWorkOrderTask, type WorkOrderTask, type WorkOrderTaskStatus } from '../../api/woTasks';
import { asApiError } from '../../utils/apiError';
import { formatDateTime } from '../../utils/dateUtils';

/**
 * Pasos de la orden (copiados del plan preventivo). Cada paso se marca Hecho o
 * No aplica; la orden no se puede finalizar con pasos pendientes. Si la orden no
 * tiene pasos, la sección no se muestra.
 */
export function WorkOrderTasksSection({ workOrderId, isOpen, canWrite }: { workOrderId: string; isOpen: boolean; canWrite: boolean }) {
  const [tasks, setTasks] = useState<WorkOrderTask[] | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    getWorkOrderTasks(workOrderId)
      .then((list) => { if (!cancelled) setTasks(list); })
      .catch(() => { if (!cancelled) setTasks([]); });
    return () => { cancelled = true; };
  }, [workOrderId, isOpen]);

  if (!tasks || tasks.length === 0) return null;

  const done = tasks.filter((task) => task.status !== 'PENDIENTE').length;
  const pct = Math.round((done / tasks.length) * 100);

  const setStatus = async (task: WorkOrderTask, status: WorkOrderTaskStatus) => {
    if (!canWrite || savingId) return;
    setSavingId(task.id);
    setError(null);
    const previous = tasks;
    setTasks(tasks.map((item) => (item.id === task.id ? { ...item, status } : item)));
    try {
      const updated = await updateWorkOrderTask(workOrderId, task.id, status);
      setTasks((current) => (current ?? []).map((item) => (item.id === task.id ? updated : item)));
    } catch (caught) {
      setTasks(previous);
      setError(asApiError(caught).response?.data?.error || 'No se pudo guardar el paso.');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <section aria-labelledby={`wo-tasks-${workOrderId}`} className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/20">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 id={`wo-tasks-${workOrderId}`} className="flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
          <ListChecks size={16} className="text-emerald-600" aria-hidden />
          Pasos del preventivo
        </h3>
        <span className={`text-xs font-bold tabular-nums ${done === tasks.length ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-600 dark:text-slate-300'}`}>
          {`${done} de ${tasks.length}`}
        </span>
      </div>
      <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700" aria-hidden>
        <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
      </div>
      <ol className="space-y-1.5">
        {tasks.map((task, index) => {
          const isDone = task.status === 'HECHO';
          const isNa = task.status === 'NO_APLICA';
          const who = task.done_by?.name && task.done_at ? `${task.done_by.name} · ${formatDateTime(task.done_at)}` : undefined;
          return (
            <li key={task.id} className="flex items-start gap-2 rounded-xl border border-slate-200 bg-white px-2.5 py-2 dark:border-slate-700 dark:bg-slate-900">
              <button
                type="button"
                role="checkbox"
                aria-checked={isDone}
                aria-label={`Marcar «${task.text}» como hecho`}
                disabled={!canWrite || savingId === task.id}
                onClick={() => void setStatus(task, isDone ? 'PENDIENTE' : 'HECHO')}
                className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 transition-colors disabled:cursor-not-allowed ${
                  isDone ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 bg-white text-transparent hover:border-emerald-500 dark:border-slate-600 dark:bg-slate-900'
                } ${!canWrite ? 'opacity-70' : ''}`}
              >
                {savingId === task.id ? <Loader2 size={14} className="animate-spin text-slate-400" /> : <Check size={16} strokeWidth={3} />}
              </button>
              <div className="min-w-0 flex-1">
                <p className={`text-sm leading-snug ${isDone ? 'text-slate-500 line-through dark:text-slate-400' : isNa ? 'text-slate-400 dark:text-slate-500' : 'text-slate-800 dark:text-slate-100'}`}>
                  <span className="mr-1 font-semibold tabular-nums text-slate-400">{index + 1}.</span>
                  {task.text}
                </p>
                {who && (
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{isNa ? `No aplica · ${who}` : who}</p>
                )}
              </div>
              {(canWrite || isNa) && !isDone && (
                <button
                  type="button"
                  disabled={!canWrite || savingId === task.id}
                  onClick={() => void setStatus(task, isNa ? 'PENDIENTE' : 'NO_APLICA')}
                  title={isNa ? 'Volver a pendiente' : 'Marcar como No aplica'}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed ${
                    isNa ? 'border-slate-400 bg-slate-100 text-slate-700 dark:border-slate-500 dark:bg-slate-800 dark:text-slate-200' : 'border-slate-200 text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800'
                  }`}
                >
                  <MinusCircle size={12} aria-hidden />
                  N/A
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {error && <p className="mt-2 text-xs font-semibold text-rose-600 dark:text-rose-400">{error}</p>}
      {done < tasks.length && canWrite && (
        <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">Para finalizar la orden, marca cada paso como hecho o «N/A».</p>
      )}
    </section>
  );
}
