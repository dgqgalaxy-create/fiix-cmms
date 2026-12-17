import { Request, Response } from 'express';
import prisma from '../config/prisma';
import { availabilityPct, mtbfHours } from '../utils/reliability';

const MS_PER_HOUR = 3_600_000;

/** Rango de fechas del query: from/to en ISO o YYYY-MM-DD. Por defecto, últimos 90 días. */
function range(req: Request): { from: Date; to: Date } {
  const to = typeof req.query.to === 'string' && req.query.to ? new Date(req.query.to) : new Date();
  const from = typeof req.query.from === 'string' && req.query.from
    ? new Date(req.query.from)
    : new Date(to.getTime() - 90 * 24 * 60 * 60 * 1000);
  return { from, to };
}

const OPEN_STATUSES = ['PENDIENTE', 'EN_PROCESO', 'EN_ESPERA'] as const;

/**
 * GET /api/stats/aging — antigüedad de las OT abiertas por tramos.
 * Responde cuántas órdenes llevan 0-1, 2-3, 4-7, 8-15 y más de 15 días.
 */
export const getAging = async (_req: Request, res: Response): Promise<void> => {
  try {
    const openOrders = await prisma.workOrder.findMany({
      where: { status: { in: [...OPEN_STATUSES] } },
      select: {
        id: true,
        folio: true,
        title: true,
        status: true,
        priority: true,
        created_at: true,
        scheduled_date: true,
        asset: { select: { id: true, name: true, internal_code: true } },
        assigned_technicians: { select: { id: true, name: true } },
      },
      orderBy: { created_at: 'asc' },
    });

    const now = Date.now();
    const buckets = [
      { key: '0-1', label: '0 a 1 día', min: 0, max: 1, count: 0 },
      { key: '2-3', label: '2 a 3 días', min: 2, max: 3, count: 0 },
      { key: '4-7', label: '4 a 7 días', min: 4, max: 7, count: 0 },
      { key: '8-15', label: '8 a 15 días', min: 8, max: 15, count: 0 },
      { key: '16+', label: 'Más de 15 días', min: 16, max: Number.POSITIVE_INFINITY, count: 0 },
    ];

    const orders = openOrders.map((order) => {
      const days = Math.floor((now - order.created_at.getTime()) / (24 * 60 * 60 * 1000));
      const bucket = buckets.find((item) => days >= item.min && days <= item.max);
      if (bucket) bucket.count += 1;
      return {
        id: order.id,
        folio: order.folio,
        title: order.title,
        status: order.status,
        priority: order.priority,
        days,
        created_at: order.created_at,
        scheduled_date: order.scheduled_date,
        asset: order.asset,
        technicians: order.assigned_technicians,
        bucket: bucket?.key ?? '16+',
      };
    });

    res.json({
      total: orders.length,
      buckets,
      oldest: orders.slice().sort((a, b) => b.days - a.days).slice(0, 20),
      orders,
    });
  } catch (error) {
    console.error('Error calculando aging de OT:', error);
    res.status(500).json({ error: 'No se pudo calcular la antigüedad de las órdenes' });
  }
};

/**
 * GET /api/stats/consumption — consumo de repuestos en el periodo (salidas de almacén),
 * agrupado por repuesto, con cantidad y costo.
 */
