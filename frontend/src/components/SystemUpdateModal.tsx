import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { AlertTriangle, CheckCircle2, Circle, Download, Loader2, ShieldCheck, XCircle } from 'lucide-react';
import { Modal } from './ui/Modal';
import {
  UPDATE_STEPS,
  cancelSystemUpdate,
  getUpdateNotes,
  getUpdaterStatus,
  requestSystemUpdate,
  updaterErrorMessage,
  type UpdateNotes,
  type UpdaterStatus,
} from '../api/updater';
import { forceClientUpdate } from '../utils/forceClientUpdate';
import { notify } from '../utils/feedback';
import { appLocale } from '../i18n/locale';

type Props = {
  isOpen: boolean;
  onClose: () => void;
  /** Versión nueva que reporta GitHub. */
  targetVersion: string | null;
  deployedVersion: string;
};

const fmtTime = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(appLocale(), { dateStyle: 'short', timeStyle: 'short' });
};

/**
 * Actualizar el sistema desde la app (solo Administrador).
 * Muestra las novedades, pide la contraseña y deja la solicitud al agente del servidor;
 * después sigue el avance hasta que la versión nueva responde.
 */
export default function SystemUpdateModal({ isOpen, onClose, targetVersion, deployedVersion }: Props) {
  const [status, setStatus] = useState<UpdaterStatus | null>(null);
  const [serverDown, setServerDown] = useState(false);
  const [notes, setNotes] = useState<UpdateNotes | null>(null);
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Solicitud cuyo avance se está siguiendo en esta ventana. */
  const [watchId, setWatchId] = useState<string | null>(null);

  const result =
    watchId && status?.status?.id === watchId && status.status.state !== 'running' ? status.status : null;
  const watchingPending = Boolean(watchId && status?.pending?.id === watchId);
  const active = Boolean(watchId && !result) || Boolean(status?.inProgress);

  // Estado del agente: cada 3 s mientras hay una actualización en curso.
  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    const tick = () => {
      getUpdaterStatus()
        .then((s) => {
          if (!alive) return;
          setStatus(s);
          setServerDown(false);
          if (s.inProgress) setWatchId((prev) => prev ?? (s.pending?.id || s.status?.id || null));
        })
        .catch(() => {
          if (alive) setServerDown(true);
        });
    };
    tick();
    const id = window.setInterval(tick, active ? 3000 : 30000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [isOpen, active]);

  useEffect(() => {
    if (!isOpen || notes) return;
    let alive = true;
    getUpdateNotes()
      .then((n) => {
        if (alive) setNotes(n);
      })
      .catch(() => {
        if (alive) setNotes({ deployed: deployedVersion, target: targetVersion, notes: [] });
      });
    return () => {
      alive = false;
    };
  }, [isOpen, notes, deployedVersion, targetVersion]);

  // Terminó bien: recargar con la versión nueva.
  useEffect(() => {
    if (result?.state !== 'success') return;
    const t = window.setTimeout(() => void forceClientUpdate(result.version_to), 2500);
    return () => window.clearTimeout(t);
  }, [result?.state, result?.version_to]);

  const submit = async () => {
    if (!targetVersion || !password) return;
    setSubmitting(true);
    setError(null);
    try {
      const r = await requestSystemUpdate(password, targetVersion);
      setPassword('');
      setWatchId(r.id);
      setStatus(await getUpdaterStatus());
    } catch (e) {
      setError(updaterErrorMessage(e, 'No se pudo solicitar la actualización.'));
    } finally {
      setSubmitting(false);
    }
  };

  const cancel = async () => {
    try {
      await cancelSystemUpdate();
      setWatchId(null);
      setStatus(await getUpdaterStatus());
      notify('Solicitud de actualización cancelada.', 'success');
    } catch (e) {
      notify(updaterErrorMessage(e, 'No se pudo cancelar.'), 'error');
    }
  };

  const lastFailed =
    !watchId && status?.status?.state === 'failed' && status.status.finished_at ? status.status : null;
  const showProgress = Boolean(watchId) && !result;
  const canRequest = Boolean(status?.agentInstalled && targetVersion && !active && !result);

  const currentStepIdx = (() => {
    if (!status) return 0;
    if (serverDown) return UPDATE_STEPS.findIndex((s) => s.id === 'verify');
    const idx = UPDATE_STEPS.findIndex((s) => s.id === status.step);
    return idx < 0 ? 0 : idx;
  })();

  const footer = (() => {
    if (result?.state === 'success') {
      return (
        <button type="button" className="ui-btn-primary" onClick={() => void forceClientUpdate(result.version_to)}>
          Recargar ahora
        </button>
      );
    }
    if (showProgress) {
      return (
        <>
          {watchingPending && !status?.pending?.picked && (
            <button type="button" className="ui-btn-secondary" onClick={() => void cancel()}>
              Cancelar solicitud
            </button>
          )}
          <button type="button" className="ui-btn-secondary" onClick={onClose}>
            Seguir trabajando
          </button>
        </>
      );
    }
    return (
      <>
        <button type="button" className="ui-btn-secondary" onClick={onClose}>
          {result ? 'Cerrar' : 'Ahora no'}
        </button>
        {!result && (
          <button
            type="button"
            className="ui-btn-primary"
            disabled={!canRequest || !password || submitting}
            onClick={() => void submit()}
          >
            {submitting ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
            Actualizar ahora
          </button>
        )}
      </>
    );
  })();

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      title={targetVersion ? `Versión nueva: v${targetVersion}` : 'Actualizar el sistema'}
      description={`Versión instalada: v${status?.deployed || deployedVersion}`}
      icon={<Download className="mt-1 text-amber-600" size={22} />}
      footer={footer}
    >
      {!status && !serverDown ? (
        <div className="flex items-center gap-2 text-sm text-slate-500">
          <Loader2 size={16} className="animate-spin" /> Consultando el servidor…
        </div>
      ) : result ? (
        <ResultView result={result} logTail={status?.logTail || []} />
      ) : showProgress ? (
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Actualizando a la <b>v{status?.pending?.version || status?.status?.version_to || targetVersion}</b>. Puedes
            cerrar esta ventana; la app se recargará sola al terminar. Mientras se reinicia, puede no responder unos
            minutos.
          </p>
          <ol className="space-y-2">
            {UPDATE_STEPS.map((s, i) => {
              const done = i < currentStepIdx;
              const current = i === currentStepIdx;
              return (
                <li key={s.id} className="flex items-center gap-2 text-sm">
                  {done ? (
                    <CheckCircle2 size={18} className="text-emerald-600" />
                  ) : current ? (
                    <Loader2 size={18} className="animate-spin text-sky-600" />
                  ) : (
                    <Circle size={18} className="text-slate-300 dark:text-slate-600" />
                  )}
                  <span className={current ? 'font-semibold text-slate-800 dark:text-slate-100' : 'text-slate-500'}>
                    {s.label}
                  </span>
                </li>
              );
            })}
          </ol>
          {serverDown && (
            <p className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-800 dark:bg-sky-950 dark:text-sky-200">
              El servidor se está reiniciando con la versión nueva. Es normal; espera un momento.
            </p>
          )}
          {watchingPending && status?.pendingStale && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
              El servidor no ha tomado la solicitud después de varios minutos. Puede que el actualizador del servidor
              esté apagado. Cancela la solicitud y revisa el servidor.
            </p>
          )}
          {status?.status?.started_at && (
            <p className="text-xs text-slate-400">Inició: {fmtTime(status.status.started_at)}</p>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {status && !status.agentInstalled && (
            <div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
              <AlertTriangle size={18} className="mt-0.5 shrink-0" />
              <span>
                El actualizador del servidor aún no está instalado. Se instala una sola vez en el servidor (manual de
                usuario → «Actualizar desde la app»); después podrás actualizar desde aquí.
              </span>
            </div>
          )}

          {lastFailed && (
            <div className="flex gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-100">
              <XCircle size={18} className="mt-0.5 shrink-0" />
              <span>
                Último intento ({fmtTime(lastFailed.finished_at)}): {lastFailed.message}
              </span>
            </div>
          )}

          <section>
            <h3 className="mb-2 text-sm font-bold text-slate-700 dark:text-slate-200">Novedades</h3>
            {!notes ? (
              <p className="text-sm text-slate-500">Cargando novedades…</p>
            ) : notes.notes.length === 0 ? (
              <p className="text-sm text-slate-500">No se pudieron leer las novedades de esta versión.</p>
            ) : (
              <div className="max-h-72 space-y-2 overflow-y-auto rounded-lg border border-slate-200 p-3 dark:border-slate-700">
                {notes.notes.map((n, i) => (
                  <details key={n.version} open={i === 0} className="group">
                    <summary className="cursor-pointer text-sm font-semibold text-slate-700 dark:text-slate-200">
                      v{n.version}
                    </summary>
                    <div className="mt-1 text-sm text-slate-600 dark:text-slate-300 [&_h1]:hidden [&_h2]:mt-3 [&_h2]:font-bold [&_h3]:mt-2 [&_h3]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_p]:my-1 [&_table]:text-xs [&_code]:rounded [&_code]:bg-slate-100 [&_code]:px-1 dark:[&_code]:bg-slate-800">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{n.text}</ReactMarkdown>
                    </div>
                  </details>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600 dark:bg-slate-900 dark:text-slate-300">
            <p className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
              <ShieldCheck size={16} className="text-emerald-600" /> Antes de confirmar
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              <li>Antes de instalar se hace un respaldo de la base de datos.</li>
              <li>La app puede dejar de responder de 3 a 5 minutos; a los usuarios conectados se les avisa.</li>
              <li>Si la versión nueva no arranca bien, el sistema regresa solo a la v{status?.deployed || deployedVersion}.</li>
            </ul>
          </section>

          {canRequest && (
            <label className="block text-sm">
              <span className="font-semibold text-slate-700 dark:text-slate-200">Confirma con tu contraseña</span>
              <input
                type="password"
                autoComplete="current-password"
                className="ui-input mt-1 w-full"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submit();
                }}
              />
            </label>
          )}
          {error && <p className="text-sm font-semibold text-rose-600">{error}</p>}
        </div>
      )}
    </Modal>
  );
}

function ResultView({ result, logTail }: { result: NonNullable<UpdaterStatus['status']>; logTail: string[] }) {
  if (result.state === 'success') {
    return (
      <div className="flex items-start gap-3">
        <CheckCircle2 size={28} className="shrink-0 text-emerald-600" />
        <div>
          <p className="font-bold text-slate-800 dark:text-slate-100">Listo: ya tienes la v{result.version_to}.</p>
          <p className="mt-1 text-sm text-slate-500">La página se recargará en unos segundos.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3">
        <XCircle size={28} className="shrink-0 text-rose-600" />
        <div>
          <p className="font-bold text-slate-800 dark:text-slate-100">No se pudo actualizar</p>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{result.message}</p>
        </div>
      </div>
      {logTail.length > 0 && (
        <details>
          <summary className="cursor-pointer text-xs font-semibold text-slate-500">Detalle técnico</summary>
          <pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-slate-900 p-2 text-[11px] leading-snug text-slate-100">
            {logTail.join('\n')}
          </pre>
        </details>
      )}
    </div>
  );
}
