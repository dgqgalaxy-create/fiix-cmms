import api from './axios';

export type BackupScheduleMode = 'daily' | 'hours' | 'weekly';

export interface BackupSchedule {
  mode: BackupScheduleMode;
  time: string;
  every_hours: number;
  weekdays: number[];
}

export interface BackupDestination {
  dir: string | null;
  keep_days: number;
  mount_point: string | null;
  label: string | null;
}

export interface BackupSettings {
  schedule: BackupSchedule;
  primary: BackupDestination;
  mirror: BackupDestination & { enabled: boolean };
  updated_at: string | null;
  updated_by: string | null;
}

export interface BackupDrive {
  mount_point: string;
  device: string;
  fs_type: string;
  label: string;
  total_bytes: number | null;
  free_bytes: number | null;
  same_disk_as_server: boolean;
  suggested_dir: string;
  kind: 'server' | 'external';
}

export interface BackupSettingsPayload {
  settings: BackupSettings;
  home_dir: string;
  primary_dir: string;
  mirror_dir: string | null;
  cron: string;
  schedule_label: string;
  expected_gap_hours: number;
  next_run: string | null;
  timezone: string;
  allowed_every_hours: number[];
  last_backup_bytes: number | null;
  primary_kept: number;
  mirror_kept: number;
  drives: BackupDrive[];
  host_mounts_visible: boolean;
  in_docker: boolean;
  message?: string;
}

export interface DestinationCheck {
  ok: boolean;
  dir: string;
  message: string;
  free_bytes: number | null;
  total_bytes: number | null;
  same_disk_as_server: boolean | null;
  required_mount: string | null;
}

const headers = (devPassword: string) => ({ 'x-dev-password': devPassword });

export const getBackupSettings = async (devPassword: string): Promise<BackupSettingsPayload> => {
  const { data } = await api.get<BackupSettingsPayload>('/dev/backups/settings', { headers: headers(devPassword) });
  return data;
};

export const saveBackupSettings = async (
  settings: Pick<BackupSettings, 'schedule' | 'primary' | 'mirror'>,
  devPassword: string
): Promise<BackupSettingsPayload> => {
  const { data } = await api.put<BackupSettingsPayload>(
    '/dev/backups/settings',
    { settings },
    { headers: headers(devPassword), timeout: 30_000 }
  );
  return data;
};

export const testBackupDestination = async (dir: string, devPassword: string): Promise<DestinationCheck> => {
  const { data } = await api.post<DestinationCheck>(
    '/dev/backups/test-destination',
    { dir },
    { headers: headers(devPassword), timeout: 30_000 }
  );
  return data;
};

const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** Igual que describeSchedule del servidor, para la vista previa mientras se edita. */
export function describeSchedule(schedule: BackupSchedule): string {
  if (schedule.mode === 'hours') return `cada ${schedule.every_hours} h (desde las ${schedule.time})`;
  if (schedule.mode === 'weekly') {
    const names = [...schedule.weekdays].sort().map((d) => DAY_NAMES[d]);
    if (!names.length) return 'ningún día elegido';
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}` : names[0];
    return `${list} a las ${schedule.time}`;
  }
  return `diario a las ${schedule.time}`;
}

/** Cuántos respaldos se acumulan (para estimar el espacio que ocupan). */
export function backupsKept(schedule: BackupSchedule, keepDays: number): number {
  const perDay =
    schedule.mode === 'hours' ? 24 / schedule.every_hours : schedule.mode === 'weekly' ? schedule.weekdays.length / 7 : 1;
  return Math.max(1, Math.ceil(perDay * keepDays));
}
