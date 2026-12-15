import axiosInstance from './axios';

// Interfaces for Models
export interface ItemCategory {
  id: string;
  internal_id: string;
  name: string;
  icon_url?: string;
  is_active: boolean;
}

export interface ItemLocation {
  id: string;
  internal_id: string;
  name: string;
  icon_url?: string;
  is_active: boolean;
}

export interface Vendor {
  id: string;
  internal_id: string;
  name: string;
  logo_url?: string;
  website_url?: string;
  phone?: string;
  email?: string;
  address?: string;
  is_active: boolean;
}

export interface Item {
  id: string;
  internal_code: string;
  name: string;
  description?: string;
  image_url?: string;
  category_id?: string;
  category?: ItemCategory;
  vendor_id?: string;
  vendor?: Vendor;
  location_id?: string;
  location?: ItemLocation;
  purchase_cost?: number;
  stock: number;
  minimum_inventory: number;
  is_active: boolean;
  uom: string;
  qty_mode?: 'INTEGER' | 'DECIMAL';
}

export interface InventoryTransaction {
  id: string;
  item_id: string;
  item?: Item;
  user_id: string;
  user?: { id: string; name: string; email: string };
  amount: number;
  reason: string;
  /** Costo unitario al momento del movimiento. */
  unit_cost?: number | null;
  created_at: string;
}

export interface InventorySummary {
  total_items: number;
  low_stock_count: number;
  /** Valor total del inventario (stock × costo unitario). */
  total_value?: number;
}

export interface TransactionsSummary {
  totalIn: number;
  totalOut: number;
  countIn: number;
  countOut: number;
}

// Categories
export const getCategories = async (): Promise<ItemCategory[]> => {
  const response = await axiosInstance.get<ItemCategory[]>('/inventory/categories');
  return response.data;
};

export const createCategory = async (data: Partial<ItemCategory>) => {
  const response = await axiosInstance.post<ItemCategory>('/inventory/categories', data);
  return response.data;
};

export const updateCategory = async (id: string, data: Partial<ItemCategory>) => {
  const response = await axiosInstance.patch<ItemCategory>(`/inventory/categories/${id}`, data);
  return response.data;
};

export const deleteCategory = async (id: string) => {
  await axiosInstance.delete(`/inventory/categories/${id}`);
};

// Locations
export const getLocations = async () => {
  const response = await axiosInstance.get<ItemLocation[]>('/inventory/locations');
  return response.data;
};

export const createLocation = async (data: Partial<ItemLocation>) => {
  const response = await axiosInstance.post<ItemLocation>('/inventory/locations', data);
  return response.data;
};

export const updateLocation = async (id: string, data: Partial<ItemLocation>) => {
  const response = await axiosInstance.patch<ItemLocation>(`/inventory/locations/${id}`, data);
  return response.data;
};

export const deleteLocation = async (id: string) => {
  await axiosInstance.delete(`/inventory/locations/${id}`);
};

// Vendors
export const getVendors = async () => {
  const response = await axiosInstance.get<Vendor[]>('/inventory/vendors');
  return response.data;
};

export const createVendor = async (data: Partial<Vendor> | FormData) => {
  const response = await axiosInstance.post<Vendor>('/inventory/vendors', data);
  return response.data;
};

export const updateVendor = async (id: string, data: Partial<Vendor> | FormData) => {
  const response = await axiosInstance.patch<Vendor>(`/inventory/vendors/${id}`, data);
  return response.data;
};

export const deleteVendor = async (id: string) => {
  await axiosInstance.delete(`/inventory/vendors/${id}`);
};

// ==========================================
// IMAGE SEARCH (WEB)
// ==========================================
export const searchImagesWeb = async (query: string): Promise<Array<{url: string, title: string}>> => {
  const response = await axiosInstance.get('/inventory/images/search', { params: { q: query } });
  return response.data;
};

// Items
export type ItemListParams = {
  page?: number;
  limit?: number;
  q?: string;
  categoryId?: string;
  locationId?: string;
  vendorId?: string;
  critical?: boolean;
  /** Refacciones asignadas a al menos un equipo crítico. */
  criticalAsset?: boolean;
  /** Solo descontinuados (is_active = false). */
  discontinued?: boolean;
  /** active = solo activos · discontinued = solo descontinuados · all = todos (por defecto del servidor). */
  status?: ItemStatusFilter;
  noVendor?: boolean;
  /** Campo personalizado (clave) y valor a filtrar (M-8). */
  cf?: string;
  cfv?: string;
};

export type ItemStatusFilter = 'active' | 'discontinued' | 'all';

