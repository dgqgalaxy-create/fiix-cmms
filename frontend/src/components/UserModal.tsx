import { useAnimatedClose } from '../hooks/useAnimatedClose';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useBackToClose } from '../hooks/useBackToClose';
import { useState, useEffect } from 'react';
import { X, Loader2, Save, Trash2, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import type { User, UserPayload } from '../api/users';
import { useAuth } from '../context/AuthContext';
import { SearchableSelect } from './ui/SearchableSelect';
import { getRoles, type RoleDefinition } from '../api/roles';
import { confirmAction, notify } from '../utils/feedback';
import { resetUserTwoFactor } from '../api/security';
import { asApiError } from '../utils/apiError';

interface Props {
  user: User | null;
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: UserPayload) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
}

export const UserModal = ({ user, isOpen, onClose, onSubmit, onDelete }: Props) => {
  const { closing, requestClose } = useAnimatedClose(onClose, isOpen);
  useEscapeKey(requestClose, isOpen && !closing);
  useBackToClose(requestClose, isOpen);
  const { user: currentUser } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('TECNICO');
  const [roleId, setRoleId] = useState<string | null>(null);
  const [roles, setRoles] = useState<RoleDefinition[]>([]);
  const [isActive, setIsActive] = useState(true);
  const [hourlyRate, setHourlyRate] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  const isEditing = !!user;

  useEffect(() => {
    if (!isOpen) return;
    void getRoles().then(setRoles).catch(() => setRoles([]));
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      if (user) {
        setName(user.name);
        setEmail(user.email);
        setRole(user.role);
        setRoleId(user.role_id ?? null);
        setIsActive(user.is_active);
        setHourlyRate(user.hourly_rate != null ? String(user.hourly_rate) : '');
        setPassword(''); // Password empty on edit unless they want to change it
      } else {
        setName('');
        setEmail('');
        setRole('TECNICO');
        setRoleId(null);
        setIsActive(true);
        setHourlyRate('');
        setPassword('');
      }
      setError('');
    }
  }, [isOpen, user]);

  // Verificación en dos pasos de la cuenta: el administrador solo puede quitarla (perdió el celular).
  // Id de la cuenta a la que ya se le quitó en esta ventana (no esperar a que recargue la lista).
  const [twoFactorRemovedFor, setTwoFactorRemovedFor] = useState<string | null>(null);
  const [resetting2fa, setResetting2fa] = useState(false);
  const twoFactorOn = Boolean(user?.totp_enabled) && twoFactorRemovedFor !== user?.id;

  if (!isOpen) return null;

  const handleReset2fa = async () => {
    if (!user) return;
    const ok = await confirmAction({
      title: '¿Quitar la verificación en dos pasos?',
      message: `${user.name} podrá entrar solo con su contraseña y después volver a activarla desde «Mis sesiones».`,
      confirmLabel: 'Quitar',
      tone: 'danger',
    });
    if (!ok) return;
    setResetting2fa(true);
    try {
      await resetUserTwoFactor(user.id);
      setTwoFactorRemovedFor(user.id);
      notify('Se quitó la verificación en dos pasos.', 'success');
    } catch (caught) {
      notify(asApiError(caught).response?.data?.error || 'No se pudo quitar la verificación en dos pasos.', 'error');
    } finally {
      setResetting2fa(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isEditing && !password) {
      setError('La contraseña es obligatoria para usuarios nuevos.');
      return;
    }
    if (password && password.trim().length < 6) {
      setError('La contraseña debe tener al menos 6 caracteres.');
      return;
    }

    try {
      setIsSubmitting(true);
      setError('');
      
      const data: UserPayload = {
        name,
        email,
        role,
        role_id: roleId,
        is_active: isActive,
        hourly_rate: hourlyRate.trim() === '' ? null : Number(hourlyRate),
      };
      if (password) {
        data.password = password;
      }

      await onSubmit(data);
      onClose();
    } catch (caught) {
      const err = asApiError(caught);
      setError(err.response?.data?.error || 'Error al guardar usuario');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!user || !onDelete) return;
    if (user.id === currentUser?.userId) {
       setError('No puedes eliminar tu propia cuenta.');
       return;
    }
    if ((await confirmAction(`¿Estás seguro de que deseas eliminar permanentemente a ${user.name}?`))) {
      setIsSubmitting(true);
      try {
        await onDelete(user.id);
        onClose();
      } catch (caught) {
        const err = asApiError(caught);
        setError(err.response?.data?.error || 'Error al eliminar usuario');
      } finally {
        setIsSubmitting(false);
      }
    }
  };

  return (
    <div className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${closing ? 'animate-fade-out' : 'animate-in fade-in duration-150'}`}>
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={requestClose}></div>

      <div className={`relative bg-white dark:bg-slate-900 rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh] ${closing ? 'animate-zoom-out' : 'animate-in zoom-in-95 duration-200'}`}>
        <div className="px-6 py-5 border-b border-slate-100 dark:border-slate-800 flex justify-between items-center bg-slate-50/50 dark:bg-slate-900/50">
          <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">
            {isEditing ? 'Editar Usuario' : 'Nuevo Usuario'}
          </h2>
          <button onClick={requestClose} className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 dark:bg-slate-800 rounded-full transition-colors">
            <X size={20} />
          </button>
        </div>

        <div className="p-6 overflow-y-auto">
          {error && (
            <div className="mb-6 p-4 bg-red-50 text-red-600 rounded-xl text-sm font-medium border border-red-100">
              {error}
            </div>
          )}

          <form id="user-form" onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Nombre Completo *</label>
              <input 
                type="text" 
                required
                placeholder="Ej: Juan Pérez"
                className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Correo Electrónico *</label>
              <input 
                type="email" 
                required
                placeholder="Ej: juan@empresa.com"
                className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                Contraseña {isEditing ? <span className="text-slate-400 font-normal">(Opcional: Dejar en blanco para no cambiarla)</span> : '*'}
              </label>
              <div className="relative">
                <input 
                  type={showPassword ? "text" : "password"} 
                  required={!isEditing}
                  placeholder={isEditing ? "Dejar vacío si no quieres cambiarla" : "Mínimo 6 caracteres"}
                  minLength={6}
                  className="w-full pl-4 pr-12 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 pr-4 flex items-center text-slate-400 hover:text-blue-600 transition-colors"
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Rol en el Sistema *</label>
              <SearchableSelect
                value={roleId ?? role}
                onChange={(value) => {
                  const definition = roles.find((item) => item.id === value);
                  if (definition) {
                    setRoleId(definition.id);
                    setRole(definition.base_role);
                  } else {
                    setRoleId(null);
                    setRole(value);
                  }
                }}
                disabled={user?.id === currentUser?.userId}
                options={roles.length > 0
                  ? roles.map((item) => ({
                      value: item.id,
                      label: `${item.name} (${item.base_role === 'ADMINISTRADOR' ? 'admin' : item.base_role.toLowerCase()})`,
                    }))
                  : [
                      { value: 'TECNICO', label: 'TÉCNICO (Solo puede ver y atender sus órdenes)' },
                      { value: 'GESTIONADOR', label: 'GESTIONADOR (Crea órdenes y asigna a técnicos)' },
                      { value: 'ADMINISTRADOR', label: 'ADMINISTRADOR (Control total del sistema)' },
                      { value: 'OBSERVADOR', label: 'OBSERVADOR (Solo consulta + Mensajes; sin editar)' },
                    ]}
                placeholder="Seleccionar rol…"
                inputClassName="w-full px-4 py-3 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all disabled:opacity-50 disabled:bg-slate-100 dark:disabled:bg-slate-800"
              />
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Los roles se configuran en <strong>Permisos</strong>. El rol base conserva el comportamiento heredado.
              </p>
            </div>

            <div>
              <label htmlFor="hourly_rate" className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Tarifa por hora (MXN)
              </label>
              <input
                id="hourly_rate"
                type="number"
                min="0"
                step="0.01"
                value={hourlyRate}
                onChange={(e) => setHourlyRate(e.target.value)}
                placeholder="Ej. 85.50"
                className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all"
              />
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Se usa para calcular el costo de mano de obra en las órdenes. Déjalo vacío si no aplica.
              </p>
            </div>

            {isEditing && (
              <div className="flex items-center gap-3 p-4 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl">
                <div className="flex items-center h-5">
                  <input
                    id="is_active"
                    type="checkbox"
                    className="w-5 h-5 text-blue-600 bg-white dark:bg-slate-900 border-slate-300 rounded focus:ring-emerald-500 focus:ring-2 cursor-pointer"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    disabled={user?.id === currentUser?.userId}
                  />
                </div>
                <div className="flex flex-col">
                  <label htmlFor="is_active" className={`text-sm font-bold cursor-pointer ${isActive ? 'text-emerald-700' : 'text-red-600'}`}>
                    {isActive ? 'Usuario Activo' : 'Dado de Baja'}
                  </label>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isActive 
                      ? 'Puede acceder al sistema y ser asignado a órdenes.' 
                      : 'No podrá iniciar sesión ni ser asignado a nuevas órdenes, pero se conservará su historial.'}
                  </p>
                </div>
              </div>
            )}
            {isEditing && twoFactorOn && (
              <div className="flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-900/60 dark:bg-emerald-950/30">
                <div className="flex items-start gap-2">
                  <ShieldCheck size={18} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <div>
                    <p className="text-sm font-bold text-emerald-800 dark:text-emerald-200">Verificación en dos pasos activa</p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">Si perdió el celular y sus códigos de recuperación, quítala para que pueda entrar.</p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={resetting2fa}
                  onClick={() => void handleReset2fa()}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-red-200 bg-white px-3 py-2 text-sm font-semibold text-red-600 hover:bg-red-50 disabled:opacity-60 dark:border-red-900/60 dark:bg-slate-900 dark:text-red-400"
                >
                  {resetting2fa && <Loader2 size={14} className="animate-spin" />}
                  Quitar verificación
                </button>
              </div>
            )}
          </form>
        </div>

        <div className="px-6 py-5 border-t border-slate-100 dark:border-slate-800 flex justify-between items-center bg-slate-50/50 dark:bg-slate-900/50">
          <div className="flex gap-2">
             {isEditing && onDelete && user?.id !== currentUser?.id && (
                <button type="button" onClick={handleDelete} disabled={isSubmitting} className="px-4 py-2.5 flex items-center gap-2 text-sm font-medium text-red-600 bg-red-50 hover:bg-red-100 rounded-xl transition-colors disabled:opacity-70">
                  <Trash2 size={16} /> Eliminar
                </button>
             )}
          </div>
          <div className="flex gap-3">
            <button type="button" onClick={requestClose} className="px-5 py-2.5 text-sm font-medium text-slate-600 dark:text-slate-400 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-colors">
              Cancelar
            </button>
            <button type="submit" form="user-form" disabled={isSubmitting} className="px-6 py-2.5 flex items-center justify-center gap-2 text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-emerald-950 disabled:opacity-70 rounded-xl shadow-sm shadow-emerald-700/20 transition-colors">
              {isSubmitting ? <Loader2 className="animate-spin" size={16} /> : <Save size={16} />}
              {isEditing ? 'Guardar Cambios' : 'Crear Usuario'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};