export const getConsumption = async (req: Request, res: Response): Promise<void> => {
  try {
    const { from, to } = range(req);
    const rows = await prisma.inventoryTransaction.findMany({
      where: { created_at: { gte: from, lte: to }, amount: { lt: 0 } },
      select: {
        amount: true,
        created_at: true,
        work_order_id: true,
        item: {
          select: {
            id: true,
            name: true,
            internal_code: true,
            uom: true,
            purchase_cost: true,
            category: { select: { id: true, name: true } },
          },
        },
      },
    });

    const byItem = new Map<string, {
      id: string;
      name: string;
      internal_code: string;
      uom: string;
      category: string | null;
      quantity: number;
      cost: number;
      movements: number;
    }>();

    // Para aclarar la diferencia con Estadística → Costos: cuánto salió cargado a una OT y cuánto no.
    let withOrderCost = 0;
    let withoutOrderCost = 0;
    for (const row of rows) {
      if (!row.item) continue;
      const rowCost = Math.abs(row.amount) * (row.item.purchase_cost ?? 0);
      if (row.work_order_id) withOrderCost += rowCost;
      else withoutOrderCost += rowCost;
      const current = byItem.get(row.item.id) ?? {
        id: row.item.id,
        name: row.item.name,
        internal_code: row.item.internal_code,
        uom: row.item.uom,
        category: row.item.category?.name ?? null,
        quantity: 0,
        cost: 0,
        movements: 0,
      };
      const quantity = Math.abs(row.amount);
      current.quantity += quantity;
      current.movements += 1;
      current.cost += quantity * (row.item.purchase_cost ?? 0);
      byItem.set(row.item.id, current);
    }

    const items = [...byItem.values()].sort((a, b) => b.cost - a.cost);
    const byCategory = new Map<string, { category: string; quantity: number; cost: number }>();
    for (const item of items) {
      const key = item.category ?? 'Sin categoría';
      const current = byCategory.get(key) ?? { category: key, quantity: 0, cost: 0 };
      current.quantity += item.quantity;
      current.cost += item.cost;
      byCategory.set(key, current);
    }

    res.json({
      from,
      to,
      total_cost: items.reduce((sum, item) => sum + item.cost, 0),
      total_quantity: items.reduce((sum, item) => sum + item.quantity, 0),
      with_order_cost: withOrderCost,
      without_order_cost: withoutOrderCost,
      items: items.slice(0, 50),
      categories: [...byCategory.values()].sort((a, b) => b.cost - a.cost),
    });
  } catch (error) {
    console.error('Error calculando consumo de repuestos:', error);
    res.status(500).json({ error: 'No se pudo calcular el consumo' });
  }
};

/**
 * GET /api/stats/reliability — MTBF, MTTR y disponibilidad por activo, con las MISMAS
 * fórmulas que KPIs y metas (utils/reliability):
 * - Fallas: OT correctivas levantadas en el periodo (sin anuladas).
 * - MTBF: horas del periodo ÷ fallas.
 * - MTTR: promedio del tiempo de reparación (cronómetro) de las correctivas finalizadas en el periodo.
 * - Disponibilidad: MTBF ÷ (MTBF + MTTR) × 100.
 * Los paros capturados (AssetDowntime) se informan aparte: cuántos y cuánto tiempo.
 */
