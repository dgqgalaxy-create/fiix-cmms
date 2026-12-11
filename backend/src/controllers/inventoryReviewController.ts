import type { Response } from 'express';
import prisma from '../config/prisma';
import type { AuthRequest } from '../middlewares/authMiddleware';
import { IMPORTED_MOVEMENT_PREFIX, normalizeReason, recalcStockFromLedger } from '../utils/inventoryCsvImport';
import { emitRefresh } from '../utils/socket';
import { writeAuditLog } from '../utils/auditLog';

/**
 * Revisión de inventario (Inventario → Revisión): encuentra errores sin esperar a que alguien los note.
 *
 * 1. Stock descuadrado: el stock guardado no es la suma de sus movimientos.
 * 2. Copias de importaciones antiguas: movimiento sin Inventory ID que repite uno importado de AppSheet
 *    (mismo repuesto, usuario, cantidad y motivo sin acentos, ±26 h). Fue la causa de MTTO-0168.
 * 3. Posibles dobles capturas: dos movimientos iguales del mismo usuario con ≤10 min de diferencia.
 */
const LEGACY_WINDOW_MS = 26 * 3_600_000;
const DOUBLE_WINDOW_MS = 10 * 60_000;

type Origin = 'APPSHEET' | 'OT' | 'OFFLINE' | 'CONTEO' | 'APP';

type ReviewMovement = {
  id: string;
  created_at: Date;
  amount: number;
  reason: string;
  user_name: string;
  origin: Origin;
  /** Se puede eliminar desde aquí (no viene de AppSheet, ni de una OT, ni de un conteo). */
  removable: boolean;
};

type ReviewItem = { item_id: string; code: string; name: string; stock: number };

export type InventoryReview = {
  generated_at: string;
  stock_mismatches: Array<ReviewItem & { ledger: number; diff: number }>;
  legacy_copies: Array<ReviewItem & { copy: ReviewMovement; original: ReviewMovement }>;
  double_captures: Array<ReviewItem & { movements: ReviewMovement[] }>;
};

type Tx = {
  id: string;
  item_id: string;
  user_id: string;
  amount: number;
  reason: string | null;
  created_at: Date;
  external_id: string | null;
  work_order_id: string | null;
  client_request_id: string | null;
  count_line: { id: string } | null;
  user: { name: string };
};

function originOf(t: Tx): Origin {
  if (t.external_id?.startsWith(IMPORTED_MOVEMENT_PREFIX)) return 'APPSHEET';
  if (t.work_order_id) return 'OT';
  if (t.count_line) return 'CONTEO';
  if (t.client_request_id) return 'OFFLINE';
  return 'APP';
}

function toMovement(t: Tx): ReviewMovement {
  const origin = originOf(t);
  return {
    id: t.id,
    created_at: t.created_at,
    amount: t.amount,
    reason: t.reason ?? '',
    user_name: t.user.name,
    origin,
    removable: origin === 'APP' || origin === 'OFFLINE',
  };
}

export async function buildInventoryReview(): Promise<InventoryReview> {
  const [items, txs] = await Promise.all([
    prisma.item.findMany({ select: { id: true, internal_code: true, name: true, stock: true } }),
    prisma.inventoryTransaction.findMany({
      select: {
        id: true,
        item_id: true,
        user_id: true,
        amount: true,
        reason: true,
        created_at: true,
        external_id: true,
        work_order_id: true,
        client_request_id: true,
        count_line: { select: { id: true } },
        user: { select: { name: true } },
      },
      orderBy: { created_at: 'asc' },
    }),
  ]);
  const itemById = new Map(items.map((i) => [i.id, i]));
  const ref = (itemId: string): ReviewItem => {
    const i = itemById.get(itemId);
    return { item_id: itemId, code: i?.internal_code ?? '', name: i?.name ?? '', stock: i?.stock ?? 0 };
  };

  // 1) Stock descuadrado.
  const ledger = new Map<string, number>();
  for (const t of txs) ledger.set(t.item_id, (ledger.get(t.item_id) ?? 0) + t.amount);
  const stock_mismatches: InventoryReview['stock_mismatches'] = [];
  for (const i of items) {
    const sum = Math.round((ledger.get(i.id) ?? 0) * 1e6) / 1e6;
    if (Math.abs(sum - i.stock) > 1e-6) {
      stock_mismatches.push({ ...ref(i.id), ledger: sum, diff: Math.round((i.stock - sum) * 1e6) / 1e6 });
    }
  }

  // Agrupar por repuesto + usuario + cantidad + motivo normalizado.
  const groups = new Map<string, Tx[]>();
  for (const t of txs as Tx[]) {
    const key = `${t.item_id}|${t.user_id}|${t.amount}|${normalizeReason(t.reason ?? '')}`;
    const list = groups.get(key);
    if (list) list.push(t);
    else groups.set(key, [t]);
  }

  // 2) Copias de importaciones antiguas (cada original se empareja con una sola copia).
  const legacy_copies: InventoryReview['legacy_copies'] = [];
  const flagged = new Set<string>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const originals = list.filter((t) => t.external_id?.startsWith(IMPORTED_MOVEMENT_PREFIX));
    const copies = list.filter((t) => !t.external_id && !t.work_order_id && !t.client_request_id && !t.count_line);
    const used = new Set<string>();
    for (const copy of copies) {
      let best: Tx | null = null;
      for (const o of originals) {
        if (used.has(o.id)) continue;
        const gap = Math.abs(o.created_at.getTime() - copy.created_at.getTime());
        if (gap <= LEGACY_WINDOW_MS && (!best || gap < Math.abs(best.created_at.getTime() - copy.created_at.getTime()))) best = o;
      }
      if (!best) continue;
      used.add(best.id);
      flagged.add(copy.id);
      legacy_copies.push({ ...ref(copy.item_id), copy: toMovement(copy), original: toMovement(best) });
    }
  }

  // 3) Posibles dobles capturas (sin contar las copias ya señaladas).
  const double_captures: InventoryReview['double_captures'] = [];
  for (const list of groups.values()) {
    const rest = list.filter((t) => !flagged.has(t.id));
    let cluster: Tx[] = [];
    const flush = () => {
      // Dos movimientos de AppSheet idénticos se corrigen allá, pero igual se muestran.
      if (cluster.length >= 2) double_captures.push({ ...ref(cluster[0].item_id), movements: cluster.map(toMovement) });
      cluster = [];
    };
    for (const t of rest) {
      const last = cluster[cluster.length - 1];
      if (last && t.created_at.getTime() - last.created_at.getTime() > DOUBLE_WINDOW_MS) flush();
      cluster.push(t);
    }
    flush();
  }

  const byCode = (a: { code: string }, b: { code: string }) => a.code.localeCompare(b.code);
  return {
    generated_at: new Date().toISOString(),
    stock_mismatches: stock_mismatches.sort(byCode),
    legacy_copies: legacy_copies.sort(byCode),
    double_captures: double_captures.sort(byCode),
  };
}

