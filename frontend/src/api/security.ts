import api from './axios';

export type LoginEventType =
  | 'LOGIN_OK'
  | 'BAD_PASSWORD'
  | 'UNKNOWN_USER'
  | 'INACTIVE'
  | 'RATE_LIMITED'
  | 'LOGOUT'
  | 'LOGOUT_OTHERS'
  | 'PASSWORD_CHANGED'
  | 'SESSIONS_REVOKED';

/** Texto en español de cada tipo de evento. */
export const LOGIN_EVENT_LABEL: Record<LoginEventType, string> = {
  LOGIN_OK: 'Inicio de sesión',
  BAD_PASSWORD: 'Contraseña incorrecta',
  UNKNOWN_USER: 'Usuario inexistente',
  INACTIVE: 'Cuenta dada de baja',
  RATE_LIMITED: 'Bloqueado por exceso de intentos',
  LOGOUT: 'Cerró sesión',
  LOGOUT_OTHERS: 'Cerró sesión en otros dispositivos',
  PASSWORD_CHANGED: 'Cambió su contraseña',
  SESSIONS_REVOKED: 'Un administrador cerró sus sesiones',
};

export interface MyLoginEvent {
  id: string;
  event: LoginEventType;
  success: boolean;
  ip: string | null;
  device: string;
  created_at: string;
}

export interface AdminLoginEvent extends MyLoginEvent {
  identifier: string | null;
  user_agent: string | null;
  user: { id: string; name: string; email: string; is_active: boolean } | null;
}

export interface LoginEventsPage {
  days: number;
  page: number;
  pageSize: number;
  total: number;
  summary: {
    logins: number;
    failed: number;
    activeUsers: number;
    topFailed: { userId: string | null; name: string; count: number }[];
  };
  events: AdminLoginEvent[];
}

export const getMyLogins = async (): Promise<MyLoginEvent[]> => (await api.get<MyLoginEvent[]>('/auth/my-logins')).data;

export const logoutOtherDevices = async (): Promise<string> =>
  (await api.post<{ message: string }>('/auth/logout-others')).data.message;

export const getLoginEvents = async (params: {
  days: number;
  page: number;
  onlyFailed?: boolean;
  q?: string;
  userId?: string;
}): Promise<LoginEventsPage> =>
  (
    await api.get<LoginEventsPage>('/security/login-events', {
      params: {
        days: params.days,
        page: params.page,
        onlyFailed: params.onlyFailed ? '1' : undefined,
        q: params.q || undefined,
        userId: params.userId || undefined,
      },
    })
  ).data;

export const revokeUserSessions = async (userId: string): Promise<string> =>
  (await api.post<{ message: string }>(`/security/users/${userId}/revoke-sessions`)).data.message;
