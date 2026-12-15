import prisma from '../config/prisma';
import { getIO } from './socket';
import { sendWebPushToUsers } from './webPush';
import { formatWorkOrderFolio } from './folio';
import { plantDateParts, plantDayStartMs } from './plantTimezone';

/** Compras que todavía esperan mercancía. */
export const OPEN_PURCHASE_STATUSES = ['APROBADA', 'ENVIADA'] as const;

/** Inicio del día de hoy en hora de planta. */
export function plantTodayStart(now: Date = new Date()): Date {
  return new Date(plantDayStartMs(now));
}

/** Clave AAAA-MM-DD del día de planta. */
function plantDayKey(date: Date): string {
  const p = plantDateParts(date);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** Compra atrasada: sigue abierta y su fecha esperada ya pasó (día de planta anterior a hoy). */
export function isPurchaseLate(
  po: { status: string; expected_date: Date | string | null },
  now: Date = new Date()
): boolean {
  if (!po.expected_date || !(OPEN_PURCHASE_STATUSES as readonly string[]).includes(po.status)) return false;
  return plantDayKey(new Date(po.expected_date)) < plantDayKey(now);
}

export interface OnOrderEntry {
  item_id: string;
  quantity: number;
  next_expected_date: string | null;
  late: boolean;
  orders: Array<{ id: string; folio: number; status: string; expected_date: string | null; pending: number; late: boolean }>;
}

/** Lo pedido y aún no recibido, por artículo (compras aprobadas o enviadas). */
export async function getOnOrderByItem(itemIds?: string[]): Promise<OnOrderEntry[]> {
  const lines = await prisma.purchaseOrderItem.findMany({
    where: {
      purchase_order: { status: { in: [...OPEN_PURCHASE_STATUSES] } },
      ...(itemIds ? { item_id: { in: itemIds } } : {}),
    },
    select: {
      item_id: true,
      quantity: true,
      received_quantity: true,
      purchase_order: { select: { id: true, folio: true, status: true, expected_date: true } },
    },
  });
  const now = new Date();
  const byItem = new Map<string, OnOrderEntry>();
  for (const line of lines) {
    const pending = Math.max(0, line.quantity - (line.received_quantity ?? 0));
    if (pending <= 1e-9) continue;
    const po = line.purchase_order;
    const late = isPurchaseLate(po, now);
    const expected = po.expected_date ? po.expected_date.toISOString() : null;
    const entry = byItem.get(line.item_id) ?? { item_id: line.item_id, quantity: 0, next_expected_date: null, late: false, orders: [] };
    entry.quantity = Math.round((entry.quantity + pending) * 1000) / 1000;
    entry.late = entry.late || late;
    if (expected && (!entry.next_expected_date || expected < entry.next_expected_date)) entry.next_expected_date = expected;
    entry.orders.push({ id: po.id, folio: po.folio, status: po.status, expected_date: expected, pending, late });
    byItem.set(line.item_id, entry);
  }
  return [...byItem.values()];
}

async function notifyUsers(userIds: string[], title: string, message: string, link: string, tag: string): Promise<number> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return 0;
  const active = await prisma.user.findMany({ where: { id: { in: ids }, is_active: true }, select: { id: true } });
  const targets = active.map((u) => u.id);
  if (targets.length === 0) return 0;
  await prisma.appNotification.createMany({ data: targets.map((user_id) => ({ user_id, title, message, link })) });
  try {
    getIO().emit('new_notification');
  } catch {
    /* socket aún no listo */
  }
  await sendWebPushToUsers(targets, { title, body: message, url: link, tag, ttl: 24 * 60 * 60 });
  return targets.length;
}

/**
 * Llegó (toda o parte de) una compra ligada a una orden de trabajo: avisa a los técnicos
 * asignados y a quien levantó la orden, y lo anota en la bitácora de la orden.
 */
