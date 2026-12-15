import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nProvider';
import api from '../api/axios';
import { Mail, Lock, Loader2, Eye, EyeOff, Info, X, ShieldCheck } from 'lucide-react';
import { APP_VERSION } from '../version';
import { POST_WIPE_MESSAGE_KEY } from '../utils/postWipeMessage';
import { asApiError } from '../utils/apiError';
import { useBranding } from '../context/BrandingContext';

export const Login = () => {
  const { companyName, logoSrc } = useBranding();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  // Verificación en dos pasos: pase de 5 min que da el servidor tras la contraseña correcta.
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [postWipeMessage, setPostWipeMessage] = useState<string | null>(null);
  const [loginHint, setLoginHint] = useState<{
    username: string;
    password: string;
    note: string;
  } | null>(null);
  const navigate = useNavigate();
  const { login } = useAuth();
  const { t } = useI18n();

  useEffect(() => {
    const msg = sessionStorage.getItem(POST_WIPE_MESSAGE_KEY);
    if (msg) {
      setPostWipeMessage(msg);
      sessionStorage.removeItem(POST_WIPE_MESSAGE_KEY);
    }
  }, []);

  // Credenciales iniciales: solo se muestran mientras el admin por defecto
  // no haya hecho su primer inicio de sesión (instalación nueva / BD vacía).
  useEffect(() => {
    api
      .get('/auth/login-hint')
      .then((res) => {
        if (res.data?.show && res.data?.username && res.data?.password) {
          setLoginHint(res.data);
        }
      })
      .catch(() => undefined);
  }, []);

  const dismissPostWipeMessage = () => setPostWipeMessage(null);

  const showLoginError = (caught: unknown) => {
    const err = asApiError(caught);
    const status = err.response?.status;
    const apiError = err.response?.data?.error as string | undefined;
    if (status === 401) {
      setError(apiError || 'Contraseña o usuario incorrectos');
    } else if (apiError) {
      setError(apiError);
    } else {
      setError('Ocurrió un error al iniciar sesión');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsLoading(true);

    try {
      const response = await api.post('/auth/login', { email, password });
      if (response.data?.twoFactorRequired) {
        setChallenge(String(response.data.challenge));
        setCode('');
        return;
      }
      login(response.data.user);
      navigate('/home');
    } catch (caught) {
      showLoginError(caught);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsLoading(true);
    try {
      const response = await api.post('/auth/login/2fa', { challenge, code });
      login(response.data.user);
      navigate('/home');
    } catch (caught) {
      // Pase vencido o cuenta cambiada: volver a pedir la contraseña.
      if (asApiError(caught).response?.data?.restart) {
        setChallenge(null);
        setPassword('');
      }
      showLoginError(caught);
    } finally {
      setIsLoading(false);
    }
  };

  const cancelCode = () => {
    setChallenge(null);
    setCode('');
    setPassword('');
    setError('');
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4">
      <div className="max-w-md w-full bg-white dark:bg-slate-900 p-8 rounded-3xl shadow-xl border border-slate-100 dark:border-slate-800 relative z-10">
        <div className="text-center mb-8">
          {/* Logo de la empresa que usa la instalación; sin él, el de Manvik. */}
          {logoSrc ? (
            <img
              src={logoSrc}
              alt={companyName ?? 'Logo de la empresa'}
              className="mx-auto h-20 md:h-24 max-w-[16rem] object-contain mb-4"
            />
          ) : (
            <img src="/favicon.svg" alt="" className="mx-auto h-16 w-16 mb-4" />
          )}
          {companyName && (
            <p className="mb-1 text-xs font-bold uppercase tracking-widest text-slate-500 dark:text-slate-400">
              {companyName}
            </p>
          )}
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2">
            {logoSrc && <img src="/favicon.svg" alt="" className="h-8 w-8" />}
            Manvik <span className="text-xs font-semibold bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 px-2 py-0.5 rounded-full mt-1">v{APP_VERSION}</span>
          </h1>
          <p className="text-slate-500 dark:text-slate-400 mt-2">{t('login.subtitle')}</p>
        </div>

        {postWipeMessage && (
          <div
            role="status"
            className="mb-6 p-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-100 rounded-2xl text-sm relative"
          >
            <button
              type="button"
              onClick={dismissPostWipeMessage}
              className="absolute top-3 right-3 text-amber-600/70 dark:text-amber-300/70 hover:text-amber-800 dark:hover:text-amber-100 transition-colors"
              aria-label="Cerrar aviso"
            >
              <X size={16} />
            </button>
            <div className="flex gap-3 pr-6">
              <Info className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" size={18} />
              <div className="space-y-1.5 font-medium leading-relaxed">
                {postWipeMessage.split('\n').map((line, i) => (
                  <p key={i}>{line}</p>
                ))}
              </div>
            </div>
          </div>
        )}

        {error && (
          <div className="mb-6 p-4 bg-red-50 dark:bg-red-950/30 border border-red-100 dark:border-red-900/50 text-red-600 dark:text-red-400 rounded-2xl text-sm text-center font-medium">
            {error}
          </div>
        )}

        {challenge ? (
          <form onSubmit={handleCode} className="space-y-5">
            <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-sm text-slate-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-slate-200">
              <ShieldCheck className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" size={20} />
              <p>
                Escribe el código de 6 dígitos de tu app autenticadora. Si no tienes el celular, usa uno de tus
                códigos de recuperación.
              </p>
            </div>
            <div>
              <label htmlFor="two-factor-code" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1 ml-1">
                Código de verificación
              </label>
              <input
                id="two-factor-code"
                autoFocus
                required
                autoComplete="one-time-code"
                inputMode="text"
                maxLength={12}
                className="block w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl text-center font-mono text-2xl tracking-[0.3em] text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent transition-all outline-none"
                placeholder="000000"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <button
              type="submit"
              disabled={isLoading || code.trim().length < 6}
              className="w-full flex items-center justify-center py-3.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl font-medium shadow-lg shadow-emerald-700/20 disabled:opacity-70 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2 dark:focus:ring-offset-slate-900"
            >
              {isLoading ? <Loader2 className="animate-spin" size={20} /> : 'Verificar'}
            </button>
            <button
              type="button"
              onClick={cancelCode}
              className="w-full text-sm font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
            >
              Volver a escribir la contraseña
            </button>
          </form>
        ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1 ml-1">{t('login.user')}</label>
            <div className="relative group">
              <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-400 group-focus-within:text-emerald-600 dark:group-focus-within:text-emerald-400 transition-colors">
                <Mail size={18} />
              </div>
              <input
                type="text"
                required
                className="block w-full pl-11 pr-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent transition-all outline-none"
                placeholder="usuario"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1 ml-1">{t('login.password')}</label>
            <div className="relative group">
              <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-400 group-focus-within:text-emerald-600 dark:group-focus-within:text-emerald-400 transition-colors">
                <Lock size={18} />
              </div>
              <input
                type={showPassword ? "text" : "password"}
                required
                className="block w-full pl-11 pr-12 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent transition-all outline-none"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-4 flex items-center text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="w-full flex items-center justify-center py-3.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl font-medium shadow-lg shadow-emerald-700/20 transform transition-all hover:-translate-y-0.5 active:translate-y-0 disabled:opacity-70 disabled:cursor-not-allowed mt-2 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2 dark:focus:ring-offset-slate-900"
          >
            {isLoading ? (
              <Loader2 className="animate-spin" size={20} />
            ) : (
              t('login.submit')
            )}
          </button>
        </form>
        )}

        {loginHint && !challenge && (
          <div className="mt-5 rounded-2xl border border-dashed border-emerald-300 bg-emerald-50/70 p-4 dark:border-emerald-800 dark:bg-emerald-950/30">
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
              <Info size={14} /> Instalación nueva
            </p>
            <p className="mt-1.5 text-sm font-medium text-slate-700 dark:text-slate-200">
              Usuario: <span className="font-mono font-bold">{loginHint.username}</span>
            </p>
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              Contraseña: <span className="font-mono font-bold">{loginHint.password}</span>
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {loginHint.note}
            </p>
            <button
              type="button"
              onClick={() => {
                setEmail(loginHint.username);
                setPassword(loginHint.password);
              }}
              className="mt-2 rounded-xl border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
            >
              Autocompletar
            </button>
          </div>
        )}
      </div>
    </div>
  );
};