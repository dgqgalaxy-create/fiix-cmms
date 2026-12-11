import api from './axios';

export type ReviewOrigin = 'APPSHEET' | 'OT' | 'OFFLINE' | 'CONTEO' | 'APP';

export type ReviewMovement = {
  id: string;
  created_at: string;
  amount: number;
  reason: string;
  user_name: string;
  origin: ReviewOrigin;
  removable: boolean;
};

type ReviewItem = { item_id: string; code: string; name: string; stock: number };

export type InventoryReview = {
  generated_at: string;
  stock_mismatches: Array<ReviewItem & { ledger: number; diff: number }>;
  legacy_copies: Array<ReviewItem & { copy: ReviewMovement; original: ReviewMovement }>;
  double_captures: Array<ReviewItem & { movements: ReviewMovement[] }>;
};

export const ORIGIN_LABELS: Record<ReviewOrigin, string> = {
  APPSHEET: 'AppSheet',
  OT: 'Orden de trabajo',
  OFFLINE: 'App (sin conexión)',
  CONTEO: 'Conteo físico',
  APP: 'App',
};

export const getInventoryReview = async (): Promise<InventoryReview> =>
  (await api.get<InventoryReview>('/inventory/review')).data;

export const recalcInventoryStock = async (codes?: string[]): Promise<{ fixed: number }> =>
  (await api.post('/inventory/review/recalc', codes ? { codes } : {})).data;

export const removeDuplicateMovements = async (ids: string[]): Promise<{ removed: number }> =>
  (await api.post('/inventory/review/remove-movements', { ids })).data;
