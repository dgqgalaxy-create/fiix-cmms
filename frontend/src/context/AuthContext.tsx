import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { clearReadCache } from '../utils/offlineReadCache';
import api, { ensureLegacySessionMigrated } from '../api/axios';
import { setDateTimePreferences } from '../utils/dateUtils';
import type { ReactNode } from 'react';
import { jwtDecode } from 'jwt-decode';
import { getMyPermissions } from '../api/permissions';
import { getMe, type UserPreferences } from '../api/users';
import { setSocketAuth, socket } from '../api/socket';
import { syncOfflineQueue } from '../utils/offlineSync';
import { POST_WIPE_MESSAGE_KEY } from '../utils/postWipeMessage';
import { MustChangePasswordModal } from '../components/MustChangePasswordModal';
import {
  readCachedUser,
  writeCachedUser,
  clearCachedSession,
  readLegacyToken,
  LEGACY_TOKEN_KEY,
} from '../utils/sessionStore';

/** Lo que devuelve el servidor al iniciar sesión. */
type LoginUserData = {
  id?: string;
  userId?: string;
  role: string;
  name?: string;
  email?: string;
  preferences?: UserPreferences;
  must_change_password?: boolean;
  sla_enabled?: boolean;
};

interface User {
  userId: string;
  role: string;
  name?: string;
  email?: string;
  preferences?: UserPreferences;
  must_change_password?: boolean;
  /** Flag global: si SLA está desactivado, el frontend oculta sus indicativos. */
  sla_enabled?: boolean;
  id?: string;
}

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  mustChangePassword: boolean;
  /** Tras un login correcto: el servidor ya dejó la cookie de sesión. */
  login: (userData: LoginUserData) => void;
  /** Cierra la sesión en el servidor (borra la cookie) y en este navegador. */
  logout: () => void;
  hasPermission: (permission: string) => boolean;
  /** Perfil Observador: solo consulta + Mensajes. */
  isObserver: boolean;
  /** Puede crear/editar/eliminar datos operativos (false para Observador). */
  canWriteOps: boolean;
  /** Si SLA está activo en la configuración global (oculta indicativos SLA cuando false). */
  slaEnabled: boolean;
  updateUserPreferences: (prefs: UserPreferences) => void;
  clearMustChangePassword: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/** Mensaje que se muestra en el login cuando el servidor cerró la sesión. */
const FORCED_LOGOUT_MESSAGES: Record<string, string> = {
  deactivated: 'Tu cuenta fue desactivada por un administrador.\nInicia sesión con otra cuenta si necesitas acceso.',
  revoked: 'Un administrador cerró tus sesiones abiertas.\nVuelve a iniciar sesión.',
  password_reset: 'Un administrador restableció tu contraseña.\nInicia sesión con la contraseña nueva.',
};

