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
