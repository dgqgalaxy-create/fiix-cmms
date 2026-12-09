/**
 * Plan de borradores de OC a partir de los repuestos en stock bajo.
 *
 * Función pura: la usan la vista previa (GET) y la creación (POST), así lo que el usuario
 * ve antes de confirmar es exactamente lo que se crea.
 */
export type LowStockItemInput = {
  id: string;
  internal_code: string;
  name: string;
  uom: string | null;
  stock: number;
  minimum_inventory: number;
  purchase_cost: number | null;
  qty_mode?: string | null;
  vendor_id: string | null;
  vendor?: { id: string; name: string } | null;
};

export type PlannedLine = {
  item_id: string;
  internal_code: string;
  name: string;
  uom: string | null;
  stock: number;
  minimum_inventory: number;
  quantity: number;
  unit_cost: number;
  line_total: number;
};

export type PlannedDraft = {
  vendor: { id: string; name: string };
  lines: PlannedLine[];
  total: number;
};

export type SkippedItem = {
  id: string;
  internal_code: string;
  name: string;
  uom: string | null;
  stock: number;
  minimum_inventory: number;
  /** Folios de las OC abiertas donde ya está (solo en «ya en OC»). */
  open_po_folios?: number[];
};

export type LowStockDraftPlan = {
  drafts: PlannedDraft[];
  skipped_no_vendor: SkippedItem[];
  skipped_already_on_po: SkippedItem[];
  summary: { critical: number; drafts: number; items_included: number; items_skipped: number; total: number };
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Cantidad a pedir: lo que falta para llegar al mínimo (al menos 1; entero si el repuesto lo exige). */
export function draftQuantity(item: Pick<LowStockItemInput, 'stock' | 'minimum_inventory' | 'qty_mode'>): number {
  let qty = Math.max(item.minimum_inventory - item.stock, 1);
  if (item.qty_mode === 'INTEGER') qty = Math.max(Math.ceil(qty), 1);
  return round2(qty);
}

export function buildLowStockDraftPlan(
  items: LowStockItemInput[],
  openPoFoliosByItem: Map<string, number[]>
): LowStockDraftPlan {
  const critical = items.filter((item) => item.stock <= item.minimum_inventory);
  const skippedNoVendor: SkippedItem[] = [];
  const skippedAlreadyOnPo: SkippedItem[] = [];
  const byVendor = new Map<string, PlannedDraft>();

  const skipped = (item: LowStockItemInput): SkippedItem => ({
    id: item.id,
    internal_code: item.internal_code,
    name: item.name,
    uom: item.uom,
    stock: item.stock,
    minimum_inventory: item.minimum_inventory,
  });

  for (const item of critical) {
    const folios = openPoFoliosByItem.get(item.id);
    if (folios && folios.length > 0) {
      skippedAlreadyOnPo.push({ ...skipped(item), open_po_folios: [...folios].sort((a, b) => a - b) });
      continue;
    }
    if (!item.vendor_id) {
      skippedNoVendor.push(skipped(item));
      continue;
    }
    const draft = byVendor.get(item.vendor_id) ?? {
      vendor: { id: item.vendor_id, name: item.vendor?.name || 'Proveedor' },
      lines: [],
      total: 0,
    };
    const quantity = draftQuantity(item);
    const unitCost = item.purchase_cost ?? 0;
    draft.lines.push({
      item_id: item.id,
      internal_code: item.internal_code,
      name: item.name,
      uom: item.uom,
      stock: item.stock,
      minimum_inventory: item.minimum_inventory,
      quantity,
      unit_cost: unitCost,
      line_total: round2(quantity * unitCost),
    });
    draft.total = round2(draft.total + quantity * unitCost);
    byVendor.set(item.vendor_id, draft);
  }

  const drafts = [...byVendor.values()].sort((a, b) => a.vendor.name.localeCompare(b.vendor.name, 'es'));
  const itemsIncluded = drafts.reduce((sum, d) => sum + d.lines.length, 0);
  return {
    drafts,
    skipped_no_vendor: skippedNoVendor,
    skipped_already_on_po: skippedAlreadyOnPo,
    summary: {
      critical: critical.length,
      drafts: drafts.length,
      items_included: itemsIncluded,
      items_skipped: skippedNoVendor.length + skippedAlreadyOnPo.length,
      total: round2(drafts.reduce((sum, d) => sum + d.total, 0)),
    },
  };
}
