import { useEffect, useState, type ReactNode } from 'react';
import { Bug, CheckCircle2, ChevronDown, ChevronRight, Globe, RefreshCw, RotateCcw, Search, Server } from 'lucide-react';
import { isAxiosError } from 'axios';
import { formatDateTime } from '../../utils/dateUtils';
import { getErrorEvents, setErrorResolved, resolveAllErrors, type ErrorEventRow, type ErrorEventsPage } from '../../api/system';

type StatusFilter = 'open' | 'resolved' | 'all';

const STATUS_LABEL: Record<StatusFilter, string> = { open: 'Abiertos', resolved: 'Resueltos', all: 'Todos' };

const KIND_LABEL: Record<string, string> = {
  exception: 'Excepción',
  http_500: 'Respuesta de error',
  unhandled_rejection: 'Promesa sin manejar',
  uncaught_exception: 'Excepción no capturada',
  window_error: 'Error en la página',
  react_render: 'Pantalla que no cargó',
};

/**
 * Configuración → Errores del sistema (solo Administrador). Los errores del servidor y de los
 * navegadores se agrupan: el mismo fallo repetido es una fila con su contador. Al aparecer uno
 * nuevo llega un aviso a la campana. Marcarlo «resuelto» lo saca de la lista; si vuelve a
 * ocurrir, se reabre solo y avisa de nuevo.
 */
