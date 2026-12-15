import { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, LogOut, MonitorSmartphone, XCircle } from 'lucide-react';
import { isAxiosError } from 'axios';
import { Modal } from '../ui/Modal';
import { formatDateTime } from '../../utils/dateUtils';
import { getMyLogins, logoutOtherDevices, LOGIN_EVENT_LABEL, type MyLoginEvent } from '../../api/security';
import { TwoFactorSection } from './TwoFactorSection';

/**
 * «Mis sesiones»: últimos accesos de la propia cuenta y botón para cerrar la sesión en los
 * demás dispositivos (p. ej. si se perdió un teléfono o se usó una computadora prestada).
 */
export function MySessionsModal({ onClose }: { onClose: () => void }) {
  const [events, setEvents] = useState<MyLoginEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const load = async () => {
    try {
      setEvents(await getMyLogins());
      setError(null);
    } catch {
      setError('No se pudo cargar tu historial de accesos.');
    }
  };

  useEffect(() => {
    let cancelled = false;
    getMyLogins()
      .then((rows) => { if (!cancelled) setEvents(rows); })
      .catch(() => { if (!cancelled) setError('No se pudo cargar tu historial de accesos.'); });
    return () => { cancelled = true; };
  }, []);

  const closeOthers = async () => {
    setBusy(true);
    setError(null);
    try {
      setDone(await logoutOtherDevices());
      setConfirming(false);
      await load();
    } catch (err) {
      setError(isAxiosError(err) ? err.response?.data?.error || err.message : 'No se pudo cerrar las otras sesiones.');
    } finally {
      setBusy(false);
    }
  };

  const failedRecent = (events ?? []).filter((e) => !e.success).length;

  return (
    <Modal
      isOpen
      onClose={onClose}
      size="md"
      title="Mis sesiones"
      description="Tus accesos más recientes. Si ves uno que no reconoces, cierra las demás sesiones y cambia tu contraseña."
      icon={<KeyRound size={22} className="text-emerald-600 dark:text-emerald-400" />}
      footer={
        confirming ? (
          <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
            <span className="text-sm text-slate-600 dark:text-slate-300">Se cerrará en todos tus otros dispositivos. ¿Continuar?</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                No
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void closeOthers()}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-500 disabled:opacity-60"
              >
                {busy ? 'Cerrando…' : 'Sí, cerrarlas'}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
          >
            <LogOut size={15} /> Cerrar sesión en los demás dispositivos
          </button>
        )
      }
    >
      <TwoFactorSection />
      {done && (
        <p className="mb-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 size={16} /> {done} Este dispositivo sigue dentro.
        </p>
      )}
      {error && (
        <p className="mb-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">{error}</p>
      )}
      {failedRecent > 0 && (
        <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100">
          Hay {failedRecent} intento{failedRecent === 1 ? '' : 's'} fallido{failedRecent === 1 ? '' : 's'} en tu historial reciente.
        </p>
      )}
      {events === null && !error ? (
        <p className="py-6 text-center text-sm text-slate-500">Cargando…</p>
      ) : events && events.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500">Aún no hay accesos registrados.</p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {(events ?? []).map((e) => (
            <li key={e.id} className="flex items-start gap-3 py-2.5">
              {e.success ? (
                <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-500" aria-label="Correcto" />
              ) : (
                <XCircle size={18} className="mt-0.5 shrink-0 text-red-500" aria-label="Fallido" />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{LOGIN_EVENT_LABEL[e.event] ?? e.event}</p>
                <p className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1"><MonitorSmartphone size={12} /> {e.device}</span>
                  {e.ip && <span>· {e.ip}</span>}
                </p>
              </div>
              <time className="shrink-0 text-xs text-slate-500 dark:text-slate-400">{formatDateTime(e.created_at)}</time>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
