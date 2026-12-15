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
  | 'SESSIONS_REVOKED'
  | 'BAD_2FA_CODE'
  | 'RECOVERY_CODE_USED'
  | 'TWO_FACTOR_ENABLED'
  | 'TWO_FACTOR_DISABLED'
  | 'TWO_FACTOR_RESET';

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
  BAD_2FA_CODE: 'Código de verificación incorrecto',
  RECOVERY_CODE_USED: 'Entró con un código de recuperación',
  TWO_FACTOR_ENABLED: 'Activó la verificación en dos pasos',
  TWO_FACTOR_DISABLED: 'Quitó la verificación en dos pasos',
  TWO_FACTOR_RESET: 'Un administrador quitó su verificación en dos pasos',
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

/** Verificación en dos pasos de la propia cuenta (M-11). */
export type TwoFactorStatus = { enabled: boolean; recovery_codes_left: number };

export const getTwoFactorStatus = async (): Promise<TwoFactorStatus> => (await api.get<TwoFactorStatus>('/auth/2fa')).data;

export const startTwoFactorSetup = async (password: string): Promise<{ secret: string; otpauth_uri: string }> =>
  (await api.post('/auth/2fa/setup', { password })).data;

export const enableTwoFactor = async (code: string): Promise<{ recovery_codes: string[] }> =>
  (await api.post('/auth/2fa/enable', { code })).data;

export const disableTwoFactor = async (password: string): Promise<void> => {
  await api.post('/auth/2fa/disable', { password });
};

export const regenerateRecoveryCodes = async (password: string): Promise<{ recovery_codes: string[] }> =>
  (await api.post('/auth/2fa/recovery-codes', { password })).data;

/** Administrador: quitar la verificación en dos pasos de una cuenta (perdió el celular). */
export const resetUserTwoFactor = async (userId: string): Promise<void> => {
  await api.post(`/users/${userId}/reset-2fa`);
};
