import api from './axios';

/** Actualización del sistema desde la app (solo Administrador; ver backend utils/systemUpdater.ts). */

export type UpdateStep = 'waiting' | 'prepare' | 'download' | 'backup' | 'build' | 'verify';

export type UpdaterStatus = {
  agentInstalled: boolean;
  pending: { id: string; version: string; from: string; requested_by: string; requested_at: string; picked: boolean } | null;
  pendingStale: boolean;
  status: {
    id: string;
    state: 'running' | 'success' | 'failed';
    version_from?: string;
    version_to?: string;
    started_at?: string;
    finished_at?: string;
    message?: string;
  } | null;
  statusRequest: { id: string; version: string; requested_by: string; requested_at: string } | null;
  step: UpdateStep | null;
  inProgress: boolean;
  logTail: string[];
  deployed: string;
};

export type UpdateNotes = {
  deployed: string;
  target: string | null;
  notes: { version: string; text: string }[];
};

export async function getUpdaterStatus(): Promise<UpdaterStatus> {
  const { data } = await api.get<UpdaterStatus>('/updater/status');
  return data;
}

export async function getUpdateNotes(): Promise<UpdateNotes> {
  const { data } = await api.get<UpdateNotes>('/updater/notes');
  return data;
}

export async function requestSystemUpdate(password: string, version: string): Promise<{ id: string; version: string }> {
  const { data } = await api.post<{ id: string; version: string }>('/updater/request', { password, version });
  return data;
}

export async function cancelSystemUpdate(): Promise<void> {
  await api.post('/updater/cancel');
}

export const updaterErrorMessage = (error: unknown, fallback: string): string =>
  (error as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;

export const UPDATE_STEPS: { id: UpdateStep; label: string }[] = [
  { id: 'waiting', label: 'Solicitud enviada al servidor' },
  { id: 'prepare', label: 'Preparando' },
  { id: 'download', label: 'Descargando la versión nueva' },
  { id: 'backup', label: 'Respaldando la base de datos' },
  { id: 'build', label: 'Instalando la versión nueva (lo más tardado)' },
  { id: 'verify', label: 'Reiniciando y comprobando que todo funcione' },
];
