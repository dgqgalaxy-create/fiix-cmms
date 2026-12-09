import api from './axios';

export type BackupHealthLevel = 'ok' | 'warn' | 'error' | 'unknown';

export interface BackupRunStatus {
  at: string;
  success: boolean;
  message: string;
  db_file: string | null;
  db_bytes: number | null;
  total_bytes: number | null;
  duration_sec: number;
  trigger: 'cron' | 'manual' | 'update';
}

export interface BackupMirrorStatus {
  at: string;
  success: boolean;
  dir: string;
  copied: string[];
  message: string;
  same_disk: boolean;
}

export interface BackupCounts {
  users: number;
  workOrders: number;
  items: number;
  tables: number;
}

export interface BackupVerifyStatus {
  at: string;
  success: boolean;
  file: string | null;
  backup_at: string | null;
  message: string;
  restored: BackupCounts | null;
  live: BackupCounts | null;
  duration_sec: number;
}

export interface BackupHealth {
  level: BackupHealthLevel;
  /** Frecuencia configurada («diario a las 02:15»). */
  schedule_label?: string;
  headline: string;
  issues: string[];
  hours_since_backup: number | null;
  days_since_verify: number | null;
  mirror_configured: boolean;
  verify_running?: boolean;
  status: {
    last_backup?: BackupRunStatus;
    last_success_backup?: BackupRunStatus;
    last_mirror?: BackupMirrorStatus;
    last_verify?: BackupVerifyStatus;
    last_success_verify?: BackupVerifyStatus;
  };
}

/** Estado de los respaldos (solo Administrador). */
export const getBackupHealth = async (): Promise<BackupHealth> => {
  const { data } = await api.get<BackupHealth>('/system/backup-status');
  return data;
};

export interface ErrorEventRow {
  id: string;
  fingerprint: string;
  source: 'server' | 'client';
  kind: string;
  message: string;
  stack: string | null;
  path: string | null;
  method: string | null;
  status: number | null;
  count: number;
  users_affected: number;
  last_user_id: string | null;
  last_user_name: string | null;
  user_agent: string | null;
  release: string | null;
  first_seen: string;
  last_seen: string;
  resolved: boolean;
  resolved_at: string | null;
}

export interface ErrorEventsPage {
  page: number;
  pageSize: number;
  total: number;
  release: string;
  summary: { open: number; last24h: number; newLast24h: number };
  errors: ErrorEventRow[];
}

/** Errores del sistema agrupados (solo Administrador). */
export const getErrorEvents = async (params: {
  status: 'open' | 'resolved' | 'all';
  source?: 'server' | 'client' | '';
  q?: string;
  page: number;
}): Promise<ErrorEventsPage> =>
  (
    await api.get<ErrorEventsPage>('/system/errors', {
      params: { status: params.status, source: params.source || undefined, q: params.q || undefined, page: params.page },
    })
  ).data;

export const setErrorResolved = async (id: string, resolved: boolean): Promise<void> => {
  await api.post(`/system/errors/${id}/${resolved ? 'resolve' : 'reopen'}`);
};

export const resolveAllErrors = async (): Promise<number> =>
  (await api.post<{ count: number }>('/system/errors/resolve-all')).data.count;
