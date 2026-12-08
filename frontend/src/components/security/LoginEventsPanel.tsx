import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, LogOut, RefreshCw, Search, ShieldCheck, Users, XCircle } from 'lucide-react';
import { isAxiosError } from 'axios';
import { formatDateTime } from '../../utils/dateUtils';
import {
  getLoginEvents,
  revokeUserSessions,
  LOGIN_EVENT_LABEL,
  type AdminLoginEvent,
  type LoginEventsPage,
} from '../../api/security';

const RANGES = [
  { days: 1, label: 'Hoy y ayer' },
  { days: 7, label: '7 días' },
  { days: 30, label: '30 días' },
  { days: 180, label: '6 meses' },
];

/**
 * Configuración → Inicios de sesión (solo Administrador): quién entró, desde qué dispositivo
 * y los intentos fallidos. Permite cerrar todas las sesiones de una persona.
 */
export function LoginEventsPanel() {
  const [days, setDays] = useState(7);
  const [onlyFailed, setOnlyFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<LoginEventsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmUser, setConfirmUser] = useState<{ id: string; name: string } | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      getLoginEvents({ days, page, onlyFailed, q: appliedQuery })
        .then((res) => {
          if (cancelled) return;
          setData(res);
          setError(null);
        })
        .catch(() => { if (!cancelled) setError('No se pudo cargar la bitácora de inicios de sesión.'); })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [days, page, onlyFailed, appliedQuery, reloadTick]);

  const revoke = async () => {
    if (!confirmUser) return;
    try {
      setNotice(await revokeUserSessions(confirmUser.id));
      setReloadTick((n) => n + 1);
    } catch (err) {
      setError(isAxiosError(err) ? err.response?.data?.error || err.message : 'No se pudieron cerrar las sesiones.');
    } finally {
      setConfirmUser(null);
    }
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const summary = data?.summary;

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-col gap-1 border-b border-slate-100 bg-slate-50 p-6 dark:border-slate-800 dark:bg-slate-950">
        <h2 className="flex items-center gap-2 text-lg font-bold text-slate-800 dark:text-slate-200">
          <ShieldCheck size={20} className="text-emerald-600 dark:text-emerald-400" /> Inicios de sesión
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Quién entró al sistema, desde qué dispositivo y los intentos fallidos. Se conservan 6 meses. Si una cuenta acumula 5
          intentos fallidos en 15 minutos, recibes un aviso.
        </p>
      </div>

      <div className="space-y-5 p-6">
        {summary && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <SummaryCard icon={<CheckCircle2 size={18} className="text-emerald-500" />} label="Inicios de sesión" value={summary.logins} />
            <SummaryCard icon={<Users size={18} className="text-sky-500" />} label="Personas distintas" value={summary.activeUsers} />
            <SummaryCard
              icon={<XCircle size={18} className={summary.failed ? 'text-red-500' : 'text-slate-400'} />}
              label="Intentos fallidos"
              value={summary.failed}
              tone={summary.failed ? 'warn' : undefined}
            />
          </div>
        )}

        {summary && summary.topFailed.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100">
            <p className="mb-1 flex items-center gap-1.5 font-bold"><AlertTriangle size={15} /> Cuentas con más intentos fallidos</p>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {summary.topFailed.map((t) => (
                <li key={t.userId ?? t.name}>
                  {t.name}: <span className="font-bold">{t.count}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Periodo">
            {RANGES.map((r) => (
              <button
                key={r.days}
                type="button"
                onClick={() => { setDays(r.days); setPage(1); }}
                aria-pressed={days === r.days}
                className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${
                  days === r.days
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={onlyFailed}
                onChange={(e) => { setOnlyFailed(e.target.checked); setPage(1); }}
                className="h-4 w-4 rounded border-slate-300 text-emerald-600"
              />
              Solo fallidos
            </label>
            <form
              onSubmit={(e) => { e.preventDefault(); setAppliedQuery(query.trim()); setPage(1); }}
              className="flex items-center gap-1"
            >
              <div className="relative">
                <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Nombre, correo o IP"
                  aria-label="Buscar por nombre, correo o IP"
                  className="w-48 rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <button type="submit" className="rounded-lg bg-slate-100 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200">
                Buscar
              </button>
            </form>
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

        {notice && (
          <p className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
            <CheckCircle2 size={16} /> {notice}
          </p>
        )}
        {error && (
          <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">{error}</p>
        )}

        {confirmUser && (
          <div className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900 sm:flex-row sm:items-center sm:justify-between dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-100">
            <span>
              ¿Cerrar todas las sesiones de <b>{confirmUser.name}</b>? Tendrá que volver a escribir su contraseña en todos sus dispositivos.
            </span>
            <div className="flex gap-2">
              <button type="button" onClick={() => setConfirmUser(null)} className="rounded-lg px-3 py-1.5 font-semibold hover:bg-red-100 dark:hover:bg-red-900/40">
                Cancelar
              </button>
              <button type="button" onClick={() => void revoke()} className="rounded-lg bg-red-600 px-3 py-1.5 font-bold text-white hover:bg-red-500">
                Cerrar sesiones
              </button>
            </div>
          </div>
        )}

        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-slate-50 text-left text-xs font-bold uppercase tracking-wide text-slate-500 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-3 py-2">Fecha</th>
                <th className="px-3 py-2">Persona</th>
                <th className="px-3 py-2">Resultado</th>
                <th className="px-3 py-2">Dispositivo</th>
                <th className="px-3 py-2">IP</th>
                <th className="px-3 py-2 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data && data.events.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-slate-500">
                    No hay registros con estos filtros.
                  </td>
                </tr>
              )}
              {data?.events.map((e) => <EventRow key={e.id} e={e} onRevoke={setConfirmUser} />)}
            </tbody>
          </table>
        </div>

        {data && data.total > data.pageSize && (
          <div className="flex items-center justify-between text-sm text-slate-600 dark:text-slate-300">
            <span>
              {data.total} registros · página {page} de {totalPages}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="rounded-lg bg-slate-100 px-3 py-1.5 font-semibold disabled:opacity-40 dark:bg-slate-800"
              >
                Anterior
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg bg-slate-100 px-3 py-1.5 font-semibold disabled:opacity-40 dark:bg-slate-800"
              >
                Siguiente
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SummaryCard({ icon, label, value, tone }: { icon: ReactNode; label: string; value: number; tone?: 'warn' }) {
  return (
    <div
      className={`rounded-xl border p-3 ${
        tone === 'warn'
          ? 'border-red-200 bg-red-50 dark:border-red-900/60 dark:bg-red-950/30'
          : 'border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950'
      }`}
    >
      <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
        {icon} {label}
      </p>
      <p className="mt-1 text-2xl font-black text-slate-900 dark:text-slate-100">{value}</p>
    </div>
  );
}

function EventRow({ e, onRevoke }: { e: AdminLoginEvent; onRevoke: (u: { id: string; name: string }) => void }) {
  return (
    <tr className={e.success ? '' : 'bg-red-50/50 dark:bg-red-950/20'}>
      <td className="whitespace-nowrap px-3 py-2 text-slate-600 dark:text-slate-300">{formatDateTime(e.created_at)}</td>
      <td className="px-3 py-2">
        {e.user ? (
          <>
            <p className="font-semibold text-slate-800 dark:text-slate-100">{e.user.name}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{e.user.email}</p>
          </>
        ) : (
          <p className="text-slate-500 dark:text-slate-400" title="El correo escrito no corresponde a ninguna cuenta">
            {e.identifier || '—'}
          </p>
        )}
      </td>
      <td className="px-3 py-2">
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${
            e.success
              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200'
              : 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200'
          }`}
        >
          {e.success ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
          {LOGIN_EVENT_LABEL[e.event] ?? e.event}
        </span>
      </td>
      <td className="px-3 py-2 text-slate-600 dark:text-slate-300" title={e.user_agent ?? undefined}>{e.device}</td>
      <td className="px-3 py-2 font-mono text-xs text-slate-500 dark:text-slate-400">{e.ip ?? '—'}</td>
      <td className="px-3 py-2 text-right">
        {e.user && e.user.is_active && (
          <button
            type="button"
            onClick={() => onRevoke({ id: e.user!.id, name: e.user!.name })}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
            title="Cerrar todas las sesiones de esta persona"
          >
            <LogOut size={13} /> Cerrar sesiones
          </button>
        )}
      </td>
    </tr>
  );
}
