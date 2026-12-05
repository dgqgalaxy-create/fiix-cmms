import { useAuth } from '../context/AuthContext';
import { useIsMobile } from './useIsMobile';

const MOBILE_SHELL_ROLES = new Set(['TECNICO', 'GESTIONADOR', 'ADMINISTRADOR', 'OBSERVADOR']);

/**
 * Preferencia de interfaz móvil (barra inferior + acciones rápidas en OT).
 * Activa por defecto para todos los roles en celular (`undefined` / true);
 * cada usuario puede desactivarla explícitamente (`false`).
 */
export function isTechnicianMobileUiPrefOn(user: {
  role?: string;
  preferences?: { use_technician_mobile_ui?: boolean };
} | null | undefined): boolean {
  if (!user?.role || !MOBILE_SHELL_ROLES.has(user.role)) return false;
  return user.preferences?.use_technician_mobile_ui !== false;
}

export function canUseTechnicianMobileUi(role?: string): boolean {
  return !!role && MOBILE_SHELL_ROLES.has(role);
}

/**
 * Interfaz móvil compacta (barra inferior + acciones rápidas en OT):
 * activa por defecto para todos los roles en viewport móvil;
 * cada usuario puede desactivarla en Configuración → Interfaz móvil.
 */
export function useTechnicianMobileShell(): boolean {
  const { user } = useAuth();
  const isMobile = useIsMobile();

  if (!isMobile) return false;
  return isTechnicianMobileUiPrefOn(user);
}
