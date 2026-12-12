import api from './axios';
import type { BackupSchedule } from './backupSettings';

export interface SheetsImportLastRun {
  at: string;
  status: 'ok' | 'error' | 'skipped';
  message: string;
}

export interface SheetsImportSchedule {
  enabled: boolean;
  schedule: BackupSchedule;
  use_google_drive: boolean;
  skip_assets: boolean;
  notify_success: boolean;
  updated_at: string | null;
  updated_by: string | null;
  last_run: SheetsImportLastRun | null;
}

export interface SheetsSchedulePayload {
  settings: SheetsImportSchedule;
  label: string;
  next_run: string | null;
  timezone: string;
  allowed_every_hours: number[];
  drive_configured: boolean;
  backup_label: string;
  backup_schedule: BackupSchedule;
  backup_clash: boolean;
  message?: string;
}

const headers = (devPassword: string) => ({ 'x-dev-password': devPassword });

export const getSheetsSchedule = async (devPassword: string): Promise<SheetsSchedulePayload> => {
  const { data } = await api.get<SheetsSchedulePayload>('/dev/sheets-schedule', { headers: headers(devPassword) });
  return data;
};

export const saveSheetsSchedule = async (
  settings: Pick<SheetsImportSchedule, 'enabled' | 'schedule' | 'use_google_drive' | 'skip_assets' | 'notify_success'>,
  devPassword: string
): Promise<SheetsSchedulePayload> => {
  const { data } = await api.put<SheetsSchedulePayload>(
    '/dev/sheets-schedule',
    { settings },
    { headers: headers(devPassword), timeout: 30_000 }
  );
  return data;
};