export const getReliability = async (req: Request, res: Response): Promise<void> => {
  try {
    const { from, to } = range(req);
    const now = new Date();
    const end = to.getTime() > now.getTime() ? now : to;
    const periodHours = Math.max(0, end.getTime() - from.getTime()) / MS_PER_HOUR;

    const [stops, correctiveCreated, correctiveCompleted] = await Promise.all([
      prisma.assetDowntime.findMany({
        where: { started_at: { gte: from, lte: to } },
        select: { asset_id: true, started_at: true, ended_at: true },
      }),
      prisma.workOrder.findMany({
        where: { maintenance_type: 'CORRECTIVO', status: { not: 'ANULADO' }, created_at: { gte: from, lte: to } },
        select: { asset_id: true },
      }),
      prisma.workOrder.findMany({
        where: { maintenance_type: 'CORRECTIVO', status: 'FINALIZADO', completed_at: { gte: from, lte: to } },
        select: { asset_id: true, accumulated_time_ms: true },
      }),
    ]);

    const assets = await prisma.asset.findMany({
      select: { id: true, name: true, internal_code: true, is_critical: true },
    });

    type Acc = { stops: number; downtimeMs: number; failures: number; repairMs: number; repaired: number };
    const map = new Map<string, Acc>();
    const get = (assetId: string): Acc => {
      let current = map.get(assetId);
      if (!current) {
        current = { stops: 0, downtimeMs: 0, failures: 0, repairMs: 0, repaired: 0 };
        map.set(assetId, current);
      }
      return current;
    };
    for (const stop of stops) {
      const current = get(stop.asset_id);
      current.stops += 1;
      current.downtimeMs += Math.max(0, (stop.ended_at ?? now).getTime() - stop.started_at.getTime());
    }
    for (const order of correctiveCreated) if (order.asset_id) get(order.asset_id).failures += 1;
    for (const order of correctiveCompleted) {
      if (!order.asset_id) continue;
      const current = get(order.asset_id);
      current.repaired += 1;
      current.repairMs += Number(order.accumulated_time_ms ?? 0);
    }

    const rows = assets
      .map((asset) => {
        const data = map.get(asset.id);
        if (!data) return null;
        const mtbf = mtbfHours(periodHours, data.failures);
        const mttr = data.repaired > 0 ? data.repairMs / data.repaired / MS_PER_HOUR : null;
        return {
          asset,
          stops: data.stops,
          failures: data.failures,
          repaired: data.repaired,
          downtime_hours: data.downtimeMs / MS_PER_HOUR,
          mtbf_hours: mtbf,
          mttr_hours: mttr,
          availability_pct: availabilityPct(mtbf, mttr),
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .sort((a, b) => (a.availability_pct ?? 101) - (b.availability_pct ?? 101) || b.failures - a.failures);

    res.json({ from, to, period_hours: periodHours, assets: rows });
  } catch (error) {
    console.error('Error calculando confiabilidad:', error);
    res.status(500).json({ error: 'No se pudo calcular la confiabilidad' });
  }
};

/**
 * GET /api/stats/costs — costo de las OT del periodo:
 * repuestos consumidos + mano de obra (tiempo acumulado × tarifa promedio de los asignados).
 */
export const getCosts = async (req: Request, res: Response): Promise<void> => {
  try {
    const { from, to } = range(req);

    const orders = await prisma.workOrder.findMany({
      where: { created_at: { gte: from, lte: to } },
      select: {
        id: true,
        folio: true,
        title: true,
        status: true,
        maintenance_type: true,
        accumulated_time_ms: true,
        created_at: true,
        completed_at: true,
        asset: { select: { id: true, name: true, internal_code: true } },
        assigned_technicians: { select: { id: true, name: true, hourly_rate: true } },
      },
    });

    const orderIds = orders.map((order) => order.id);
    const parts = orderIds.length
      ? await prisma.inventoryTransaction.findMany({
          where: { work_order_id: { in: orderIds }, amount: { lt: 0 } },
          select: { work_order_id: true, amount: true, item: { select: { purchase_cost: true } } },
        })
      : [];

    // Costos adicionales capturados en cada orden (servicios, fletes, etc.).
    const extraRows = orderIds.length
      ? await prisma.workOrderCost.findMany({
          where: { work_order_id: { in: orderIds } },
          select: { work_order_id: true, amount: true, category: { select: { name: true } } },
        })
      : [];

    const extraByOrder = new Map<string, number>();
    const extraByCategory = new Map<string, number>();
    for (const row of extraRows) {
      extraByOrder.set(row.work_order_id, (extraByOrder.get(row.work_order_id) ?? 0) + row.amount);
      const key = row.category?.name ?? 'Sin categoría';
      extraByCategory.set(key, (extraByCategory.get(key) ?? 0) + row.amount);
    }

    const partsByOrder = new Map<string, number>();
    for (const row of parts) {
      if (!row.work_order_id) continue;
      const cost = Math.abs(row.amount) * (row.item?.purchase_cost ?? 0);
      partsByOrder.set(row.work_order_id, (partsByOrder.get(row.work_order_id) ?? 0) + cost);
    }

    const rows = orders.map((order) => {
      const rates = order.assigned_technicians
        .map((tech) => tech.hourly_rate)
        .filter((rate): rate is number => typeof rate === 'number' && rate > 0);
      const averageRate = rates.length ? rates.reduce((sum, rate) => sum + rate, 0) / rates.length : 0;
      const hours = Number(order.accumulated_time_ms ?? 0) / (60 * 60 * 1000);
      const laborCost = hours * averageRate;
      const partsCost = partsByOrder.get(order.id) ?? 0;
      const extraCost = extraByOrder.get(order.id) ?? 0;
      return {
        id: order.id,
        folio: order.folio,
        title: order.title,
        status: order.status,
        maintenance_type: order.maintenance_type,
        asset: order.asset,
        hours,
        average_rate: averageRate,
        labor_cost: laborCost,
        parts_cost: partsCost,
        extra_cost: extraCost,
        total_cost: laborCost + partsCost + extraCost,
        technicians: order.assigned_technicians.map((tech) => tech.name),
        created_at: order.created_at,
        completed_at: order.completed_at,
      };
    }).sort((a, b) => b.total_cost - a.total_cost);

    const byAsset = new Map<string, { asset: { id: string; name: string; internal_code: string }; labor: number; parts: number; extra: number; total: number; orders: number }>();
    for (const row of rows) {
      const key = row.asset.id;
      const current = byAsset.get(key) ?? { asset: row.asset, labor: 0, parts: 0, extra: 0, total: 0, orders: 0 };
      current.labor += row.labor_cost;
      current.parts += row.parts_cost;
      current.extra += row.extra_cost;
      current.total += row.total_cost;
      current.orders += 1;
      byAsset.set(key, current);
    }

    res.json({
      from,
      to,
      totals: {
        labor: rows.reduce((sum, row) => sum + row.labor_cost, 0),
        parts: rows.reduce((sum, row) => sum + row.parts_cost, 0),
        extra: rows.reduce((sum, row) => sum + row.extra_cost, 0),
        total: rows.reduce((sum, row) => sum + row.total_cost, 0),
        orders: rows.length,
        hours: rows.reduce((sum, row) => sum + row.hours, 0),
        extras_by_category: [...extraByCategory.entries()]
          .map(([name, amount]) => ({ name, amount }))
          .sort((a, b) => b.amount - a.amount),
      },
      orders: rows.slice(0, 100),
      assets: [...byAsset.values()].sort((a, b) => b.total - a.total),
    });
  } catch (error) {
    console.error('Error calculando costos de OT:', error);
    res.status(500).json({ error: 'No se pudieron calcular los costos' });
  }
};

/**
 * GET /api/stats/requests — solicitudes recibidas (OT con solicitante) por mes,
 * estado y solicitante. Sirve para ver volumen y tiempos de atención.
 */
export const getRequests = async (req: Request, res: Response): Promise<void> => {
  try {
    const { from, to } = range(req);

    const orders = await prisma.workOrder.findMany({
      where: {
        created_at: { gte: from, lte: to },
        OR: [{ requester_name: { not: null } }, { request_image_url: { not: null } }],
      },
      select: {
        id: true,
        folio: true,
        title: true,
        status: true,
        priority: true,
        requester_name: true,
        created_at: true,
        completed_at: true,
        asset: { select: { id: true, name: true } },
      },
      orderBy: { created_at: 'desc' },
    });

    const byMonth = new Map<string, number>();
    const byStatus = new Map<string, number>();
    const byRequester = new Map<string, { name: string; count: number; open: number }>();
    let totalAttentionMs = 0;
    let attended = 0;

    for (const order of orders) {
      const month = order.created_at.toISOString().slice(0, 7);
      byMonth.set(month, (byMonth.get(month) ?? 0) + 1);

      byStatus.set(order.status, (byStatus.get(order.status) ?? 0) + 1);

      const name = order.requester_name?.trim() || 'Sin solicitante';
      const current = byRequester.get(name) ?? { name, count: 0, open: 0 };
      current.count += 1;
      if (!['FINALIZADO', 'ANULADO'].includes(order.status)) current.open += 1;
      byRequester.set(name, current);

      if (order.completed_at) {
        totalAttentionMs += order.completed_at.getTime() - order.created_at.getTime();
        attended += 1;
      }
    }

    res.json({
      from,
      to,
      total: orders.length,
      open: orders.filter((order) => !['FINALIZADO', 'ANULADO'].includes(order.status)).length,
      average_attention_hours: attended > 0 ? totalAttentionMs / attended / (60 * 60 * 1000) : null,
      by_month: [...byMonth.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, count]) => ({ month, count })),
      by_status: [...byStatus.entries()].map(([status, count]) => ({ status, count })),
      top_requesters: [...byRequester.values()].sort((a, b) => b.count - a.count).slice(0, 15),
      orders: orders.slice(0, 100),
    });
  } catch (error) {
    console.error('Error calculando solicitudes:', error);
    res.status(500).json({ error: 'No se pudieron calcular las solicitudes' });
  }
};