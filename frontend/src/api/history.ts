import api from './axios';

/** Un cambio dentro de una entrada del historial (campo, valor anterior y nuevo). */
export type HistoryChange = { campo: string; antes: unknown; despues: unknown };

export type HistoryEntry = {
  id: string;
  created_at: string;
  user_name: string | null;
  action: string;
  summary: string;
  changes: HistoryChange[];
};

/** Historial de cambios de un repuesto o activo (quién cambió qué y cuándo). */
export const getChangeHistory = async (kind: 'item' | 'asset', id: string): Promise<HistoryEntry[]> =>
  (await api.get<HistoryEntry[]>(`/audit/history/${kind}/${id}`)).data;
