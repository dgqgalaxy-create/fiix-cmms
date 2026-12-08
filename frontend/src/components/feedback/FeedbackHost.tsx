import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import {
  subscribeFeedback,
  getToasts,
  getConfirms,
  dismissToast,
  type NotifyTone,
  type ConfirmRequest,
} from '../../utils/feedback';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useBackToClose } from '../../hooks/useBackToClose';

const TONE: Record<NotifyTone, { box: string; icon: typeof Info }> = {
  success: { box: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100', icon: CheckCircle2 },
  error: { box: 'border-red-200 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100', icon: XCircle },
  warning: { box: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100', icon: AlertTriangle },
  info: { box: 'border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100', icon: Info },
};

/** Avisos (esquina inferior; arriba de la barra inferior en el celular) y confirmaciones. */
export function FeedbackHost() {
  const toasts = useSyncExternalStore(subscribeFeedback, getToasts, getToasts);
  const confirms = useSyncExternalStore(subscribeFeedback, getConfirms, getConfirms);
  const current = confirms[0];

  return (
    <>
      <div
        className="pointer-events-none fixed inset-x-0 bottom-20 z-[10003] flex flex-col items-center gap-2 px-3 md:bottom-6 md:right-6 md:left-auto md:items-end"
        aria-live="polite"
        role="status"
      >
        {toasts.map((t) => {
          const { box, icon: Icon } = TONE[t.tone];
          return (
            <div
              key={t.id}
              role={t.tone === 'error' ? 'alert' : undefined}
              className={`pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm font-medium shadow-lg animate-in fade-in slide-in-from-bottom-2 ${box}`}
            >
              <Icon size={18} className="mt-0.5 shrink-0" aria-hidden />
              <p className="min-w-0 flex-1 whitespace-pre-line break-words">{t.message}</p>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                className="-mr-1 rounded p-0.5 opacity-60 hover:opacity-100"
                aria-label="Cerrar aviso"
              >
                <X size={15} />
              </button>
            </div>
          );
        })}
      </div>
      {current && <ConfirmDialog key={current.id} req={current} />}
    </>
  );
}

function ConfirmDialog({ req }: { req: ConfirmRequest }) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancel = () => req.resolve(false);
  useEscapeKey(cancel, true);
  useBackToClose(cancel, true);
  useEffect(() => {
    confirmRef.current?.focus();
  }, []);
  const danger = req.tone === 'danger';
  return (
    <div className="fixed inset-0 z-[10002] flex items-end justify-center bg-slate-900/50 p-3 backdrop-blur-sm sm:items-center" onClick={cancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`confirm-title-${req.id}`}
        aria-describedby={`confirm-msg-${req.id}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl animate-in fade-in zoom-in-95 dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-start gap-3">
          <span className={`rounded-full p-2 ${danger ? 'bg-red-100 text-red-600 dark:bg-red-950 dark:text-red-400' : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400'}`}>
            {danger ? <AlertTriangle size={20} /> : <Info size={20} />}
          </span>
          <div className="min-w-0 flex-1">
            <h2 id={`confirm-title-${req.id}`} className="text-base font-bold text-slate-900 dark:text-slate-100">{req.title}</h2>
            <p id={`confirm-msg-${req.id}`} className="mt-1 whitespace-pre-line text-sm text-slate-600 dark:text-slate-300">{req.message}</p>
          </div>
        </div>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={cancel}
            className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {req.cancelLabel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={() => req.resolve(true)}
            className={`rounded-xl px-4 py-2.5 text-sm font-bold text-white ${danger ? 'bg-red-600 hover:bg-red-500' : 'bg-emerald-600 hover:bg-emerald-500'}`}
          >
            {req.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
