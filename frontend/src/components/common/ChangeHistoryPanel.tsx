import { useEffect, useState } from 'react';
import { History, Loader2 } from 'lucide-react';
import { getChangeHistory, type HistoryEntry } from '../../api/history';
import { formatDateTime } from '../../utils/dateUtils';
import { apiErrorText } from '../../utils/apiError';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T/;

/** Valor legible: vacío, sí/no, fechas y números. */
function showValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Sí' : 'No';
  if (typeof v === 'string' && ISO_DATE.test(v)) return formatDateTime(v);
  if (typeof v === 'string' && v.startsWith('/uploads/')) return 'archivo';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/**
 * Historial de cambios de un repuesto o activo (M-10): quién cambió qué y cuándo,
 * con los valores anteriores y nuevos de cada campo.
 */
export function ChangeHistoryPanel({ kind, id }: { kind: 'item' | 'asset'; id: string }) {
  // Resultado guardado con la ficha a la que pertenece: al cambiar de ficha se ve «Cargando».
  const key = `${kind}:${id}`;
  const [loaded, setLoaded] = useState<{ key: string; entries: HistoryEntry[] | null; error: string | null } | null>(null);
  const entries = loaded?.key === key ? loaded.entries : null;
  const error = loaded?.key === key ? loaded.error : null;

  useEffect(() => {
    let alive = true;
    getChangeHistory(kind, id)
      .then((list) => alive && setLoaded({ key: `${kind}:${id}`, entries: list, error: null }))
      .catch((e) => alive && setLoaded({ key: `${kind}:${id}`, entries: null, error: apiErrorText(e, 'No se pudo leer el historial.') }));
    return () => {
      alive = false;
    };
  }, [kind, id]);

  if (error) return <p className="py-6 text-center text-sm text-red-600 dark:text-red-400">{error}</p>;
  if (!entries) {
    return (
      <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-400">
        <Loader2 size={16} className="animate-spin" /> Cargando cambios…
      </div>
    );
  }
  if (entries.length === 0) {
    return (
      <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
        <History className="mx-auto mb-2 text-slate-300 dark:text-slate-600" size={28} />
        Sin cambios registrados todavía.
      </div>
    );
  }

  return (
    <ol className="space-y-3">
      {entries.map((e) => (
        <li key={e.id} className="rounded-xl border border-slate-100 bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{e.summary}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {formatDateTime(e.created_at)}
              {' · '}
              {e.user_name ?? 'Sistema'}
            </p>
          </div>
          {e.changes.length > 0 && (
            <ul className="mt-2 space-y-1 text-xs">
              {e.changes.map((c, i) => (
                <li key={i} className="flex flex-wrap gap-x-1.5 text-slate-600 dark:text-slate-300">
                  <span className="font-semibold">
                    <span className="inline-block first-letter:uppercase">{c.campo}</span>:
                  </span>
                  <span className="text-slate-400 line-through decoration-slate-300 dark:decoration-slate-600">{showValue(c.antes)}</span>
                  <span aria-hidden>→</span>
                  <span className="font-medium text-slate-800 dark:text-slate-100">{showValue(c.despues)}</span>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}
