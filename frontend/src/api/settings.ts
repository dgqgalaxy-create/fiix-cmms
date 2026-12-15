import api from './axios';
import type { QtyMode } from '../utils/qtyMode';

export interface UnitOfMeasure {
  id: string;
  name: string;
  is_active: boolean;
  default_qty_mode?: QtyMode;
}

export const getUoms = async (): Promise<UnitOfMeasure[]> => {
  const response = await api.get('/settings/uom');
  return response.data;
};

export const createUom = async (
  name: string,
  default_qty_mode: QtyMode = 'INTEGER'
): Promise<UnitOfMeasure> => {
  const response = await api.post('/settings/uom', { name, default_qty_mode });
  return response.data;
};

export const updateUom = async (
  id: string,
  data: { name?: string; default_qty_mode?: QtyMode }
): Promise<UnitOfMeasure> => {
  const response = await api.patch(`/settings/uom/${id}`, data);
  return response.data;
};

export const deleteUom = async (id: string): Promise<{ success: boolean }> => {
  const response = await api.delete(`/settings/uom/${id}`);
  return response.data;
};

/** Botón de Compras hacia el sistema externo de la empresa (null = sin botón). */
export type PurchaseLink = { url: string | null; label: string | null };

export const getPurchaseLink = async (): Promise<PurchaseLink> =>
  (await api.get<PurchaseLink>('/settings/purchase-link')).data;

export const savePurchaseLink = async (url: string, label: string): Promise<PurchaseLink> =>
  (await api.put<PurchaseLink>('/settings/purchase-link', { url, label })).data;