export function ErrorEventsPanel() {
  const [status, setStatus] = useState<StatusFilter>('open');
  const [source, setSource] = useState<'' | 'server' | 'client'>('');
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ErrorEventsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [confirmAll, setConfirmAll] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      getErrorEvents({ status, source, q: appliedQuery, page })
        .then((res) => {
          if (cancelled) return;
          setData(res);
          setError(null);
        })
        .catch(() => { if (!cancelled) setError('No se pudo cargar la lista de errores.'); })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [status, source, appliedQuery, page, reloadTick]);

  const toggleResolved = async (row: ErrorEventRow) => {
    try {
      await setErrorResolved(row.id, !row.resolved);
      setReloadTick((n) => n + 1);
    } catch (err) {
      setError(isAxiosError(err) ? err.response?.data?.error || err.message : 'No se pudo actualizar.');
    }
  };

  const resolveAll = async () => {
    try {
      await resolveAllErrors();
      setConfirmAll(false);
      setReloadTick((n) => n + 1);
    } catch {
      setError('No se pudieron marcar como resueltos.');
    }
  };

  const summary = data?.summary;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-col gap-1 border-b border-slate-100 bg-slate-50 p-6 dark:border-slate-800 dark:bg-slate-950">
        <h2 className="flex items-center gap-2 text-lg font-bold text-slate-800 dark:text-slate-200">
          <Bug size={20} className="text-emerald-600 dark:text-emerald-400" /> Errores del sistema
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Fallos del servidor y de la app en los navegadores, registrados automáticamente. El mismo error repetido se agrupa
          en una sola fila. Cuando aparece uno nuevo recibes un aviso. Márcalo como resuelto al corregirlo: si vuelve a
          ocurrir se reabre solo.
        </p>
      </div>

      <div className="space-y-5 p-6">
        {summary && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat label="Abiertos" value={summary.open} tone={summary.open ? 'warn' : 'ok'} />
            <Stat label="Ocurrieron en 24 h" value={summary.last24h} />
            <Stat label="Nuevos en 24 h" value={summary.newLast24h} tone={summary.newLast24h ? 'warn' : undefined} />
          </div>
        )}

        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(STATUS_LABEL) as StatusFilter[]).map((s) => (
              <Chip key={s} active={status === s} onClick={() => { setStatus(s); setPage(1); }}>
                {STATUS_LABEL[s]}
              </Chip>
            ))}
            <span className="mx-1 w-px bg-slate-200 dark:bg-slate-700" aria-hidden />
            <Chip active={source === ''} onClick={() => { setSource(''); setPage(1); }}>Todo</Chip>
            <Chip active={source === 'server'} onClick={() => { setSource('server'); setPage(1); }}>
              <Server size={13} /> Servidor
            </Chip>
            <Chip active={source === 'client'} onClick={() => { setSource('client'); setPage(1); }}>
              <Globe size={13} /> Navegador
            </Chip>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <form onSubmit={(e) => { e.preventDefault(); setAppliedQuery(query.trim()); setPage(1); }} className="flex items-center gap-1">
              <div className="relative">
                <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Mensaje o ruta"
                  aria-label="Buscar por mensaje o ruta"
                  className="w-44 rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <button type="submit" className="rounded-lg bg-slate-100 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200">
                Buscar
              </button>
            </form>
            {status === 'open' && (summary?.open ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => setConfirmAll(true)}
                className="rounded-lg px-3 py-1.5 text-sm font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
              >
                Resolver todos
              </button>
            )}
            <button
              type="button"
              onClick={() => setReloadTick((n) => n + 1)}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Actualizar"
              aria-label="Actualizar"
            >
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {confirmAll && (
          <div className="flex flex-col gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-100">
            <span>¿Marcar los {summary?.open} errores abiertos como resueltos? Los que vuelvan a ocurrir se reabrirán solos.</span>
            <div className="flex gap-2">
              <button type="button" onClick={() => setConfirmAll(false)} className="rounded-lg px-3 py-1.5 font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-900/40">
                Cancelar
              </button>
              <button type="button" onClick={() => void resolveAll()} className="rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white hover:bg-emerald-500">
                Sí, resolver
              </button>
            </div>
          </div>
        )}
        {error && (
          <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">{error}</p>
        )}

        {data && data.errors.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-200 py-10 text-center dark:border-slate-700">
            <CheckCircle2 size={28} className="text-emerald-500" />
            <p className="font-semibold text-slate-700 dark:text-slate-200">
              {status === 'open' ? 'Sin errores abiertos' : 'No hay errores con estos filtros'}
            </p>
            <p className="text-sm text-slate-500 dark:text-slate-400">Cuando ocurra un fallo aparecerá aquí y te llegará un aviso.</p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {data?.errors.map((row) => (
              <ErrorRow
                key={row.id}
                row={row}
                open={expanded === row.id}
                onToggle={() => setExpanded((cur) => (cur === row.id ? null : row.id))}
                onResolve={() => void toggleResolved(row)}
              />
            ))}
          </ul>
        )}

        {data && data.total > data.pageSize && (
          <div className="flex items-center justify-between text-sm text-slate-600 dark:text-slate-300">
            <span>{data.total} errores · página {page} de {totalPages}</span>
            <div className="flex gap-2">
              <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-lg bg-slate-100 px-3 py-1.5 font-semibold disabled:opacity-40 dark:bg-slate-800">
                Anterior
              </button>
              <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="rounded-lg bg-slate-100 px-3 py-1.5 font-semibold disabled:opacity-40 dark:bg-slate-800">
                Siguiente
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${
        active
          ? 'bg-emerald-600 text-white'
          : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
      }`}
    >
      {children}
    </button>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'warn' | 'ok' }) {
  const box =
    tone === 'warn'
      ? 'border-amber-200 bg-amber-50 dark:border-amber-900/60 dark:bg-amber-950/30'
      : tone === 'ok'
        ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-900/60 dark:bg-emerald-950/30'
        : 'border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950';
  return (
    <div className={`rounded-xl border p-3 ${box}`}>
      <p className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-black text-slate-900 dark:text-slate-100">{value}</p>
    </div>
  );
}

function ErrorRow({ row, open, onToggle, onResolve }: { row: ErrorEventRow; open: boolean; onToggle: () => void; onResolve: () => void }) {
  return (
    <li className={row.resolved ? 'opacity-70' : ''}>
      <div className="flex items-start gap-3 p-3">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={open ? 'Ocultar detalle' : 'Ver detalle'}
          className="mt-0.5 rounded p-0.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </button>
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-semibold text-slate-800 dark:text-slate-100">{row.message}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              {row.source === 'server' ? <Server size={12} /> : <Globe size={12} />}
              {row.source === 'server' ? 'Servidor' : 'Navegador'} · {KIND_LABEL[row.kind] ?? row.kind}
            </span>
            {row.path && <span className="font-mono">{row.method ? `${row.method} ` : ''}{row.path}</span>}
            <span>· última vez {formatDateTime(row.last_seen)}</span>
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-lg font-black text-slate-900 dark:text-slate-100" title="Veces que ocurrió">×{row.count}</p>
          {row.users_affected > 0 && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {row.users_affected} usuario{row.users_affected === 1 ? '' : 's'}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onResolve}
          className={`shrink-0 inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold ${
            row.resolved
              ? 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300'
          }`}
        >
          {row.resolved ? <><RotateCcw size={13} /> Reabrir</> : <><CheckCircle2 size={13} /> Marcar resuelto</>}
        </button>
      </div>
      {open && (
        <div className="space-y-2 border-t border-slate-100 bg-slate-50 px-4 py-3 text-xs dark:border-slate-800 dark:bg-slate-950">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
            <Detail label="Primera vez">{formatDateTime(row.first_seen)}</Detail>
            <Detail label="Versión">{row.release ?? '—'}</Detail>
            <Detail label="Último usuario">{row.last_user_name ?? '—'}</Detail>
            <Detail label="Código HTTP">{row.status ?? '—'}</Detail>
            {row.user_agent && <Detail label="Navegador">{row.user_agent}</Detail>}
          </dl>
          {row.stack ? (
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-900 p-3 font-mono text-[11px] text-red-300">{row.stack}</pre>
          ) : (
            <p className="text-slate-500">Sin pila de llamadas (el servidor respondió con error sin una excepción).</p>
          )}
        </div>
      )}
    </li>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="shrink-0 font-bold text-slate-500 dark:text-slate-400">{label}:</dt>
      <dd className="min-w-0 break-words text-slate-700 dark:text-slate-200">{children}</dd>
    </div>
  );
}
