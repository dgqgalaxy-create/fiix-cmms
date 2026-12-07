import type { Response } from 'express';
import prisma from '../config/prisma';
import type { AuthRequest } from '../middlewares/authMiddleware';
import {
  ancestorsOf,
  buildChildrenMap,
  buildParentMap,
  descendantsOf,
  parseParentInput,
  validateParentChange,
} from '../utils/assetHierarchy';
import { writeAuditLog } from '../utils/auditLog';
import { emitRefresh } from '../utils/socket';
import { resolvePartsUnitCost } from '../utils/resolvePartsUnitCost';
import { getPermissionSnapshot, snapshotAllows } from '../utils/userPermissions';

const OPEN_STATUSES = ['PENDIENTE', 'EN_PROCESO', 'EN_ESPERA'];
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const PERIODS: Record<string, number | null> = { '90': 90, '365': 365, all: null };

const round = (value: number, decimals = 2) => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

interface Stats {
  total_wos: number;
  open_wos: number;
  corrective_wos: number;
  stoppages: number;
  parts_cost: number;
  external_cost: number;
  total_cost: number;
  downtime_hours: number;
  labor_hours: number;
}

const emptyStats = (): Stats => ({
  total_wos: 0,
  open_wos: 0,
  corrective_wos: 0,
  stoppages: 0,
  parts_cost: 0,
  external_cost: 0,
  total_cost: 0,
  downtime_hours: 0,
  labor_hours: 0,
});

const addStats = (target: Stats, source: Stats) => {
  for (const key of Object.keys(target) as Array<keyof Stats>) target[key] += source[key];
};

const finalize = (stats: Stats): Stats => ({
  ...stats,
  parts_cost: round(stats.parts_cost),
  external_cost: round(stats.external_cost),
  total_cost: round(stats.parts_cost + stats.external_cost),
  downtime_hours: round(stats.downtime_hours, 1),
  labor_hours: round(stats.labor_hours, 1),
});

/**
 * GET /api/assets/:id/hierarchy?period=90|365|all
 *
 * Ruta (zona › sección › ancestros), árbol de componentes con sus indicadores
 * y los totales del equipo solo y de la familia completa (él + componentes).
 */