/** GET /api/inventory/review */
export const getInventoryReview = async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    res.json(await buildInventoryReview());
  } catch (error) {
    console.error('getInventoryReview:', error);
    res.status(500).json({ error: 'No se pudo generar la revisión de inventario' });
  }
};

/** POST /api/inventory/review/recalc — deja el stock = suma de movimientos ({ codes? }: solo esos). */
export const recalcInventoryStock = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const codes = Array.isArray(req.body?.codes) ? (req.body.codes as unknown[]).map(String) : undefined;
    const result = await recalcStockFromLedger(prisma, codes);
    if (result.fixed > 0) {
      await writeAuditLog({
        userId: req.user?.userId,
        action: 'INVENTORY_STOCK_RECALC',
        entity: 'Item',
        summary: `Revisión de inventario: stock corregido en ${result.fixed} repuesto(s) (= suma de movimientos)`,
        meta: { examples: result.examples },
      });
      emitRefresh('refresh_inventory');
    }
    res.json(result);
  } catch (error) {
    console.error('recalcInventoryStock:', error);
    res.status(500).json({ error: 'No se pudo corregir el stock' });
  }
};

/**
 * POST /api/inventory/review/remove-movements — elimina movimientos repetidos ({ ids }) y recalcula
 * el stock de sus repuestos. Solo movimientos capturados en la app o sin conexión: nunca los de
 * AppSheet (se corrigen allá), de una OT ni de un conteo físico.
 */
export const removeDuplicateMovements = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const ids = Array.isArray(req.body?.ids) ? [...new Set((req.body.ids as unknown[]).map(String))] : [];
    if (ids.length === 0 || ids.length > 500) {
      res.status(400).json({ error: 'Indica entre 1 y 500 movimientos' });
      return;
    }
    const txs = await prisma.inventoryTransaction.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        amount: true,
        reason: true,
        created_at: true,
        external_id: true,
        work_order_id: true,
        client_request_id: true,
        count_line: { select: { id: true } },
        item: { select: { internal_code: true } },
      },
    });
    const blocked = txs.filter((t) => t.external_id || t.work_order_id || t.count_line);
    if (blocked.length > 0 || txs.length !== ids.length) {
      res.status(400).json({
        error: 'Solo se pueden eliminar movimientos capturados en la app (no los de AppSheet, órdenes de trabajo ni conteos).',
      });
      return;
    }
    await prisma.inventoryTransaction.deleteMany({ where: { id: { in: ids } } });
    const codes = [...new Set(txs.map((t) => t.item.internal_code))];
    const stock = await recalcStockFromLedger(prisma, codes);
    await writeAuditLog({
      userId: req.user?.userId,
      action: 'INVENTORY_DUPLICATES_REMOVED',
      entity: 'InventoryTransaction',
      summary: `Revisión de inventario: ${txs.length} movimiento(s) repetido(s) eliminado(s) en ${codes.join(', ')}`,
      meta: {
        removed: txs.map((t) => ({
          id: t.id,
          code: t.item.internal_code,
          amount: t.amount,
          reason: t.reason,
          created_at: t.created_at.toISOString(),
        })),
      },
    });
    emitRefresh('refresh_inventory');
    res.json({ removed: txs.length, stock });
  } catch (error) {
    console.error('removeDuplicateMovements:', error);
    res.status(500).json({ error: 'No se pudieron eliminar los movimientos' });
  }
};
