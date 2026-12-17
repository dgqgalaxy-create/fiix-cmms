import { Link } from 'react-router-dom';
import { PowerOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

/** Se muestra en lugar de una página cuyo módulo está apagado en Configuración → Características. */
export const ModuleDisabledNotice = ({ label }: { label: string }) => {
  const { hasPermission } = useAuth();
  return (
    <div className="mx-auto mt-10 max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <PowerOff className="mx-auto text-slate-400" size={32} aria-hidden />
      <h1 className="mt-3 text-lg font-bold text-slate-900 dark:text-slate-100">{`El módulo «${label}» está desactivado`}</h1>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
        Un administrador puede activarlo en Configuración → Características.
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Link to="/" className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700">
          Ir a Inicio
        </Link>
        {hasPermission('MANAGE_SETTINGS') && (
          <Link
            to="/settings?tab=features"
            className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Abrir Características
          </Link>
        )}
      </div>
    </div>
  );
};