export async function notifyPurchaseReceivedForWorkOrder(
  purchaseOrderId: string,
  complete: boolean,
  receivedLines: Array<{ name: string; amount: number; uom?: string | null }>,
  actor: { id: string; name?: string | null }
): Promise<number> {
  const po = await prisma.purchaseOrder.findUnique({
    where: { id: purchaseOrderId },
    select: {
      folio: true,
      work_order: {
        select: {
          id: true,
          folio: true,
          title: true,
          status: true,
          created_by_id: true,
          assigned_technicians: { select: { id: true } },
        },
      },
    },
  });
  const wo = po?.work_order;
  if (!po || !wo) return 0;

  const folio = formatWorkOrderFolio(wo.folio);
  const what = receivedLines.map((line) => `${line.name} ×${line.amount}${line.uom ? ` ${line.uom}` : ''}`).join(', ');
  const title = complete ? `Llegó la compra PO-${po.folio} de la orden ${folio}` : `Llegó parte de la compra PO-${po.folio} de la orden ${folio}`;
  const message = [what, wo.title].filter(Boolean).join(' · ');

  await prisma.auditLog.create({
    data: {
      user_id: actor.id,
      user_name: actor.name ?? null,
      action: 'WO_PURCHASE_RECEIVED',
      entity: 'work_order',
      entity_id: wo.id,
      summary: `${complete ? 'Llegó la compra' : 'Llegó parte de la compra'} PO-${po.folio}: ${what}`,
    },
  });
  await prisma.workOrder.update({ where: { id: wo.id }, data: { last_activity_at: new Date() } });

  // Una orden cerrada ya no espera la pieza: solo queda en la bitácora.
  if (wo.status === 'FINALIZADO' || wo.status === 'ANULADO') return 0;
  const recipients = [...wo.assigned_technicians.map((t) => t.id), wo.created_by_id].filter((id) => id !== actor.id);
  return notifyUsers(recipients, title, message, `/dashboard?wo=${wo.id}`, `po-received-${purchaseOrderId}`);
}

/**
 * Revisión diaria de compras atrasadas: avisa una vez (por fecha esperada) a Administradores,
 * Gestionadores y a quien creó la compra. Devuelve cuántas compras se avisaron.
 */
export async function runLatePurchaseCheck(now: Date = new Date()): Promise<number> {
  const todayStart = plantTodayStart(now);
  const candidates = await prisma.purchaseOrder.findMany({
    where: {
      status: { in: [...OPEN_PURCHASE_STATUSES] },
      expected_date: { not: null, lt: todayStart },
    },
    select: {
      id: true,
      folio: true,
      expected_date: true,
      late_notified_at: true,
      created_by_id: true,
      vendor: { select: { name: true } },
      work_order: { select: { folio: true } },
    },
    orderBy: { expected_date: 'asc' },
  });
  // Ya avisada para esa fecha: solo se vuelve a avisar si luego se movió la fecha esperada.
  const pending = candidates.filter(
    (po) => isPurchaseLate({ status: 'ENVIADA', expected_date: po.expected_date }, now)
      && (!po.late_notified_at || (po.expected_date && po.late_notified_at < po.expected_date))
  );
  if (pending.length === 0) return 0;

  const managers = await prisma.user.findMany({
    where: { is_active: true, role: { in: ['ADMINISTRADOR', 'GESTIONADOR'] } },
    select: { id: true },
  });
  const managerIds = managers.map((u) => u.id);

  for (const po of pending) {
    const days = Math.max(1, Math.round((todayStart.getTime() - plantDayStartMs(po.expected_date!)) / 86_400_000));
    const title = `Compra atrasada: PO-${po.folio}`;
    const message = [
      po.vendor?.name,
      days === 1 ? 'Debió llegar ayer' : `Debió llegar hace ${days} días`,
      po.work_order ? `Orden ${formatWorkOrderFolio(po.work_order.folio)} esperando` : null,
    ].filter(Boolean).join(' · ');
    await notifyUsers([...managerIds, po.created_by_id], title, message, '/purchase-orders?late=1', `po-late-${po.id}`);
    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { late_notified_at: now } });
  }
  return pending.length;
}