export const getAssetHierarchy = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const periodKey = String(req.query.period ?? '365');
    const days = periodKey in PERIODS ? PERIODS[periodKey] : 365;

    const asset = await prisma.asset.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        internal_code: true,
        parent_id: true,
        zone: { select: { id: true, name: true } },
        zone_section: { select: { id: true, name: true } },
      },
    });
    if (!asset) {
      res.status(404).json({ error: 'Activo no encontrado' });
      return;
    }

    const all = await prisma.asset.findMany({
      select: { id: true, parent_id: true, name: true, internal_code: true, status: true, is_critical: true, is_obsolete: true },
    });
    const byId = new Map(all.map((node) => [node.id, node]));
    const parents = buildParentMap(all);
    const children = buildChildrenMap(all);
    const descendants = descendantsOf(id, children);
    const familyIds = [id, ...descendants];
    const path = ancestorsOf(id, parents)
      .reverse()
      .map((ancestorId) => byId.get(ancestorId))
      .filter(Boolean)
      .map((node) => ({ id: node!.id, name: node!.name, internal_code: node!.internal_code }));

    const now = new Date();
    const since = days ? new Date(now.getTime() - days * DAY_MS) : null;
    const created = since ? { created_at: { gte: since } } : {};

    const [orders, partTx, costs, downtimes] = await Promise.all([
      prisma.workOrder.findMany({
        where: { asset_id: { in: familyIds }, status: { not: 'ANULADO' }, ...created },
        select: {
          id: true,
          folio: true,
          title: true,
          status: true,
          asset_id: true,
          maintenance_type: true,
          machine_stopped: true,
          accumulated_time_ms: true,
          created_at: true,
          completed_at: true,
        },
        orderBy: { created_at: 'desc' },
      }),
      prisma.inventoryTransaction.findMany({
        where: {
          amount: { lt: 0 },
          work_order: { asset_id: { in: familyIds }, ...created },
        },
        select: { amount: true, unit_cost: true, work_order: { select: { asset_id: true } } },
      }),
      prisma.workOrderCost.findMany({
        where: { work_order: { asset_id: { in: familyIds }, ...created } },
        select: { amount: true, work_order: { select: { asset_id: true } } },
      }),
      prisma.assetDowntime.findMany({
        where: {
          asset_id: { in: familyIds },
          ...(since ? { OR: [{ ended_at: null }, { ended_at: { gte: since } }] } : {}),
        },
        select: { asset_id: true, started_at: true, ended_at: true },
      }),
    ]);

    const own = new Map<string, Stats>(familyIds.map((assetId) => [assetId, emptyStats()]));
    for (const wo of orders) {
      const stats = own.get(wo.asset_id)!;
      stats.total_wos += 1;
      if (OPEN_STATUSES.includes(wo.status)) stats.open_wos += 1;
      if (wo.maintenance_type === 'CORRECTIVO') stats.corrective_wos += 1;
      if (wo.machine_stopped) stats.stoppages += 1;
      stats.labor_hours += Number(wo.accumulated_time_ms ?? 0) / HOUR_MS;
    }
    for (const tx of partTx) {
      const stats = tx.work_order ? own.get(tx.work_order.asset_id) : null;
      if (stats) stats.parts_cost += Math.abs(tx.amount) * resolvePartsUnitCost(tx);
    }
    for (const cost of costs) {
      const stats = own.get(cost.work_order.asset_id);
      if (stats) stats.external_cost += cost.amount;
    }
    for (const stop of downtimes) {
      const stats = own.get(stop.asset_id);
      if (!stats) continue;
      const start = Math.max(stop.started_at.getTime(), since ? since.getTime() : 0);
      const end = (stop.ended_at ?? now).getTime();
      if (end > start) stats.downtime_hours += (end - start) / HOUR_MS;
    }

    // Árbol con totales acumulados por rama.
    type TreeNode = {
      id: string;
      name: string;
      internal_code: string;
      status: string;
      is_critical: boolean;
      is_obsolete: boolean;
      own: Stats;
      rollup: Stats;
      children: TreeNode[];
    };
    const build = (nodeId: string, seen: Set<string>): TreeNode => {
      seen.add(nodeId);
      const node = byId.get(nodeId)!;
      const kids = (children.get(nodeId) ?? [])
        .filter((kid) => !seen.has(kid))
        .map((kid) => build(kid, seen))
        .sort((a, b) => a.name.localeCompare(b.name, 'es'));
      const rollup = emptyStats();
      addStats(rollup, own.get(nodeId) ?? emptyStats());
      for (const kid of kids) addStats(rollup, kid.rollup);
      return {
        id: node.id,
        name: node.name,
        internal_code: node.internal_code,
        status: node.status,
        is_critical: node.is_critical,
        is_obsolete: node.is_obsolete,
        own: own.get(nodeId) ?? emptyStats(),
        rollup,
        children: kids,
      };
    };
    const tree = build(id, new Set());
    const finalizeTree = (node: TreeNode): TreeNode => ({
      ...node,
      own: finalize(node.own),
      rollup: finalize(node.rollup),
      children: node.children.map(finalizeTree),
    });

    // MTBF estimado de la familia: horas del periodo / fallas correctivas.
    const firstOrder = orders.length ? orders[orders.length - 1].created_at : null;
    const windowStart = since ?? firstOrder;
    const windowHours = windowStart ? Math.max(0, (now.getTime() - windowStart.getTime()) / HOUR_MS) : 0;
    const familyFailures = tree.rollup.corrective_wos;

    const moves = await prisma.assetMove.findMany({
      where: { asset_id: id },
      orderBy: { moved_at: 'desc' },
      take: 30,
      select: {
        id: true,
        from_parent_id: true,
        from_parent_name: true,
        to_parent_id: true,
        to_parent_name: true,
        note: true,
        moved_at: true,
        moved_by: { select: { id: true, name: true } },
      },
    });

    let canManage = false;
    if (req.user) {
      const snapshot = await getPermissionSnapshot(req.user.userId);
      canManage = Boolean(snapshot && snapshotAllows(snapshot, 'MANAGE_ASSETS'));
    }

    const nameOf = (assetId: string) => byId.get(assetId)?.name ?? '';
    res.json({
      asset: { id: asset.id, name: asset.name, internal_code: asset.internal_code },
      zone: asset.zone,
      zone_section: asset.zone_section,
      path,
      period: periodKey in PERIODS ? periodKey : '365',
      since: since ? since.toISOString() : null,
      tree: finalizeTree(tree),
      components: descendants.length,
      totals: {
        own: finalize(tree.own),
        family: finalize(tree.rollup),
        family_mtbf_hours: familyFailures > 0 && windowHours > 0 ? round(windowHours / familyFailures, 1) : null,
      },
      recent_orders: orders.slice(0, 12).map((wo) => ({
        id: wo.id,
        folio: wo.folio,
        title: wo.title,
        status: wo.status,
        maintenance_type: wo.maintenance_type,
        machine_stopped: wo.machine_stopped,
        created_at: wo.created_at,
        completed_at: wo.completed_at,
        asset_id: wo.asset_id,
        asset_name: nameOf(wo.asset_id),
        is_component: wo.asset_id !== id,
      })),
      moves,
      can_manage: canManage,
    });
  } catch (error) {
    console.error('[assets] hierarchy', error);
    res.status(500).json({ error: 'No se pudo cargar la jerarquía del equipo' });
  }
};

