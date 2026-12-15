import { useEffect, useState } from 'react';
import { Copy, Loader2, ShieldCheck, ShieldOff } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  disableTwoFactor,
  enableTwoFactor,
  getTwoFactorStatus,
  regenerateRecoveryCodes,
  startTwoFactorSetup,
  type TwoFactorStatus,
} from '../../api/security';
import { apiErrorText } from '../../utils/apiError';
import { copyText } from '../../utils/copyText';
import { notify } from '../../utils/feedback';

type Step =
  | { kind: 'idle' }
  | { kind: 'password'; action: 'setup' | 'disable' | 'codes' }
  | { kind: 'scan'; secret: string; uri: string }
  | { kind: 'codes'; codes: string[] };

/**
 * Mis sesiones → Verificación en dos pasos (opcional): además de la contraseña, al iniciar sesión se
 * pide el código de 6 dígitos de una app autenticadora del celular.
 */
export function TwoFactorSection() {
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = () =>
    getTwoFactorStatus()
      .then(setStatus)
      .catch(() => setStatus({ enabled: false, recovery_codes_left: 0 }));

  useEffect(() => {
    void refresh();
  }, []);

  const reset = () => {
    setStep({ kind: 'idle' });
    setPassword('');
    setCode('');
    setError(null);
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(apiErrorText(e, 'No se pudo completar.'));
    } finally {
      setBusy(false);
    }
  };

  const onPassword = (action: 'setup' | 'disable' | 'codes') =>
    run(async () => {
      if (action === 'setup') {
        const r = await startTwoFactorSetup(password);
        setStep({ kind: 'scan', secret: r.secret, uri: r.otpauth_uri });
      } else if (action === 'disable') {
        await disableTwoFactor(password);
        notify('Se quitó la verificación en dos pasos.', 'success');
        reset();
        await refresh();
      } else {
        const r = await regenerateRecoveryCodes(password);
        setStep({ kind: 'codes', codes: r.recovery_codes });
        await refresh();
      }
      setPassword('');
    });

  const onConfirmCode = () =>
    run(async () => {
      const r = await enableTwoFactor(code);
      setCode('');
      setStep({ kind: 'codes', codes: r.recovery_codes });
      notify('Verificación en dos pasos activada.', 'success');
      await refresh();
    });

  const copyCodes = async (codes: string[]) => {
    if (await copyText(codes.join('\n'))) notify('Códigos copiados.', 'success');
    else notify('No se pudieron copiar.', 'error');
  };

  if (!status) {
    return (
      <div className="mb-4 flex items-center gap-2 rounded-xl border border-slate-200 p-3 text-sm text-slate-500 dark:border-slate-700">
        <Loader2 size={14} className="animate-spin" /> Cargando…
      </div>
    );
  }

  return (
    <section className="mb-4 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
            {status.enabled ? (
              <ShieldCheck size={16} className="text-emerald-600 dark:text-emerald-400" />
            ) : (
              <ShieldOff size={16} className="text-slate-400" />
            )}
            Verificación en dos pasos
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {status.enabled
              ? `Activa. Al entrar se pide el código de tu app autenticadora. Códigos de recuperación sin usar: ${status.recovery_codes_left}.`
              : 'Opcional. Además de la contraseña, al entrar se pide un código de 6 dígitos de una app del celular (Google Authenticator, Microsoft Authenticator…).'}
          </p>
        </div>
        {step.kind === 'idle' && (
          <div className="flex flex-wrap gap-2">
            {status.enabled ? (
              <>
                <button type="button" className="ui-btn-secondary px-3 py-1.5 text-xs" onClick={() => setStep({ kind: 'password', action: 'codes' })}>
                  Códigos nuevos
                </button>
                <button
                  type="button"
                  className="ui-btn-secondary px-3 py-1.5 text-xs text-red-600 dark:text-red-400"
                  onClick={() => setStep({ kind: 'password', action: 'disable' })}
                >
                  Quitar
                </button>
              </>
            ) : (
              <button type="button" className="ui-btn-primary px-3 py-1.5 text-xs" onClick={() => setStep({ kind: 'password', action: 'setup' })}>
                Activar
              </button>
            )}
          </div>
        )}
      </div>

      {error && <p className="mt-2 text-xs font-semibold text-red-600 dark:text-red-400">{error}</p>}

      {step.kind === 'password' && (
        <form
          className="mt-3 flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            void onPassword(step.action);
          }}
        >
          <input
            type="password"
            autoFocus
            required
            aria-label="Tu contraseña"
            autoComplete="current-password"
            className="ui-input flex-1"
            placeholder="Escribe tu contraseña para continuar"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <div className="flex gap-2">
            <button type="button" className="ui-btn-secondary px-3 py-2 text-sm" onClick={reset}>
              Cancelar
            </button>
            <button type="submit" disabled={busy || !password} className="ui-btn-primary inline-flex items-center gap-2 px-3 py-2 text-sm">
              {busy && <Loader2 size={14} className="animate-spin" />}
              {step.action === 'disable' ? 'Quitar' : 'Continuar'}
            </button>
          </div>
        </form>
      )}

      {step.kind === 'scan' && (
        <div className="mt-3 space-y-3">
          <ol className="list-decimal space-y-1 pl-5 text-xs text-slate-600 dark:text-slate-300">
            <li>Abre tu app autenticadora y agrega una cuenta escaneando este código.</li>
            <li>Escribe abajo el código de 6 dígitos que muestra la app.</li>
          </ol>
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
            <div className="rounded-xl bg-white p-3">
              <QRCodeSVG value={step.uri} size={168} />
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-xs text-slate-500 dark:text-slate-400">¿No puedes escanear? Escribe esta clave en la app:</p>
              <p className="break-all rounded-lg bg-slate-100 px-2 py-1.5 font-mono text-xs font-bold tracking-wider text-slate-800 dark:bg-slate-800 dark:text-slate-100">
                {step.secret.replace(/(.{4})/g, '$1 ').trim()}
              </p>
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void onConfirmCode();
                }}
              >
                <input
                  autoFocus
                  required
                  aria-label="Código de 6 dígitos"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={7}
                  className="ui-input w-32 text-center font-mono tracking-widest"
                  placeholder="000000"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
                <button type="submit" disabled={busy || code.replace(/\s/g, '').length !== 6} className="ui-btn-primary inline-flex items-center gap-2 px-3 py-2 text-sm">
                  {busy && <Loader2 size={14} className="animate-spin" />}
                  Activar
                </button>
                <button type="button" className="ui-btn-secondary px-3 py-2 text-sm" onClick={reset}>
                  Cancelar
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {step.kind === 'codes' && (
        <div className="mt-3 space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 dark:border-amber-900/60 dark:bg-amber-950/30">
          <p className="text-xs font-semibold text-amber-900 dark:text-amber-100">
            Guarda estos códigos de recuperación en un lugar seguro. Cada uno sirve una sola vez para entrar si no
            tienes el celular. No se volverán a mostrar.
          </p>
          <ul className="grid grid-cols-2 gap-1 font-mono text-sm font-bold text-slate-800 dark:text-slate-100">
            {step.codes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="ui-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs" onClick={() => void copyCodes(step.codes)}>
              <Copy size={13} /> Copiar
            </button>
            <button type="button" className="ui-btn-primary px-3 py-1.5 text-xs" onClick={reset}>
              Ya los guardé
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
