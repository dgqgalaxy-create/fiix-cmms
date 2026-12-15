import { Response } from 'express';
import prisma from '../config/prisma';
import { AuthRequest } from '../middlewares/authMiddleware';
import { isUuid } from '../middlewares/uuidParams';

/** Ventana del aviso de falla repetida. */
const REPEAT_WINDOW_DAYS = 30;

/**
 * GET /api/work-orders/recent-failures?asset_id=&exclude=
 * Correctivos del equipo en los últimos 30 días (sin anuladas). Sirve para avisar
 * «falla repetida» al levantar una orden y en el detalle de la orden.
 */
export const getRecentAssetFailures = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const assetId = req.query.asset_id;
    const exclude = req.query.exclude;
    if (!isUuid(assetId)) {
      res.status(400).json({ error: 'Equipo inválido' });
      return;
    }
    const since = new Date(Date.now() - REPEAT_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const where = {
      asset_id: String(assetId),
      maintenance_type: 'CORRECTIVO' as const,
      status: { not: 'ANULADO' as const },
      created_at: { gte: since },
      ...(isUuid(exclude) ? { id: { not: String(exclude) } } : {}),
    };
    const [count, orders] = await Promise.all([
      prisma.workOrder.count({ where }),
      prisma.workOrder.findMany({
        where,
        orderBy: { created_at: 'desc' },
        take: 5,
        select: {
          id: true,
          folio: true,
          title: true,
          status: true,
          created_at: true,
          failure_problem: { select: { name: true } },
        },
      }),
    ]);
    res.json({ days: REPEAT_WINDOW_DAYS, count, orders });
  } catch (error) {
    console.error('Error fetching recent asset failures:', error);
    res.status(500).json({ error: 'No se pudieron consultar las fallas recientes del equipo' });
  }
};

/**
 * GET /api/rca/suggestions?problem_id=&asset_id=
 * Causa → solución más registradas para un problema, contando aparte las del mismo
 * equipo. Solo combinaciones activas del catálogo y coherentes con el problema.
 */
export const getRcaSuggestions = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const problemId = req.query.problem_id;
    const assetId = req.query.asset_id;
    if (!isUuid(problemId)) {
      res.status(400).json({ error: 'Problema inválido' });
      return;
    }
    const base = { failure_problem_id: String(problemId), failure_cause_id: { not: null }, status: { not: 'ANULADO' as const } };
    const [overall, onAsset] = await Promise.all([
      prisma.workOrder.groupBy({ by: ['failure_cause_id', 'failure_remedy_id'], where: base, _count: { _all: true } }),
      isUuid(assetId)
        ? prisma.workOrder.groupBy({ by: ['failure_cause_id', 'failure_remedy_id'], where: { ...base, asset_id: String(assetId) }, _count: { _all: true } })
        : Promise.resolve([] as Array<{ failure_cause_id: string | null; failure_remedy_id: string | null; _count: { _all: number } }>),
    ]);
    if (overall.length === 0) {
      res.json({ suggestions: [] });
      return;
    }
    const key = (causeId: string | null, remedyId: string | null) => `${causeId}|${remedyId ?? ''}`;
    const assetCounts = new Map(onAsset.map((row) => [key(row.failure_cause_id, row.failure_remedy_id), row._count._all]));

    const causeIds = [...new Set(overall.map((row) => row.failure_cause_id).filter((id): id is string => !!id))];
    const remedyIds = [...new Set(overall.map((row) => row.failure_remedy_id).filter((id): id is string => !!id))];
    const [causes, remedies] = await Promise.all([
      prisma.failureCause.findMany({ where: { id: { in: causeIds }, problem_id: String(problemId), is_active: true }, select: { id: true, name: true } }),
      remedyIds.length
        ? prisma.failureRemedy.findMany({ where: { id: { in: remedyIds }, is_active: true }, select: { id: true, name: true, cause_id: true } })
        : Promise.resolve([] as Array<{ id: string; name: string; cause_id: string }>),
    ]);
    const causeById = new Map(causes.map((cause) => [cause.id, cause]));
    const remedyById = new Map(remedies.map((remedy) => [remedy.id, remedy]));

    const suggestions = overall
      .map((row) => {
        const cause = row.failure_cause_id ? causeById.get(row.failure_cause_id) : undefined;
        if (!cause) return null;
        const remedy = row.failure_remedy_id ? remedyById.get(row.failure_remedy_id) : undefined;
        // Remedio inactivo o de otra causa: se sugiere solo la causa.
        const validRemedy = remedy && remedy.cause_id === cause.id ? remedy : undefined;
        return {
          cause_id: cause.id,
          cause_name: cause.name,
          remedy_id: validRemedy?.id ?? null,
          remedy_name: validRemedy?.name ?? null,
          count: row._count._all,
          asset_count: assetCounts.get(key(row.failure_cause_id, row.failure_remedy_id)) ?? 0,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    // Une las filas que quedaron iguales (p. ej. remedio inactivo → solo causa).
    const merged = new Map<string, (typeof suggestions)[number]>();
    for (const item of suggestions) {
      const k = key(item.cause_id, item.remedy_id);
      const prev = merged.get(k);
      if (prev) {
        prev.count += item.count;
        prev.asset_count += item.asset_count;
      } else {
        merged.set(k, { ...item });
      }
    }
    const top = [...merged.values()]
      .sort((a, b) => b.asset_count - a.asset_count || b.count - a.count || a.cause_name.localeCompare(b.cause_name, 'es'))
      .slice(0, 3);
    res.json({ suggestions: top });
  } catch (error) {
    console.error('Error fetching RCA suggestions:', error);
    res.status(500).json({ error: 'No se pudieron consultar las sugerencias del árbol de fallas' });
  }
};

/**
 * GET /api/checklists/:id/work-orders
 * Órdenes creadas desde las filas «No OK» de un checklist (para mostrar su folio en la fila).
 */
export const getChecklistWorkOrders = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const orders = await prisma.workOrder.findMany({
      where: { checklist_row: { checklist_id: id } },
      orderBy: { created_at: 'asc' },
      select: { id: true, folio: true, status: true, checklist_row_id: true },
    });
    res.json(orders);
  } catch (error) {
    console.error('Error fetching checklist work orders:', error);
    res.status(500).json({ error: 'No se pudieron cargar las órdenes del checklist' });
  }
};