/**
 * PATCH /api/assets/:id/parent  { parent_id: string | null, note?: string }
 *
 * Solo cambia el equipo padre (no toca código, zona ni sección), así funciona
 * también con activos antiguos que no tienen zona. Deja historial y bitácora.
 */
export const moveAssetParent = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const parentInput = parseParentInput(req.body?.parent_id);
    const target = parentInput ?? null;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) : '';

    const asset = await prisma.asset.findUnique({
      where: { id },
      select: { id: true, name: true, internal_code: true, parent: { select: { id: true, name: true, internal_code: true } } },
    });
    if (!asset) {
      res.status(404).json({ error: 'Activo no encontrado' });
      return;
    }
    if ((asset.parent?.id ?? null) === target) {
      res.json({ id, parent_id: target, changed: false });
      return;
    }
    if (target) {
      const nodes = await prisma.asset.findMany({ select: { id: true, parent_id: true } });
      const check = validateParentChange(id, target, nodes);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
    }
    const newParent = target
      ? await prisma.asset.findUnique({ where: { id: target }, select: { id: true, name: true, internal_code: true } })
      : null;

    await prisma.$transaction(async (tx) => {
      await tx.asset.update({ where: { id }, data: { parent_id: newParent?.id ?? null } });
      await tx.assetMove.create({
        data: {
          asset_id: id,
          from_parent_id: asset.parent?.id ?? null,
          from_parent_name: asset.parent ? `${asset.parent.internal_code} · ${asset.parent.name}` : null,
          to_parent_id: newParent?.id ?? null,
          to_parent_name: newParent ? `${newParent.internal_code} · ${newParent.name}` : null,
          note: note || null,
          moved_by_id: req.user?.userId ?? null,
        },
      });
    });
    await writeAuditLog({
      userId: req.user?.userId,
      action: 'ASSET_PARENT_CHANGED',
      entity: 'Asset',
      entityId: id,
      summary: `${asset.internal_code} · ${asset.name}: ${asset.parent?.name ?? 'equipo principal'} → ${newParent?.name ?? 'equipo principal'}${note ? ` (${note})` : ''}`,
    });
    emitRefresh('refresh_assets');
    res.json({ id, parent_id: newParent?.id ?? null, changed: true });
  } catch (error) {
    console.error('[assets] move parent', error);
    res.status(500).json({ error: 'No se pudo cambiar el equipo padre' });
  }
};
