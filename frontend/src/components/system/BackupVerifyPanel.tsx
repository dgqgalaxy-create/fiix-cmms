import { useCallback, useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import { CheckCircle2, FlaskConical, HardDriveUpload, XCircle } from 'lucide-react';
import axios from '../../api/axios';
import type { BackupHealth } from '../../api/system';
import { formatDateTime } from '../../utils/dateUtils';

type Health = BackupHealth & { backupDir?: string; mirrorDir?: string | null };

/**
 * Copia fuera del servidor y prueba de restauración, dentro de «Respaldo del servidor»
 * (Opciones de Desarrollador). Usa la contraseña de desarrollador ya ingresada.
 */
export function BackupVerifyPanel({ password, disabled }: { password: string; disabled?: boolean }) {
  const [health, setHealth] = useState<Health | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await axios.get<Health>('/dev/backups/health', { headers: { 'x-dev-password': password } });
      setHealth(data);
    } catch {
      /* el panel es informativo: si falla, solo no se muestra el estado */
    }
  }, [password]);

  useEffect(() => {
    const id = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(id);
  }, [load]);

  const verify = async () => {
    setVerifying(true);
    setError(null);
    try {
      const { data } = await axios.post<{ health: Health }>(
        '/dev/backups/verify',
        {},
        { headers: { 'x-dev-password': password }, timeout: 30 * 60 * 1000 }
      );
      setHealth((prev) => ({ ...(data.health as Health), backupDir: prev?.backupDir, mirrorDir: prev?.mirrorDir }));
    } catch (err) {
      setError(isAxiosError(err) ? err.response?.data?.message || err.message : 'No se pudo probar la restauración.');
    } finally {
      setVerifying(false);
    }
  };

  const mirror = health?.status.last_mirror;
  const lastVerify = health?.status.last_verify;

  return (
    <div className="mt-4 space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/40">
      <div className="flex items-start gap-3">
        <HardDriveUpload size={18} className="mt-0.5 shrink-0 text-slate-500" />
        <div className="min-w-0 text-sm">
          <p className="font-bold text-slate-800 dark:text-slate-100">Copia fuera del servidor</p>
          {!health ? (
            <p className="text-slate-500 dark:text-slate-400">Cargando…</p>
          ) : !health.mirror_configured ? (
            <p className="text-amber-700 dark:text-amber-300">
              No configurada. Monta un NAS, disco USB o carpeta de red en el servidor y define{' '}
              <code className="rounded bg-white px-1 dark:bg-slate-900">BACKUP_MIRROR_HOST_DIR</code> en el{' '}
              <code className="rounded bg-white px-1 dark:bg-slate-900">.env</code>; cada respaldo se copiará ahí.
            </p>
          ) : mirror ? (
            <p className={mirror.success ? 'text-slate-600 dark:text-slate-300' : 'text-red-600 dark:text-red-400'}>
              {mirror.success ? 'Última copia' : 'Falló la copia'} el {formatDateTime(mirror.at)} · {mirror.message}
              {mirror.same_disk && ' · ⚠️ está en el mismo disco que los respaldos.'}
            </p>
          ) : (
            <p className="text-slate-600 dark:text-slate-300">Configurada; se copiará con el próximo respaldo.</p>
          )}
        </div>
      </div>

      <div className="flex items-start gap-3">
        <FlaskConical size={18} className="mt-0.5 shrink-0 text-slate-500" />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-bold text-slate-800 dark:text-slate-100">Prueba de restauración</p>
          <p className="text-slate-500 dark:text-slate-400">
            Carga el respaldo más reciente en una base temporal, comprueba que tiene datos y la borra. No toca la base en
            uso. Corre sola los domingos 3:30 a. m.
          </p>
          {lastVerify && (
            <p
              className={`mt-1.5 flex items-start gap-1.5 font-semibold ${
                lastVerify.success ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600 dark:text-red-400'
              }`}
            >
              {lastVerify.success ? <CheckCircle2 size={15} className="mt-0.5 shrink-0" /> : <XCircle size={15} className="mt-0.5 shrink-0" />}
              <span>
                {formatDateTime(lastVerify.at)} · {lastVerify.message}
              </span>
            </p>
          )}
          {error && <p className="mt-1.5 font-semibold text-red-600 dark:text-red-400">{error}</p>}
          <button
            type="button"
            onClick={() => void verify()}
            disabled={disabled || verifying}
            className="mt-2.5 inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FlaskConical size={15} className={verifying ? 'animate-pulse' : ''} />
            {verifying ? 'Probando restauración… (puede tardar unos minutos)' : 'Probar restauración ahora'}
          </button>
        </div>
      </div>
    </div>
  );
}
