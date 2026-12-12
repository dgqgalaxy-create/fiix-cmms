import { useState } from 'react';
import { CheckCircle2, Download, Loader2, RefreshCw, AlertTriangle } from 'lucide-react';
import api from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import { APP_VERSION } from '../../version';

type VersionStatus = {
  deployed: string;
  github: string | null;
  updateAvailable: boolean;
  error?: string;
  updating?: { version: string } | null;
};

/** Pide al aviso de actualización que vuelva a consultar y se muestre aunque se haya cerrado. */
export const VERSION_CHECKED_EVENT = 'manvik:version-checked';
/** Pide abrir la ventana de actualización (la monta el aviso de actualización). */
export const OPEN_SYSTEM_UPDATE_EVENT = 'manvik:open-system-update';

/**
 * «Buscar actualizaciones» dentro de Info y Manual: consulta GitHub en ese momento, para no
 * depender del aviso de abajo a la derecha (que se puede cerrar).
 */
export function UpdateCheckPanel({ onOpenUpdate }: { onOpenUpdate: () => void }) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMINISTRADOR';
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState<VersionStatus | null>(null);
  const [failed, setFailed] = useState(false);

  const check = async () => {
    setChecking(true);
    setFailed(false);
    try {
      const { data } = await api.get<VersionStatus>('/version/status', { params: { refresh: '1' } });
      setStatus(data);
      if (data.updateAvailable) window.dispatchEvent(new Event(VERSION_CHECKED_EVENT));
    } catch {
      setFailed(true);
    } finally {
      setChecking(false);
    }
  };

  const installed = status?.deployed || APP_VERSION;

  return (
    <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-bold text-slate-800 dark:text-slate-100">Actualizaciones</p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Versión instalada: v{installed}</p>
        </div>
        <button
          type="button"
          className="ui-btn-secondary inline-flex items-center gap-1.5 text-xs"
          onClick={() => void check()}
          disabled={checking}
        >
          {checking ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
          Buscar actualizaciones
        </button>
      </div>

      {failed && (
        <p className="mt-3 flex items-start gap-1.5 text-xs text-rose-600 dark:text-rose-400">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          No se pudo consultar el servidor. Inténtalo de nuevo.
        </p>
      )}

      {status && status.updating && (
        <p className="mt-3 text-xs font-semibold text-indigo-600 dark:text-indigo-300">
          Ya hay una actualización en curso a la v{status.updating.version}.
        </p>
      )}

      {status && !status.updating && status.updateAvailable && status.github && (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/40">
          <p className="text-sm font-bold text-amber-800 dark:text-amber-200">Hay una versión nueva: v{status.github}</p>
          {isAdmin ? (
            <button
              type="button"
              onClick={onOpenUpdate}
              className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700"
            >
              <Download size={14} />
              Ver novedades y actualizar
            </button>
          ) : (
            <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">El administrador la instalará pronto.</p>
          )}
        </div>
      )}

      {status && !status.updating && !status.updateAvailable && status.github && (
        <p className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 size={14} />
          Tienes la versión más reciente.
        </p>
      )}

      {status && !status.github && (
        <p className="mt-3 flex items-start gap-1.5 text-xs text-rose-600 dark:text-rose-400">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          No se pudo consultar GitHub: {status.error || 'sin detalle'}
        </p>
      )}
    </div>
  );
}
