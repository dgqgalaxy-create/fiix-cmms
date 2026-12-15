import prisma from '../config/prisma';
import { buildInventoryReview } from '../controllers/inventoryReviewController';
import { loadLowStockDraftPlan } from '../controllers/purchaseOrderController';
import { notifyUsers } from './notifyUsers';
import { plantDayKey } from './planningForecast';
import { getPermissionSnapshot, snapshotAllows } from './userPermissions';

/**
 * Avisos semanales de inventario (lunes, hora de planta):
 *  - M-3: revisión de inventario (stock descuadrado, copias de importaciones, dobles capturas)
 *    → Administradores, solo si hay algo que revisar.
 *  - M-9: resumen de stock bajo con los borradores de OC que se pueden armar
 *    → quien puede gestionar compras, solo si hay repuestos bajo el mínimo.
 * Cada aviso se manda una vez por semana (PlanningNotice).
 */

async function claimNotice(key: string): Promise<boolean> {
  try {
    await prisma.planningNotice.create({ data: { key } });
    return true;
  } catch {
    return false;
  }
}

/** Usuarios activos con el permiso (resuelto como en el resto de la app: rol configurable o por omisión). */
export async function activeUsersWithPermission(permission: string): Promise<string[]> {
  const users = await prisma.user.findMany({ where: { is_active: true }, select: { id: true } });
  const ids: string[] = [];
  for (const u of users) {
    const snapshot = await getPermissionSnapshot(u.id);
    if (snapshot && snapshotAllows(snapshot, permission)) ids.push(u.id);
  }
  return ids;
}

const money = (n: number) =>
  `$${n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function runWeeklyInventoryReview(now: Date = new Date()): Promise<number> {
  const review = await buildInventoryReview();
  const mismatches = review.stock_mismatches.length;
  const copies = review.legacy_copies.length;
  const doubles = review.double_captures.length;
  const total = mismatches + copies + doubles;
  if (total === 0) return 0;
  if (!(await claimNotice(`inventory-review:${plantDayKey(now)}`))) return 0;

  const admins = await prisma.user.findMany({
    where: { is_active: true, role: 'ADMINISTRADOR' },
    select: { id: true },
  });
  return notifyUsers(
    admins.map((a) => a.id),
    `Revisión de inventario: ${total} por revisar`,
    `Stock descuadrado: ${mismatches} · Copias de importación: ${copies} · Posibles dobles capturas: ${doubles}. Abre Inventario → Revisión para corregirlo.`,
    '/inventory/review',
    'inventory-review'
  );
}

export async function runWeeklyLowStockSummary(now: Date = new Date()): Promise<number> {
  const plan = await loadLowStockDraftPlan();
  if (plan.summary.critical === 0) return 0;
  if (!(await claimNotice(`low-stock-summary:${plantDayKey(now)}`))) return 0;

  const recipients = await activeUsersWithPermission('MANAGE_PURCHASES');
  return notifyUsers(
    recipients,
    `Stock bajo: ${plan.summary.critical} repuesto(s) en o bajo el mínimo`,
    `Borradores de OC posibles: ${plan.summary.drafts} (${plan.summary.items_included} repuesto(s), ${money(plan.summary.total)}) · Ya en una OC abierta: ${plan.skipped_already_on_po.length} · Sin proveedor: ${plan.skipped_no_vendor.length}. Revisa y crea los borradores desde Inventario.`,
    '/inventory?lowStock=1&drafts=1',
    'low-stock-summary'
  );
}