/** Sesión de una versión anterior (token en localStorage): datos para pintar mientras se migra. */
function userFromLegacyToken(): User | null {
  const legacy = readLegacyToken();
  if (!legacy) return null;
  try {
    const decoded = jwtDecode<{ userId?: string; role?: string }>(legacy);
    if (!decoded.userId || !decoded.role) return null;
    return { userId: decoded.userId, id: decoded.userId, role: decoded.role };
  } catch {
    return null;
  }
}

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(() => readCachedUser() ?? userFromLegacyToken());
  const [permissions, setPermissions] = useState<Record<string, boolean>>({});
  const [mustChangePassword, setMustChangePassword] = useState(false);
  /** Identifica la sesión actual: cambia al iniciar/cerrar sesión (no con cada cambio de datos). */
  const sessionUserId = user?.userId ?? null;

  const loadPermissions = async () => {
    try {
      const perms = await getMyPermissions();
      setPermissions(perms);
    } catch (err) {
      console.error('Error loading permissions', err);
    }
  };

  const resetLocalSession = useCallback(() => {
    clearCachedSession();
    void clearReadCache();
    setUser(null);
    setPermissions({});
    setSocketAuth(false);
    setMustChangePassword(false);
  }, []);

  const logout = useCallback(() => {
    // Se avisa al servidor para que borre la cookie; aunque falle (sin red) se sale igual.
    void api.post('/auth/logout').catch(() => {});
    resetLocalSession();
  }, [resetLocalSession]);

  // Mantener en el navegador solo lo no sensible (id, rol, nombre).
  useEffect(() => {
    if (user) writeCachedUser(user);
  }, [user]);

  // Preferencias globales de fecha y hora (Configuración → Fecha y hora).
  useEffect(() => {
    if (!sessionUserId) return;
    let cancelled = false;
    api.get('/settings/preferences')
      .then((response) => {
        if (!cancelled) setDateTimePreferences(response.data);
      })
      .catch(() => { /* se usan los valores por defecto */ });
    return () => { cancelled = true; };
  }, [sessionUserId]);

  useEffect(() => {
    if (!sessionUserId) {
      // Los permisos ya los limpió resetLocalSession; aquí solo se suelta el socket.
      setSocketAuth(false);
      return;
    }
    let cancelled = false;
    const start = async () => {
      // Versiones ≤ 1.128 guardaban el token en localStorage: se cambia por la cookie.
      const ok = await ensureLegacySessionMigrated();
      if (!ok) {
        if (!cancelled) resetLocalSession();
        return;
      }
      if (cancelled) return;
      void loadPermissions();
      setSocketAuth(true);
      // Replay de la cola offline del usuario apenas hay sesión (separación por usuario).
      if (navigator.onLine) {
        void syncOfflineQueue();
      }
      getMe().then((fullUser) => {
        if (cancelled) return;
        setUser(prev => prev ? {
          ...prev,
          name: fullUser.name || prev.name,
          email: fullUser.email || prev.email,
          role: fullUser.role || prev.role,
          preferences: fullUser.preferences,
          must_change_password: fullUser.must_change_password,
          sla_enabled: fullUser.sla_enabled,
          id: fullUser.id,
        } : prev);
        if (fullUser.must_change_password) {
          setMustChangePassword(true);
        }
      }).catch(err => console.error("Error fetching me", err));
    };
    void start();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionUserId]);

  useEffect(() => {
    if (!sessionUserId) return;
    const onUserRefresh = () => {
      getMe()
        .then((fullUser) => {
          setUser((prev) =>
            prev
              ? {
                  ...prev,
                  preferences: fullUser.preferences,
                  sla_enabled: fullUser.sla_enabled,
                }
              : prev
          );
        })
        .catch(() => {});
    };
    socket.on('refresh_settings', onUserRefresh);
    return () => {
      socket.off('refresh_settings', onUserRefresh);
    };
  }, [sessionUserId]);

  // Cambios de rol/permisos aplicados por un administrador: se reflejan al
  // momento sin cerrar sesión (rol nuevo + permisos recargados).
  useEffect(() => {
    if (!sessionUserId) return;
    const onSessionRefresh = (payload: {
      id?: string; name?: string; email?: string; role?: string;
    }) => {
      if (!payload?.id) return;
      const uid = payload.id;
      const newRole = payload.role;
      const newName = payload.name;
      const newEmail = payload.email;
      setUser((prev) => {
        if (!prev || (prev.id !== uid && prev.userId !== uid)) return prev;
        return {
          ...prev,
          id: uid,
          userId: uid,
          role: newRole ?? prev.role,
          name: newName ?? prev.name,
          email: newEmail ?? prev.email,
        };
      });
      void loadPermissions();
    };
    const onForceLogout = (payload?: { reason?: string }) => {
      try {
        sessionStorage.setItem(
          POST_WIPE_MESSAGE_KEY,
          FORCED_LOGOUT_MESSAGES[payload?.reason || ''] || FORCED_LOGOUT_MESSAGES.deactivated
        );
      } catch {
        /* ignore */
      }
      logout();
    };
    // Otra sesión de esta cuenta cerró las demás o cambió la contraseña: comprobar si esta
    // sigue valiendo (si no, el 401 de /users/me la cierra y lleva al login).
    const onSessionCheck = () => {
      getMe().catch(() => {});
    };
    socket.on('user_session_refresh', onSessionRefresh);
    socket.on('force_logout', onForceLogout);
    socket.on('session_check', onSessionCheck);
    return () => {
      socket.off('user_session_refresh', onSessionRefresh);
      socket.off('force_logout', onForceLogout);
      socket.off('session_check', onSessionCheck);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionUserId]);

  const login = (userData: LoginUserData) => {
    try { localStorage.removeItem(LEGACY_TOKEN_KEY); } catch { /* ignore */ }
    const next: User = {
      userId: userData.id || userData.userId || '',
      role: userData.role,
      name: userData.name,
      email: userData.email,
      preferences: userData.preferences,
      must_change_password: userData.must_change_password,
      sla_enabled: userData.sla_enabled,
      id: userData.id,
    };
    writeCachedUser(next);
    setUser(next);
    if (userData.must_change_password) {
      setMustChangePassword(true);
    }
  };

  const hasPermission = (permission: string): boolean => {
    if (user?.role === 'ADMINISTRADOR' && Object.keys(permissions).length === 0) {
      return true;
    }
    return !!permissions[permission];
  };

  const updateUserPreferences = (prefs: UserPreferences) => {
    setUser(prev => prev ? { ...prev, preferences: prefs } : prev);
  };

  const clearMustChangePassword = () => {
    setMustChangePassword(false);
    setUser(prev => prev ? { ...prev, must_change_password: false } : prev);
  };

  const isObserver = user?.role === 'OBSERVADOR';
  const canWriteOps = !!user && user.role !== 'OBSERVADOR';
  const slaEnabled = user?.sla_enabled !== false;

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        mustChangePassword,
        login,
        logout,
        hasPermission,
        isObserver,
        canWriteOps,
        slaEnabled,
        updateUserPreferences,
        clearMustChangePassword,
      }}
    >
      {children}
      <MustChangePasswordModal
        isOpen={!!user && mustChangePassword}
        onSuccess={clearMustChangePassword}
      />
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