export type PaginatedItems = {
  data: Item[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  /** Con status=active y búsqueda: descontinuados que coinciden y quedaron ocultos. */
  hiddenDiscontinued?: number;
};

export const getItems = async (params?: ItemListParams) => {
  const response = await axiosInstance.get('/inventory/items', {
    params: params
      ? {
          ...params,
          critical: params.critical ? '1' : undefined,
          criticalAsset: params.criticalAsset ? '1' : undefined,
          discontinued: params.discontinued ? '1' : undefined,
          noVendor: params.noVendor ? '1' : undefined,
        }
      : undefined,
  });
  if (response.data?.data && Array.isArray(response.data.data)) return response.data.data as Item[];
  return response.data as Item[];
};

export const getItemsPage = async (
  params: ItemListParams = {},
  signal?: AbortSignal
): Promise<PaginatedItems> => {
  const response = await axiosInstance.get('/inventory/items', {
    params: {
      page: params.page ?? 1,
      limit: params.limit ?? 20,
      ...params,
      critical: params.critical ? '1' : undefined,
      criticalAsset: params.criticalAsset ? '1' : undefined,
      discontinued: params.discontinued ? '1' : undefined,
      noVendor: params.noVendor ? '1' : undefined,
    },
    signal,
  });
  if (response.data?.data && Array.isArray(response.data.data)) return response.data;
  const data = response.data as Item[];
  return {
    data,
    total: data.length,
    page: 1,
    limit: data.length || 20,
    totalPages: 1,
  };
};

export const getItemById = async (id: string): Promise<Item | null> => {
  try {
    const response = await axiosInstance.get<Item>(`/inventory/items/${id}`);
    return response.data;
  } catch {
    return null;
  }
};

export interface ItemAssetUsage {
  id: string;
  quantity: number;
  asset: {
    id: string;
    name: string;
    internal_code: string;
    status: string;
    is_critical: boolean;
    zone?: { id: string; name: string } | null;
  };
}

/** Equipos que tienen asignado este repuesto (tabla AssetPart). */
export const getItemAssets = async (id: string): Promise<ItemAssetUsage[]> => {
  const response = await axiosInstance.get<ItemAssetUsage[]>(`/inventory/items/${id}/assets`);
  return response.data;
};

export interface ItemFile {
  id: string;
  item_id: string;
  file_url: string;
  file_name: string;
  mime_type?: string | null;
  size?: number | null;
  uploaded_by?: { id: string; name: string } | null;
  created_at: string;
}

export const getItemFiles = async (id: string): Promise<ItemFile[]> => {
  const response = await axiosInstance.get<ItemFile[]>(`/inventory/items/${id}/files`);
  return response.data;
};

export const uploadItemFile = async (id: string, file: File): Promise<ItemFile> => {
  const formData = new FormData();
  formData.append('file', file);
  const response = await axiosInstance.post<ItemFile>(`/inventory/items/${id}/files`, formData);
  return response.data;
};

export const deleteItemFile = async (id: string, fileId: string): Promise<void> => {
  await axiosInstance.delete(`/inventory/items/${id}/files/${fileId}`);
};

export const createItem = async (formData: FormData) => {
  const response = await axiosInstance.post<Item>('/inventory/items', formData);
  return response.data;
};

export const updateItem = async (id: string, formData: FormData) => {
  const response = await axiosInstance.patch<Item>(`/inventory/items/${id}`, formData);
  return response.data;
};

export const deleteItem = async (id: string, deleteMovements = false) => {
  await axiosInstance.delete(`/inventory/items/${id}`, {
    params: deleteMovements ? { deleteMovements: '1' } : undefined,
  });
};

// Summary
export const getInventorySummary = async (signal?: AbortSignal): Promise<InventorySummary> => {
  const response = await axiosInstance.get('/inventory/summary', { signal });
  return response.data;
};

// Transactions
export type TransactionListParams = {
  page?: number;
  limit?: number;
  itemId?: string;
  movement?: 'IN' | 'OUT' | 'ALL';
  q?: string;
  startDate?: string;
  endDate?: string;
};

export type PaginatedTransactions = {
  data: InventoryTransaction[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
};

export const getTransactions = async (
  params?: TransactionListParams
): Promise<InventoryTransaction[]> => {
  const response = await axiosInstance.get('/inventory/transactions', {
    params: params
      ? {
          ...params,
          movement: params.movement && params.movement !== 'ALL' ? params.movement : undefined,
        }
      : undefined,
  });
  if (response.data?.data && Array.isArray(response.data.data)) return response.data.data;
  return response.data;
};

export const getTransactionsPage = async (
  params: TransactionListParams = {}
): Promise<PaginatedTransactions> => {
  const response = await axiosInstance.get('/inventory/transactions', {
    params: {
      page: params.page ?? 1,
      limit: params.limit ?? 20,
      ...params,
      movement: params.movement && params.movement !== 'ALL' ? params.movement : undefined,
    },
  });
  if (response.data?.data && Array.isArray(response.data.data)) return response.data;
  const data = response.data as InventoryTransaction[];
  return { data, total: data.length, page: 1, limit: data.length || 20, totalPages: 1 };
};

export const createTransaction = async (data: {
  item_id: string;
  amount: number;
  reason: string;
  client_request_id?: string;
  /** Si viene, el movimiento queda ligado al costo de esa orden. */
  work_order_id?: string;
}) => {
  const response = await axiosInstance.post<{
    transaction: InventoryTransaction;
    stock_actual: number;
    offline?: boolean;
    idempotent?: boolean;
  }>('/inventory/transactions', data);
  return response.data;
};

export const deleteTransaction = async (id: string) => {
  await axiosInstance.delete(`/inventory/transactions/${id}`);
};

/** Flujo de costos (total entrado / salido) según los filtros. */
export const getTransactionsSummary = async (
  params?: Omit<TransactionListParams, 'page' | 'limit'>
): Promise<TransactionsSummary> => {
  const response = await axiosInstance.get('/inventory/transactions/summary', {
    params: params
      ? {
          ...params,
          movement: params.movement && params.movement !== 'ALL' ? params.movement : undefined,
        }
      : undefined,
  });
  return response.data;
};

/** ¿La empresa muestra los repuestos descontinuados por defecto? (Configuración → Características). */
export const getInventoryShowDiscontinued = async (): Promise<boolean> => {
  try {
    const res = await axiosInstance.get('/settings/preferences');
    return res.data?.inventory_show_discontinued === true;
  } catch {
    return false;
  }
};
