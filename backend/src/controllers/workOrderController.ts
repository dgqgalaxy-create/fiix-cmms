import { workOrderPeriod } from '../utils/workOrderPeriod';
import fs from 'fs';
import path from 'path';
import { getUploadsRoot, urlToRelativeUploadPath } from '../utils/uploadsCleanup';
import { touchWorkOrderActivity, withUnreadState } from '../utils/workOrderActivity';
import { emitWebhook } from '../services/webhookService';
import { evaluateApproval } from './approvalController';
import { Request, Response } from 'express';
import { mergePortalConfig } from '../utils/portalConfig';
import type { Prisma } from '@prisma/client';
import { isUuid } from '../middlewares/uuidParams';
import prisma from '../config/prisma';
import { customFieldWhere, withCustomField } from '../utils/customFieldFilter';
import { missingRequiredField } from '../utils/fieldConfig';
import { AuthRequest } from '../middlewares/authMiddleware';
import { emitRefresh, emitWorkOrderUpdated } from '../utils/socket';
import { parseEstimatedHours } from '../utils/laborEstimate';
import { triggerNewWorkOrderNotification, triggerWorkOrderAssignedNotification } from '../services/NotificationService';
import { computeWorkOrderSla, getSlaSettings } from '../services/SlaService';
import type { SlaPolicy } from '../services/SlaService';
import { formatWorkOrderFolio } from '../utils/folio';
import { cleanTaskList } from './woTemplateController';
import { reschedulePlanFromClose } from '../utils/pmGenerator';
import { parseDateInput } from '../utils/parseDateInput';
import { writeAuditLog } from '../utils/auditLog';
import { PRODUCTION_LINES, resolveProductionLine } from '../utils/assetSection';
import { resolvePartsUnitCost } from '../utils/resolvePartsUnitCost';
import { parseQty } from '../utils/qtyMode';
import { tryConsumeStock } from '../utils/stockMutation';
import { diffRequestedChanges, MAX_AUDIT_CHANGES } from '../utils/auditChanges';

const OPEN_WO_STATUSES = ['PENDIENTE', 'EN_PROCESO', 'EN_ESPERA'] as const;

/** Calendar-day difference (UTC date parts) between two timestamps; never negative. */
function calendarDaysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  const b = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  return Math.max(0, Math.floor((b - a) / 86_400_000));
}

/**
 * Home indicators: which L1–L5 lines are stopped by open CORRECTIVO/PREVENTIVO WOs with
 * machine_stopped=true, days since the last corrective stoppage event (any status except ANULADO),
 * and the all-time best streak (bestStreakDays).
 *
 * Streak definition (same filters for every event: CORRECTIVO + machine_stopped + L1–L5 + not ANULADO):
 * - A "stoppage event" is the created_at of such a work order.
 * - Completed streaks = calendar-day gaps between consecutive events (sorted ascending).
 * - Current streak = days from the latest event to now (0 if any L1–L5 line is currently stopped
 *   by an open CORRECTIVO WO — open PREVENTIVO stoppages appear on chips but do not reset the streak).
 * - bestStreakDays = max(completed gaps, current streak). We do NOT invent a gap before the
 *   first recorded event (no plant "start of history" date in data).
 */
export const getLineStoppageStatus = async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const lineNames = [...PRODUCTION_LINES];
    const lineZoneOr = [
      { zone: { name: { in: lineNames, mode: 'insensitive' as const } } },
      { asset: { zone: { name: { in: lineNames, mode: 'insensitive' as const } } } },
    ];

    // Streak / récord: historically corrective-only.
    const stoppageWhere = {
      maintenance_type: 'CORRECTIVO' as const,
      machine_stopped: true,
      status: { not: 'ANULADO' as const },
      OR: lineZoneOr,
    };

    const stoppageSelect = {
      id: true,
      folio: true,
  last_activity_at: true,
      title: true,
      status: true,
      maintenance_type: true,
      created_at: true,
      asset: { select: { name: true, zone: { select: { name: true } } } },
      zone: { select: { name: true } },
    } as const;

    const [openStopped, historicalStoppages] = await Promise.all([
      prisma.workOrder.findMany({
        where: {
          maintenance_type: { in: ['CORRECTIVO', 'PREVENTIVO'] },
          machine_stopped: true,
          status: { in: [...OPEN_WO_STATUSES] },
          OR: lineZoneOr,
        },
        select: stoppageSelect,
        orderBy: { created_at: 'desc' },
      }),
      prisma.workOrder.findMany({
        where: stoppageWhere,
        select: stoppageSelect,
        orderBy: { created_at: 'asc' },
      }),
    ]);

    type StoppedWo = {
      id: string;
      folio: number;
      title: string;
      assetName: string;
      status: string;
      created_at: string;
    };

    const byLine = new Map<string, StoppedWo[]>();
    for (const line of PRODUCTION_LINES) byLine.set(line, []);

    let currentlyStoppedCorrective = false;
    for (const wo of openStopped) {
      const line =
        resolveProductionLine(wo.zone?.name) ||
        resolveProductionLine(wo.asset?.zone?.name);
      if (!line) continue;
      if (wo.maintenance_type === 'CORRECTIVO') currentlyStoppedCorrective = true;
      byLine.get(line)!.push({
        id: wo.id,
        folio: wo.folio,
        title: wo.title,
        assetName: wo.asset?.name || 'Sin equipo',
        status: wo.status,
        created_at: wo.created_at.toISOString(),
      });
    }

    const stoppedLines = PRODUCTION_LINES
      .filter((line) => (byLine.get(line)?.length || 0) > 0)
      .map((line) => ({
        line,
        workOrders: byLine.get(line)!,
      }));

    const now = new Date();
    let daysWithoutStoppage: number | null = null;
    let bestStreakDays: number | null = null;
    let lastStoppagePayload: {
      id: string;
      folio: number;
      title: string;
      line: string;
      assetName: string;
      created_at: string;
    } | null = null;

    // Zero streak only for open corrective stoppages (not preventivo chip hits).
    if (currentlyStoppedCorrective) {
      daysWithoutStoppage = 0;
    }

    const lastStoppage = historicalStoppages.length > 0
      ? historicalStoppages[historicalStoppages.length - 1]
      : null;

    if (lastStoppage) {
      const line =
        resolveProductionLine(lastStoppage.zone?.name) ||
        resolveProductionLine(lastStoppage.asset?.zone?.name) ||
        '—';
      lastStoppagePayload = {
        id: lastStoppage.id,
        folio: lastStoppage.folio,
        title: lastStoppage.title,
        line,
        assetName: lastStoppage.asset?.name || 'Sin equipo',
        created_at: lastStoppage.created_at.toISOString(),
      };
      if (daysWithoutStoppage === null) {
        daysWithoutStoppage = calendarDaysBetween(lastStoppage.created_at, now);
      }

      // Max calendar-day gap between consecutive historical events.
      let maxGap = 0;
      for (let i = 1; i < historicalStoppages.length; i++) {
        const gap = calendarDaysBetween(
          historicalStoppages[i - 1].created_at,
          historicalStoppages[i].created_at,
        );
        if (gap > maxGap) maxGap = gap;
      }
      // Include the open streak (last â†’ now), already 0 when a corrective line is currently stopped.
      const currentForBest = daysWithoutStoppage ?? 0;
      bestStreakDays = Math.max(maxGap, currentForBest);
    }

    res.json({
      lines: [...PRODUCTION_LINES],
      stoppedLines,
      daysWithoutStoppage,
      bestStreakDays,
      lastStoppageAt: lastStoppagePayload?.created_at ?? null,
      lastStoppage: lastStoppagePayload,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error al obtener estado de líneas paradas' });
  }
};

export const getRequesters = async (req: Request, res: Response): Promise<void> => {
  try {
    const requesters = await prisma.workOrder.findMany({
      where: { requester_name: { not: null } },
      select: { requester_name: true },
      distinct: ['requester_name']
    });
    const names = requesters.map(r => r.requester_name).filter(Boolean);
    res.json(names);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error al obtener solicitantes' });
  }
};

const WO_LIST_SELECT = {
  id: true,
  folio: true,
  approval_status: true,
  last_activity_at: true,
  title: true,
  description: true,
  status: true,
  hold_reason: true,
  priority: true,
  maintenance_type: true,
  machine_stopped: true,
  requester_name: true,
  production_group: true,
  scheduled_date: true,
  due_date: true,
  started_at: true,
  paused_at: true,
  last_resumed_at: true,
  accumulated_time_ms: true,
  completed_at: true,
  created_at: true,
  updated_at: true,
  request_image_url: true,
  before_image_url: true,
  after_image_url: true,
  resolution_notes: true,
  maintenance_plan_id: true,
  estimated_hours: true,
  asset_id: true,
  reopen_count: true,
  reopened_at: true,
  reopen_reason: true,
  checklist_row: { select: { id: true, activity_name: true, checklist: { select: { id: true, date: true } } } },
  asset: { select: { id: true, name: true, internal_code: true, is_critical: true, warranty_until: true, warranty_notes: true } },
  zone: { select: { id: true, name: true } },
  created_by: { select: { id: true, name: true } },
  assigned_technicians: { select: { id: true, name: true } },
  crew: { select: { id: true, name: true } },
  contractor: { select: { id: true, name: true } },
  _count: { select: { comments: true } },
  comments: {
    orderBy: { created_at: 'desc' as const },
    take: 1,
    select: {
      id: true,
      body: true,
      created_at: true,
      attachment_url: true,
      author: { select: { id: true, name: true } },
    },
  },
};

function parseYmdEnd(value: string): Date {
  if (value.length <= 10) return new Date(`${value}T23:59:59.999`);
  return new Date(value);
}

function parseYmdStart(value: string): Date {
  if (value.length <= 10) return new Date(`${value}T00:00:00.000`);
  return new Date(value);
}

function buildWorkOrderWhere(req: AuthRequest): Record<string, unknown> {
  const {
    tab,
    status,
    priority,
    maintenanceType,
    unassigned,
    q,
    requester,
    zoneIds,
    startDate,
    endDate,
    scheduledFrom,
    scheduledTo,
    completedFrom,
    completedTo,
    assignedTo,
    openOnly,
    includeUnscheduled,
    overdue,
    categoryId,
    approvalPending,
  } = req.query;

  const and: Record<string, unknown>[] = [];

  const openStatuses = { notIn: ['FINALIZADO', 'ANULADO'] as const };

  if (tab === 'history') {
    and.push({ status: { in: ['FINALIZADO', 'ANULADO'] } });
  } else if (tab === 'active' || tab === 'mine') {
    and.push({ status: openStatuses });
  } else if (openOnly === '1' || openOnly === 'true') {
    and.push({ status: openStatuses });
  }

  if (tab === 'mine' || assignedTo) {
    const uid = String(assignedTo || req.user?.userId || '');
    if (uid) and.push({ assigned_technicians: { some: { id: uid } } });
  }

  // OR entre las zonas elegidas; AND con el resto de filtros, antes de paginar.
  if (typeof zoneIds === 'string') {
    const selectedZoneIds = [...new Set(zoneIds.split(',').map((id) => id.trim()).filter(Boolean))];
    if (selectedZoneIds.length > 0) and.push({ zone_id: { in: selectedZoneIds } });
  }

  if (status) and.push({ status: String(status) });
  if (req.query.excludeCancelled === 'true') and.push({ status: { not: 'ANULADO' } });
  if (priority) and.push({ priority: String(priority) });
  if (maintenanceType) and.push({ maintenance_type: String(maintenanceType) });
  if (categoryId) and.push({ category_id: String(categoryId) });
  if (unassigned === '1' || unassigned === 'true') {
    and.push({ assigned_technicians: { none: {} } });
  }
  if (approvalPending === '1' || approvalPending === 'true') {
    // Órdenes que esperan aprobación (alerta de Inicio).
    and.push({ approval_status: 'PENDIENTE' });
  }
  if (overdue === '1' || overdue === 'true') {
    // Órdenes abiertas cuyo límite ya venció (para el mini-resumen «Vencidas»).
    and.push({ status: openStatuses, due_date: { lt: new Date() } });
  }

  if (requester) {
    and.push({
      requester_name: { contains: String(requester), mode: 'insensitive' },
    });
  }

  if (startDate || endDate) {
    and.push(workOrderPeriod(startDate, endDate));
  }

  if (completedFrom || completedTo) {
    and.push({
      completed_at: {
        ...(completedFrom ? { gte: parseYmdStart(String(completedFrom)) } : {}),
        ...(completedTo ? { lte: parseYmdEnd(String(completedTo)) } : {}),
      },
    });
  }

  if (scheduledFrom || scheduledTo) {
    const from = scheduledFrom ? parseYmdStart(String(scheduledFrom)) : undefined;
    const to = scheduledTo ? parseYmdEnd(String(scheduledTo)) : undefined;
    const scheduledClause = {
      AND: [
        { scheduled_date: { not: null } },
        { due_date: { not: null } },
        ...(from ? [{ due_date: { gte: from } }] : []),
        ...(to ? [{ scheduled_date: { lte: to } }] : []),
      ],
    };
    if (includeUnscheduled === '1' || includeUnscheduled === 'true') {
      and.push({
        OR: [
          scheduledClause,
          {
            AND: [
              { status: 'PENDIENTE' },
              {
                OR: [{ scheduled_date: null }, { due_date: null }],
              },
            ],
          },
        ],
      });
    } else {
      and.push(scheduledClause);
    }
  }

  if (q) {
    const term = String(q).trim();
    if (term) {
      const folioNum = Number(term.replace(/^fol-?/i, '').replace(/^wo-?/i, ''));
      and.push({
        OR: [
          ...(Number.isFinite(folioNum) && folioNum > 0 ? [{ folio: folioNum }] : []),
          { title: { contains: term, mode: 'insensitive' } },
          { description: { contains: term, mode: 'insensitive' } },
          { requester_name: { contains: term, mode: 'insensitive' } },
          { asset: { name: { contains: term, mode: 'insensitive' } } },
          { asset: { internal_code: { contains: term, mode: 'insensitive' } } },
          { zone: { name: { contains: term, mode: 'insensitive' } } },
        ],
      });
    }
  }

  return and.length ? { AND: and } : {};
}

function mapWorkOrdersWithSla(workOrders: any[], sla_policy: SlaPolicy | null) {
  return workOrders.map((wo) => {
    const { _count, comments, ...rest } = wo;
    const latest = comments[0] || null;
    return {
      ...rest,
      comments_count: _count.comments,
      latest_comment: latest
        ? {
            id: latest.id,
            body: latest.body,
            created_at: latest.created_at,
            has_attachment: Boolean(latest.attachment_url),
            author: latest.author,
          }
        : null,
      // Con SLA desactivado no se expone el indicador: la UI oculta badges («Vencido», etc.).
      sla: sla_policy ? computeWorkOrderSla(wo, sla_policy) : null,
    };
  });
}

/** Conteo ligero para badge «Mis OT» (abiertas asignadas al usuario). */
export const getMineOpenCount = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({ error: 'No autenticado' });
      return;
    }
    const count = await prisma.workOrder.count({
      where: {
        status: { notIn: ['FINALIZADO', 'ANULADO'] },
        assigned_technicians: { some: { id: userId } },
      },
    });
    res.json({ count });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error al contar órdenes' });
  }
};

export const getWorkOrders = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    // Filtro por campo personalizado (M-8): ?cf=<clave>&cfv=<valor>.
    const where = withCustomField(buildWorkOrderWhere(req), await customFieldWhere(req.query, 'WORK_ORDER'));
    const { page, limit, sort } = req.query;
    const wantsPage = page != null || limit != null;

    let orderBy: any = { created_at: 'desc' };
    if (sort === 'oldest') orderBy = { folio: 'asc' };
    else if (sort === 'newest') orderBy = { folio: 'desc' };
    else if (sort === 'priority') orderBy = [{ priority: 'desc' }, { folio: 'desc' }];

    const { sla_enabled, sla_policy } = await getSlaSettings();
    const effectiveSlaPolicy = sla_enabled ? sla_policy : null;

    if (wantsPage) {
      const pageNum = Math.max(1, parseInt(String(page || '1'), 10) || 1);
      const limitNum = Math.min(200, Math.max(1, parseInt(String(limit || '20'), 10) || 20));
      const [total, workOrders] = await Promise.all([
        prisma.workOrder.count({ where }),
        prisma.workOrder.findMany({
          where,
          select: WO_LIST_SELECT,
          orderBy,
          skip: (pageNum - 1) * limitNum,
          take: limitNum,
        }),
      ]);
      const mapped = mapWorkOrdersWithSla(workOrders, effectiveSlaPolicy);
      const data = await withUnreadState(mapped, req.user?.userId);
      res.json({
        data,
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.max(1, Math.ceil(total / limitNum)),
      });
      return;
    }

    // Sin page/limit: lista filtrada completa (compat + export / calendario acotado).
    const workOrders = await prisma.workOrder.findMany({
      where,
      select: WO_LIST_SELECT,
      orderBy,
    });
    const mappedAll = mapWorkOrdersWithSla(workOrders, effectiveSlaPolicy);
    res.json(await withUnreadState(mappedAll, req.user?.userId));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error al obtener órdenes de trabajo' });
  }
};

export const getWorkOrdersSummary = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { startDate, endDate } = req.query;
    const whereClause = workOrderPeriod(startDate, endDate);

    const groupResult = await prisma.workOrder.groupBy({
      by: ['status'],
      _count: {
        id: true,
      },
      where: whereClause,
    });

    const summary: Record<string, number> = {
      PENDIENTE: 0,
      EN_PROCESO: 0,
      EN_ESPERA: 0,
      FINALIZADO: 0,
      ANULADO: 0,
      VENCIDAS: 0,
    };

    groupResult.forEach(item => {
      summary[item.status] = item._count.id;
    });

    summary.VENCIDAS = await prisma.workOrder.count({
      where: {
        ...whereClause,
        status: { notIn: ['FINALIZADO', 'ANULADO'] },
        due_date: { lt: new Date() },
      },
    });

    res.json(summary);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error al obtener resumen de órdenes de trabajo' });
  }
};

export const getWorkOrderById = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const workOrder = await prisma.workOrder.findUnique({
      where: { id },
      include: {
        asset: { include: { parent: { select: { id: true, name: true, internal_code: true } } } },
        zone: true,
        created_by: { select: { id: true, name: true } },
        assigned_technicians: { select: { id: true, name: true } },
        crew: {
          include: {
            members: { include: { user: { select: { id: true, name: true } } } },
          },
        },
        contractor: true,
        category: true,
        failure_problem: true,
        failure_cause: true,
        failure_remedy: true,
        checklist_row: { select: { id: true, activity_name: true, checklist: { select: { id: true, date: true } } } },
        inventory_transactions: {
          where: { amount: { lt: 0 } },
          include: {
            item: { select: { id: true, name: true, internal_code: true, uom: true, purchase_cost: true } },
          },
          orderBy: { created_at: 'asc' },
        },
      }
    });
    if (!workOrder) {
      res.status(404).json({ error: 'Orden no encontrada' });
      return;
    }
    const parts_cost_total = workOrder.inventory_transactions.reduce((sum, tx) => {
      const qty = Math.abs(tx.amount);
      return sum + qty * resolvePartsUnitCost(tx);
    }, 0);
    const { sla_enabled, sla_policy } = await getSlaSettings();
    res.json({
      ...workOrder,
      parts_cost_total: parseFloat(parts_cost_total.toFixed(2)),
      sla: sla_enabled ? computeWorkOrderSla(workOrder, sla_policy) : null,
    });
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener orden de trabajo' });
  }
};

export const createPublicWorkOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    const { asset_id, zone_id, requester_name, title, description, machine_stopped, production_group, maintenance_type, priority, location } = req.body;

    if (!asset_id || !title) {
      res.status(400).json({ error: 'asset_id and title are required' });
      return;
    }

    // Configuración del portal (Configuración â†’ Portal de solicitudes).
    const portalSettings = await prisma.systemSettings.findFirst({ select: { portal_config: true } });
    const portal = mergePortalConfig(portalSettings?.portal_config);
    const hasFile = Boolean((req as any).files?.['request_image']?.length);

    const missing = (label: string) => {
      res.status(400).json({ error: `Falta un dato obligatorio: ${label}` });
      return;
    };

    if (portal.fields.description.required && !String(description ?? '').trim()) {
      missing('Descripción');
      return;
    }
    if (portal.fields.requester.enabled && portal.fields.requester.required && !String(requester_name ?? '').trim()) {
      missing('Nombre del solicitante');
      return;
    }
    if (portal.fields.photo.enabled && portal.fields.photo.required && !hasFile) {
      missing('Foto de la falla');
      return;
    }

    const normalizeOption = (value: unknown, allowed: string[], fallback: string, label: string): string | null => {
      const raw = String(value ?? '').trim().toUpperCase();
      if (!raw) return fallback;
      if (!allowed.includes(raw)) {
        res.status(400).json({ error: `Valor no permitido en ${label}: ${raw}` });
        return null;
      }
      return raw;
    };

    const priorityValue = portal.fields.priority.enabled
      ? normalizeOption(priority, portal.options.priorities, portal.options.priorities[0], 'Prioridad')
      : portal.options.priorities[0];
    if (priorityValue === null) return;

    const maintenanceValue = portal.fields.maintenance_type.enabled
      ? normalizeOption(maintenance_type, portal.options.maintenance_types, portal.options.maintenance_types[0], 'Tipo de mantenimiento')
      : portal.options.maintenance_types[0];
    if (maintenanceValue === null) return;

    const productionValue = portal.fields.production_group.enabled
      ? normalizeOption(production_group, portal.options.production_groups, portal.options.production_groups[0], 'Grupo de producción')
      : portal.options.production_groups[0];
    if (productionValue === null) return;

    const fullDescription = location ? `Ubicación: ${location}\n\n${description || ''}` : description;

    // We need a created_by_id because the schema requires it. We assign it to an admin.
    const adminUser = await prisma.user.findFirst({ where: { role: 'ADMINISTRADOR' } });
    if (!adminUser) {
      res.status(500).json({ error: 'No admin user found to assign as creator' });
      return;
    }

    const files = (req as any).files as { [fieldname: string]: Express.Multer.File[] } | undefined;
    let request_image_url: string | undefined;
    if (files && files['request_image']) {
      request_image_url = `/uploads/${files['request_image'][0].filename}`;
    }

    if (requester_name) {
      const nameTrimmed = requester_name.trim();
      const existingReq = await prisma.requester.findUnique({ where: { name: nameTrimmed } });
      if (!existingReq) {
        await prisma.requester.create({ data: { name: nameTrimmed } });
      }
    }

    const newWorkOrder = await prisma.workOrder.create({
      data: {
        title,
        description: fullDescription,
        asset_id,
        zone_id,
        machine_stopped: portal.fields.machine_stopped.enabled
          ? (machine_stopped === true || machine_stopped === 'true')
          : false,
        requester_name: portal.fields.requester.enabled ? requester_name : null,
        created_by_id: adminUser.id,
        status: 'PENDIENTE' as any,
        priority: priorityValue as any,
        maintenance_type: maintenanceValue as any,
        production_group: productionValue as any,
        request_image_url,
      },
      include: {
        asset: true,
        zone: true,
      }
    });

    emitWorkOrderUpdated(newWorkOrder.id);
    void emitWebhook('work_order.created', {

      id: newWorkOrder.id,
      folio: newWorkOrder.folio,
      title: newWorkOrder.title,
      status: newWorkOrder.status,
      priority: newWorkOrder.priority,
    });
    void evaluateApproval(newWorkOrder.id);
    
    // Disparar notificaciones
    try {
      await triggerNewWorkOrderNotification(newWorkOrder);
    } catch (notifyError) {
      console.error('Error enviando notificaciones de solicitud pública:', notifyError);
    }

    res.status(201).json(newWorkOrder);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error al crear la orden de trabajo pública' });
  }
};

export const createWorkOrder = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { title, description, asset_id, zone_id, priority, maintenance_type, machine_stopped, requester_name, production_group, scheduled_date, due_date, category_id } = req.body;
    let { assigned_technicians_ids } = req.body;
    
    if (assigned_technicians_ids && !Array.isArray(assigned_technicians_ids)) {
      assigned_technicians_ids = [assigned_technicians_ids];
    }
    
    if (!req.user) {
      res.status(401).json({ error: 'No autorizado' });
      return;
    }

    const files = (req as any).files as { [fieldname: string]: Express.Multer.File[] };
    let request_image_url: string | undefined;
    
    if (files && files['request_image']) {
      request_image_url = `/uploads/${files['request_image'][0].filename}`;
    }

    const missing = await missingRequiredField('WORK_ORDER', req.body, files);
    if (missing) {
      res.status(400).json({ error: missing });
      return;
    }

    // Horas estimadas: planeación, solo Administrador/Gestionador.
    const estimate = parseEstimatedHours(req.user.role === 'TECNICO' ? null : req.body.estimated_hours);
    if (!estimate.ok) {
      res.status(400).json({ error: estimate.error });
      return;
    }

    // Orden levantada desde una fila «No OK» del checklist diario.
    let checklistRowId: string | null = null;
    if (req.body.checklist_row_id) {
      const row = isUuid(req.body.checklist_row_id)
        ? await prisma.dailyChecklistRow.findUnique({ where: { id: String(req.body.checklist_row_id) }, select: { id: true } })
        : null;
      if (!row) {
        res.status(400).json({ error: 'La fila del checklist no existe.' });
        return;
      }
      checklistRowId = row.id;
    }

    const newOrderTasks = cleanTaskList(req.body.tasks);

    if (requester_name) {
      const nameTrimmed = requester_name.trim();
      const existingReq = await prisma.requester.findUnique({ where: { name: nameTrimmed } });
      if (!existingReq) {
        await prisma.requester.create({ data: { name: nameTrimmed } });
      }
    }

    const newWorkOrder = await prisma.workOrder.create({
      data: {
        title,
        estimated_hours: estimate.value,
        description,
        asset_id,
        zone_id,
        priority,
        maintenance_type,
        machine_stopped: machine_stopped === true || machine_stopped === 'true',
        requester_name,
        production_group,
        status: 'PENDIENTE',
        ...(category_id ? { category_id: String(category_id) } : {}),
        scheduled_date: scheduled_date ? parseDateInput(scheduled_date) : null,
        due_date: due_date ? parseDateInput(due_date) : null,
        request_image_url,
        checklist_row_id: checklistRowId,
        created_by_id: req.user.userId,
        // Pasos copiados de una plantilla o de la orden duplicada.
        ...(newOrderTasks.length ? { tasks: { create: newOrderTasks.map((text, index) => ({ text, order: index })) } } : {}),
        // Base de la métrica de atención: si nace asignada, cuenta desde su creación.
        assigned_at: assigned_technicians_ids && assigned_technicians_ids.length > 0 ? new Date() : null,
        assigned_technicians: assigned_technicians_ids && assigned_technicians_ids.length > 0
          ? { connect: assigned_technicians_ids.map((id: string) => ({ id })) }
          : undefined
      },
      include: {
        asset: true,
        zone: true,
        category: true,
      }
    });

    emitWorkOrderUpdated(newWorkOrder.id);
    void evaluateApproval(newWorkOrder.id);
    // Los asignados reciben «Te asignaron…» en lugar del aviso general de orden nueva.
    const assignedIds: string[] = Array.isArray(assigned_technicians_ids)
      ? assigned_technicians_ids.map(String).filter((uid: string) => uid !== req.user!.userId)
      : [];
    try {
      await triggerNewWorkOrderNotification(newWorkOrder, assignedIds);
    } catch (notifyError) {
      console.error('Error enviando notificaciones de nueva orden:', notifyError);
    }
    try {
      await triggerWorkOrderAssignedNotification(newWorkOrder, assignedIds, req.user.userId);
    } catch (notifyError) {
      console.error('Error enviando aviso de asignación:', notifyError);
    }
    
    res.status(201).json(newWorkOrder);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error al crear orden de trabajo' });
  }
};

export const updateWorkOrder = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const { title, description, asset_id, status, hold_reason, resolution_notes, zone_id, priority, contractor_id, maintenance_type, machine_stopped, requester_name, production_group, signature_clean_area, signature_delivery, used_items, failure_problem_id, failure_cause_id, failure_remedy_id, scheduled_date, due_date, category_id } = req.body;
    let { assigned_technicians_ids } = req.body;
    if (typeof assigned_technicians_ids === 'string') {
      try {
        assigned_technicians_ids = JSON.parse(assigned_technicians_ids);
      } catch {
        assigned_technicians_ids = assigned_technicians_ids ? [assigned_technicians_ids] : [];
      }
    }
    const userRole = req.user?.role;
    const userId = req.user?.userId;

    // Buscar la orden actual para validaciones de estado
    const currentWorkOrder = await prisma.workOrder.findUnique({ 
      where: { id },
      include: { assigned_technicians: true }
    });
    if (!currentWorkOrder) {
      res.status(404).json({ error: 'Orden no encontrada' });
      return;
    }

    // Si la orden requiere aprobación, no puede iniciar ni finalizar todavía.
    if (currentWorkOrder.approval_status === 'PENDIENTE' && (status === 'EN_PROCESO' || status === 'FINALIZADO')) {
      res.status(400).json({ error: 'La orden requiere aprobación antes de iniciar o finalizar.' });
      return;
    }

    if (currentWorkOrder.status === 'FINALIZADO') {
      if (status === 'ANULADO') {
        res.status(400).json({ error: 'No se puede anular una orden finalizada.' });
        return;
      }
      if (status && status !== 'FINALIZADO') {
        res.status(400).json({ error: 'No se puede cambiar el estado de una orden finalizada.' });
        return;
      }
    }

    // Regla estricta: Los técnicos no pueden editar datos de origen.
    if (userRole === 'TECNICO') {
      if (currentWorkOrder.status === 'FINALIZADO') {
        res.status(403).json({ error: 'Prohibido: No puedes editar una orden que ya está finalizada.' });
        return;
      }
      
      if (title !== undefined || description !== undefined || asset_id !== undefined || assigned_technicians_ids !== undefined || zone_id !== undefined || priority !== undefined || maintenance_type !== undefined || requester_name !== undefined || production_group !== undefined) {
        res.status(403).json({ error: 'Prohibido: Los Técnicos no pueden alterar campos operativos o de asignación manual masiva.' });
        return;
      }
    }

    // Transiciones críticas: solo si el estado en BD sigue siendo el esperado
    if (status && status !== currentWorkOrder.status) {
      const allowedFrom: Record<string, string[]> = {
        PENDIENTE: ['EN_PROCESO', 'ANULADO'],
        EN_PROCESO: ['EN_ESPERA', 'FINALIZADO', 'ANULADO'],
        EN_ESPERA: ['EN_PROCESO', 'FINALIZADO', 'ANULADO'],
        FINALIZADO: [],
        ANULADO: [],
      };
      const from = currentWorkOrder.status;
      if (!(allowedFrom[from] || []).includes(status)) {
        res.status(409).json({
          error: `No se puede pasar de ${from} a ${status}. Otro usuario pudo haber actualizado la orden.`,
          current_status: from,
        });
        return;
      }

      // Pausar / finalizar / reanudar: el usuario debe estar asignado (usar Unirme/Colaborar).
      // Aceptar PENDIENTE â†’ EN_PROCESO sí auto-asigna más abajo.
      const isAssigned = currentWorkOrder.assigned_technicians.some((t) => t.id === userId);
      if (
        userId &&
        !isAssigned &&
        (from === 'EN_PROCESO' || from === 'EN_ESPERA') &&
        status !== 'ANULADO'
      ) {
        res.status(403).json({
          error: 'Debes unirte a la orden (Colaborar) antes de pausar, reanudar o finalizar.',
        });
        return;
      }
    }

    // Multer inyecta los archivos aquí
    const files = (req as any).files as { [fieldname: string]: Express.Multer.File[] };
    
    const updateData: any = { status, resolution_notes };

    if (zone_id !== undefined) updateData.zone_id = zone_id;
    if (priority !== undefined) updateData.priority = priority;
    if (category_id !== undefined) updateData.category_id = category_id ? String(category_id) : null;
    if (maintenance_type !== undefined) updateData.maintenance_type = maintenance_type;
    if (machine_stopped !== undefined) updateData.machine_stopped = machine_stopped === true || machine_stopped === 'true';
    if (requester_name !== undefined) updateData.requester_name = requester_name;
    if (production_group !== undefined) updateData.production_group = production_group;
    if (signature_clean_area !== undefined) updateData.signature_clean_area = signature_clean_area;
    if (signature_delivery !== undefined) updateData.signature_delivery = signature_delivery;
    if (failure_problem_id !== undefined) updateData.failure_problem_id = failure_problem_id;
    if (failure_cause_id !== undefined) updateData.failure_cause_id = failure_cause_id;
    if (failure_remedy_id !== undefined) updateData.failure_remedy_id = failure_remedy_id;
    if (scheduled_date !== undefined) updateData.scheduled_date = scheduled_date ? parseDateInput(scheduled_date) : null;
    if (due_date !== undefined) updateData.due_date = due_date ? parseDateInput(due_date) : null;
    
    // Personas que esta edición agrega a la orden: reciben «Te asignaron la orden …».
    let newlyAssignedIds: string[] = [];
    // Solo permitir que Administradores y Gestionadores reasignen masivamente
    if (userRole !== 'TECNICO' && assigned_technicians_ids !== undefined) {
      const previousIds = currentWorkOrder.assigned_technicians.map((tech) => tech.id);
      const nextIds: string[] = Array.isArray(assigned_technicians_ids) ? assigned_technicians_ids : [];
      const assignmentChanged =
        previousIds.length !== nextIds.length || previousIds.some((id) => !nextIds.includes(id));
      newlyAssignedIds = nextIds.filter((tid) => !previousIds.includes(tid));
      updateData.assigned_technicians = { set: nextIds.map((tid: string) => ({ id: tid })) };
      if (assignmentChanged) {
        // Rastrea la atención desde la última asignación y cuenta los rebotes (ping-pong).
        updateData.assigned_at = new Date();
        if (previousIds.length > 0 && nextIds.length > 0) {
          updateData.reassignment_count = currentWorkOrder.reassignment_count + 1;
        }
      }
    }

    // Auto-asignación al aceptar la orden (pasar de PENDIENTE a EN_PROCESO):
    // si no quedará ningún técnico asignado, se auto-asigna a quien la acepta,
    // sin importar su rol (técnico, gestionador o administrador).
    if (status === 'EN_PROCESO' && currentWorkOrder.status === 'PENDIENTE' && userId) {
      const willHaveTechnicians = (userRole !== 'TECNICO' && assigned_technicians_ids !== undefined)
        ? assigned_technicians_ids.length > 0
        : currentWorkOrder.assigned_technicians.length > 0;

      if (!willHaveTechnicians) {
        updateData.assigned_technicians = { set: [{ id: userId }] };
        // Primera asignación: marca el inicio del reloj de atención.
        if (!currentWorkOrder.assigned_at) updateData.assigned_at = new Date();
      }
    }
    
    // Transiciones de pausa/reanudación/cierre y consumo de repuestos: se resuelven
    // DENTRO de la transacción final, bajo bloqueo de la OT (ver más abajo). Así el
    // cierre y los descuentos son todo-o-nada: si el cierre falla (p. ej. conflicto 409
    // por otra actualización en paralelo), ningún repuesto queda descontado.

    // Repuestos usados: llegan como JSON string (FormData) o como arreglo directo.
    const parsedUsedItems: Array<{ item_id?: string; amount: unknown }> = [];
    if (used_items !== undefined && used_items !== null && String(used_items).trim() !== '') {
      let raw: unknown = used_items;
      if (typeof used_items === 'string') {
        try {
          raw = JSON.parse(used_items);
        } catch {
          res.status(400).json({ error: 'La lista de repuestos utilizados no es válida.' });
          return;
        }
      }
      if (!Array.isArray(raw)) {
        res.status(400).json({ error: 'La lista de repuestos utilizados no es válida.' });
        return;
      }
      for (const part of raw) {
        if (part && typeof part === 'object' && typeof (part as any).item_id === 'string') {
          parsedUsedItems.push({ item_id: (part as any).item_id, amount: (part as any).amount });
        }
      }
    }

    // Cierre: transición a FINALIZADO. completed_at y consumo se resuelven bajo bloqueo.
    const closing = status === 'FINALIZADO' && currentWorkOrder.status !== 'FINALIZADO';
    if (closing) {
      // Pasos del preventivo: todos deben quedar «Hecho» o «No aplica» antes de cerrar.
      const pendingTasks = await prisma.workOrderTask.count({ where: { work_order_id: id, status: 'PENDIENTE' } });
      if (pendingTasks > 0) {
        res.status(400).json({
          error: pendingTasks === 1
            ? 'Falta 1 paso por marcar en la lista de pasos. Márcalo como Hecho o No aplica antes de finalizar.'
            : `Faltan ${pendingTasks} pasos por marcar en la lista de pasos. Márcalos como Hecho o No aplica antes de finalizar.`,
          code: 'TASKS_PENDING',
        });
        return;
      }
    }

    let didConsumeInventory = false;
    // Cantidades YA validadas (parseQty) por ítem consumido, para auditar con precisión.
    const consumedByItem = new Map<string, number>();

    // Construir URLs de las imágenes
    if (files && files['before_image']) {
      updateData.before_image_url = `/uploads/${files['before_image'][0].filename}`;
    }
    if (files && files['after_image']) {
      updateData.after_image_url = `/uploads/${files['after_image'][0].filename}`;
    }

    // Comparar-y-actualizar bajo bloqueo de fila: cierre de la OT + consumo de repuestos
    // en UNA sola transacción (todo-o-nada). Si algo falla, la transacción revierte y no
    // queda ni el estado cambiado ni repuestos descontados.
    try {
      const updated = await prisma.$transaction(
        async (tx) => {
          // 1) Serializar los cambios sobre esta OT (cierres concurrentes se encolan aquí).
          await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "WorkOrder" WHERE id = ${id}::uuid FOR UPDATE`;

          const fresh = await tx.workOrder.findUnique({ where: { id } });
          if (!fresh) {
            throw Object.assign(new Error('NOT_FOUND'), { code: 'NOT_FOUND' });
          }
          // El estado cambió en paralelo respecto a la lectura inicial â†’ 409 (rollback total).
          if (status && status !== currentWorkOrder.status && fresh.status !== currentWorkOrder.status) {
            throw Object.assign(new Error('CONFLICT'), {
              code: 'CONFLICT',
              current_status: fresh.status,
            });
          }

          const merged: any = { ...updateData };
          if (contractor_id !== undefined) {
            merged.contractor_id = contractor_id ? String(contractor_id) : null;
          }

          // Pausar (EN_ESPERA): registrar motivo y momento de pausa.
          if (status === 'EN_ESPERA') {
            merged.hold_reason = hold_reason;
            if (fresh.status !== 'EN_ESPERA') {
              merged.paused_at = new Date();
            }
          }

          // Reanudar desde EN_ESPERA: limpiar la pausa.
          if (status && status !== 'EN_ESPERA' && fresh.status === 'EN_ESPERA') {
            merged.paused_at = null;
          }

          // Aceptar / reanudar trabajo: marcar inicio o última reanudación.
          if (status === 'EN_PROCESO' && fresh.status !== 'EN_PROCESO') {
            if (!fresh.started_at) {
              merged.started_at = new Date();
            }
            merged.last_resumed_at = new Date();
          }

          // Acumular tiempo de labor al pausar o finalizar (usa la fila ya bloqueada).
          if ((status === 'EN_ESPERA' || status === 'FINALIZADO') && fresh.status === 'EN_PROCESO') {
            if (fresh.last_resumed_at) {
              // Columna int64 (BigInt): sin recorte por overflow.
              merged.accumulated_time_ms =
                Number(fresh.accumulated_time_ms) + (Date.now() - fresh.last_resumed_at.getTime());
            }
            merged.last_resumed_at = null;
          }

          // Cierre: estampar completed_at y descontar repuestos en la misma transacción.
          if (closing) {
            // Preservar completed_at importado por CSV; solo estampar ahora si falta.
            merged.completed_at = fresh.completed_at ?? new Date();

            if (userId && parsedUsedItems.length > 0) {
              const folioLabel = formatWorkOrderFolio(fresh.folio);
              // Orden estable por item_id: evita interbloqueos entre cierres concurrentes
              // que consuman los mismos repuestos en distinto orden.
              const ordered = [...parsedUsedItems].sort((a, b) =>
                String(a.item_id).localeCompare(String(b.item_id))
              );
              for (const part of ordered) {
                if (!part.item_id) continue;

                const item = await tx.item.findUnique({ where: { id: part.item_id } });
                if (!item) {
                  throw Object.assign(new Error(`Repuesto no encontrado (${part.item_id})`), {
                    httpStatus: 400,
                  });
                }

                const quantity = parseQty(part.amount, item.qty_mode, {
                  fieldLabel: `La cantidad de "${item.name}"`,
                });
                if (!quantity.ok) {
                  throw Object.assign(new Error(quantity.error), { httpStatus: 400 });
                }

                // Baja atómica condicional: nunca deja el stock negativo, aunque otro
                // proceso retire el mismo ítem al mismo tiempo.
                const result = await tryConsumeStock(tx, item.id, quantity.value);
                if (!result.ok) {
                  throw Object.assign(
                    new Error(
                      `Stock insuficiente de "${item.name}". Disponible: ${result.available} ${item.uom}`
                    ),
                    { httpStatus: 400 }
                  );
                }

                await tx.inventoryTransaction.create({
                  data: {
                    item_id: item.id,
                    user_id: userId,
                    work_order_id: id,
                    unit_cost: item.purchase_cost ?? 0,
                    amount: -quantity.value,
                    reason: `Consumo OT ${folioLabel}`,
                  },
                });
                consumedByItem.set(item.id, quantity.value);
                didConsumeInventory = true;
              }
            }
          }

          return tx.workOrder.update({
            where: { id },
            data: { ...merged, last_activity_at: new Date() },
          });
        },
        { maxWait: 10_000, timeout: 20_000 }
      );

      emitWorkOrderUpdated(id);
      if (didConsumeInventory) emitRefresh('refresh_inventory');
      if (closing && updated.maintenance_plan_id && updated.completed_at) {
        void reschedulePlanFromClose(updated.maintenance_plan_id, updated.completed_at).catch((error) =>
          console.error('Reprogramar plan desde el cierre:', error)
        );
      }
      void emitWebhook('work_order.updated', {
        id,
        folio: currentWorkOrder.folio,
        status: (req.body?.status ? String(req.body.status) : currentWorkOrder.status),
        title: currentWorkOrder.title,
      });
      void evaluateApproval(id);

      const finalStatus = (status as string | undefined) || currentWorkOrder.status;
      if (newlyAssignedIds.length > 0 && finalStatus !== 'FINALIZADO' && finalStatus !== 'ANULADO') {
        void triggerWorkOrderAssignedNotification(
          {
            id,
            folio: currentWorkOrder.folio,
            title: (updateData.title as string | undefined) ?? currentWorkOrder.title,
            priority: (updateData.priority as string | undefined) ?? currentWorkOrder.priority,
          },
          newlyAssignedIds,
          userId
        ).catch((notifyError) => console.error('Error enviando aviso de asignación:', notifyError));
      }

      const actorName = userId
        ? (await prisma.user.findUnique({ where: { id: userId }, select: { name: true } }))?.name
        : null;
      const folioLabel = formatWorkOrderFolio(currentWorkOrder.folio);
      const statusPart =
        status && status !== currentWorkOrder.status
          ? `${currentWorkOrder.status} â†’ ${status}`
          : 'datos actualizados';
      const assignPart =
        userRole !== 'TECNICO' && assigned_technicians_ids !== undefined
          ? `; técnicos: ${assigned_technicians_ids.length}`
          : '';

      // Cambios concretos (antes â†’ después) cuando es edición de datos (no transición).
      let editChanges: Array<{ campo: string; antes: unknown; despues: unknown }> = [];
      const isTransition = status && status !== currentWorkOrder.status;
      if (!isTransition) {
        const labels: Record<string, string> = {
          priority: 'prioridad',
          maintenance_type: 'tipo de mantenimiento',
          machine_stopped: 'paro de máquina',
          requester_name: 'solicitante',
          production_group: 'grupo',
          zone_id: 'zona',
          scheduled_date: 'fecha programada',
          due_date: 'fecha límite',
          resolution_notes: 'notas de resolución',
          hold_reason: 'motivo de espera',
          signature_clean_area: 'firma área limpia',
          signature_delivery: 'firma entrega',
          title: 'título',
          description: 'descripción',
        };
        const beforeRec: Record<string, unknown> = {
          priority: currentWorkOrder.priority,
          maintenance_type: currentWorkOrder.maintenance_type,
          machine_stopped: currentWorkOrder.machine_stopped,
          requester_name: currentWorkOrder.requester_name,
          production_group: currentWorkOrder.production_group,
          zone_id: currentWorkOrder.zone_id,
          scheduled_date: currentWorkOrder.scheduled_date,
          due_date: currentWorkOrder.due_date,
          resolution_notes: currentWorkOrder.resolution_notes,
          hold_reason: currentWorkOrder.hold_reason,
          signature_clean_area: currentWorkOrder.signature_clean_area,
          signature_delivery: currentWorkOrder.signature_delivery,
          title: currentWorkOrder.title,
          description: currentWorkOrder.description,
        };
        // Solo campos que el cliente tocó (evita "cambios" por claves undefined).
        const has = (k: string) => (req.body as Record<string, unknown>)[k] !== undefined;
        const requestedEdit: Record<string, unknown> = {};
        if (has('priority')) requestedEdit.priority = updateData.priority;
        if (has('maintenance_type')) requestedEdit.maintenance_type = updateData.maintenance_type;
        if (has('machine_stopped')) requestedEdit.machine_stopped = updateData.machine_stopped;
        if (has('requester_name')) requestedEdit.requester_name = updateData.requester_name;
        if (has('production_group')) requestedEdit.production_group = updateData.production_group;
        if (has('zone_id')) requestedEdit.zone_id = updateData.zone_id;
        if (has('scheduled_date')) requestedEdit.scheduled_date = updateData.scheduled_date;
        if (has('due_date')) requestedEdit.due_date = updateData.due_date;
        if (has('resolution_notes')) requestedEdit.resolution_notes = updateData.resolution_notes;
        if (has('hold_reason')) requestedEdit.hold_reason = updateData.hold_reason;
        if (has('signature_clean_area')) requestedEdit.signature_clean_area = updateData.signature_clean_area;
        if (has('signature_delivery')) requestedEdit.signature_delivery = updateData.signature_delivery;
        editChanges = diffRequestedChanges(beforeRec, requestedEdit, labels).slice(0, MAX_AUDIT_CHANGES);
      }

      await writeAuditLog({
        userId,
        userName: actorName,
        action: isTransition ? 'UPDATE_WO_STATUS' : 'UPDATE_WORK_ORDER',
        entity: 'work_order',
        entityId: id,
        summary: `${folioLabel}: ${statusPart}${assignPart}${editChanges.length ? ` · ${editChanges.length} campo(s) editado(s)` : ''}`,
        meta: {
          from_status: currentWorkOrder.status,
          to_status: status || currentWorkOrder.status,
          assigned_technicians_ids: assigned_technicians_ids ?? null,
          ...(editChanges.length > 0
            ? { changes: editChanges as unknown as Prisma.InputJsonValue }
            : {}),
          consumed_parts: didConsumeInventory
            ? (Array.from(consumedByItem.entries()).map(([itemId, amount]) => ({
                item_id: itemId,
                amount,
              })) as unknown as Prisma.InputJsonValue)
            : null,
        },
      });

      res.json(updated);
    } catch (txError: any) {
      if (txError?.code === 'NOT_FOUND') {
        res.status(404).json({ error: 'Orden no encontrada' });
        return;
      }
      if (txError?.code === 'CONFLICT') {
        res.status(409).json({
          error: 'Otro usuario ya actualizó el estado de esta orden. Recarga e inténtalo de nuevo.',
          current_status: txError.current_status,
        });
        return;
      }
      // Errores de negocio lanzados dentro de la transacción (consumo inválido, stock
      // insuficiente, repuesto inexistente…). La transacción ya se revirtió completa.
      if (txError?.httpStatus && Number.isInteger(txError.httpStatus)) {
        res.status(txError.httpStatus).json({
          error: txError.message || 'No se pudo cerrar la orden de trabajo',
        });
        return;
      }
      throw txError;
    }
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error al actualizar orden de trabajo' });
  }
};

/**
 * Elimina una orden de trabajo y TODO lo que dependía de ella, como si nunca
 * se hubiera registrado: fotos/evidencias, movimientos de refacciones (devolviendo
 * el stock), comentarios, documentos, costos, paros reportados, relaciones, etc.
 *
 * Requiere la contraseña maestra (middleware `verifyDevPasswordStrict` en la ruta)
 * y deja constancia de la eliminación en la bitácora de auditoría, incluyendo los
 * movimientos de inventario revertidos.
 */
export const deleteWorkOrder = async (req: AuthRequest, res: Response): Promise<void> => {
  const id = req.params.id as string;
  const userId = req.user?.userId ?? null;

  try {
    const current = await prisma.workOrder.findUnique({
      where: { id },
      include: {
        asset: { select: { name: true } },
        zone: { select: { name: true } },
        created_by: { select: { name: true } },
        costs: { select: { amount: true, description: true } },
        comments: {
          select: {
            id: true,
            body: true,
            attachment_url: true,
            attachment_name: true,
            created_at: true,
          },
        },
        documents: { select: { id: true, file_url: true, file_name: true, title: true } },
        inventory_transactions: {
          select: {
            id: true,
            item_id: true,
            amount: true,
            reason: true,
            unit_cost: true,
            external_id: true,
            created_at: true,
          },
          orderBy: { created_at: 'asc' },
        },
        downtimes: { select: { id: true } },
        relations_from: { select: { id: true } },
        relations_to: { select: { id: true } },
        approvals: { select: { id: true } },
        sla_events: { select: { id: true } },
      },
    });

    if (!current) {
      res.status(404).json({ error: 'Orden no encontrada' });
      return;
    }

    // Archivos físicos a borrar después de confirmar la transacción.
    const fileUrls = [
      current.request_image_url,
      current.before_image_url,
      current.after_image_url,
      current.signature_clean_area,
      current.signature_delivery,
      ...current.documents.map((d) => d.file_url),
      ...current.comments.map((c) => c.attachment_url),
    ].filter((url): url is string => Boolean(url));

    const restoredStock = await prisma.$transaction(
      async (tx) => {
        const restored: Array<{
          item_id: string;
          amount: number;
          direction: 'devuelto' | 'retirado';
          reason: string;
          unit_cost: number | null;
        }> = [];

        // Deshacer el efecto de cada movimiento de la OT sobre el stock:
        // una salida (amount < 0) devuelve piezas; una entrada las retira.
        for (const movement of current.inventory_transactions) {
          if (!movement.amount) continue;
          const item = await tx.item.findUnique({
            where: { id: movement.item_id },
            select: { stock: true },
          });
          if (!item) continue;
          const nextStock =
            movement.amount < 0
              ? item.stock + Math.abs(movement.amount)
              : Math.max(0, item.stock - movement.amount);
          await tx.item.update({
            where: { id: movement.item_id },
            data: { stock: nextStock },
          });
          restored.push({
            item_id: movement.item_id,
            amount: Math.abs(movement.amount),
            direction: movement.amount < 0 ? 'devuelto' : 'retirado',
            reason: movement.reason,
            unit_cost: movement.unit_cost ?? null,
          });
        }

        if (current.inventory_transactions.length > 0) {
          await tx.inventoryTransaction.deleteMany({ where: { work_order_id: id } });
        }

        // Documentos y paros quedan con SetNull al borrar la OT; aquí se eliminan
        // porque formaban parte de la orden (se borran también sus archivos).
        await tx.document.deleteMany({ where: { work_order_id: id } });
        await tx.assetDowntime.deleteMany({ where: { work_order_id: id } });

        // El resto (comentarios, costos, aprobaciones, SLA, vistas, relaciones)
        // se elimina en cascada.
        await tx.workOrder.delete({ where: { id } });

        return restored;
      },
      { maxWait: 10_000, timeout: 30_000 }
    );

    // Fotos/evidencias/adjuntos: borrado físico best-effort (fuera de la transacción).
    const uploadsRoot = getUploadsRoot();
    const deletedFiles: string[] = [];
    const failedFiles: string[] = [];
    for (const url of fileUrls) {
      const relative = urlToRelativeUploadPath(url);
      if (!relative) continue; // data: URLs (firmas en base64) no son archivos
      try {
        await fs.promises.unlink(path.join(uploadsRoot, relative));
        deletedFiles.push(relative);
      } catch (fileError: any) {
        if (fileError?.code !== 'ENOENT') {
          failedFiles.push(relative);
          console.warn('[deleteWorkOrder] No se pudo borrar el archivo:', relative, fileError);
        }
      }
    }

    const actor = userId
      ? await prisma.user.findUnique({ where: { id: userId }, select: { name: true } })
      : null;
    const folioLabel = formatWorkOrderFolio(current.folio);
    const totalCosts = current.costs.reduce((sum, cost) => sum + Number(cost.amount || 0), 0);

    await writeAuditLog({
      userId,
      userName: actor?.name ?? null,
      action: 'WORK_ORDER_DELETED',
      entity: 'work_order',
      entityId: id,
      summary:
        `Orden eliminada ${folioLabel} · ${current.title} · estado ${current.status}` +
        (restoredStock.length > 0
          ? ` · ${restoredStock.length} movimiento(s) de refacción revertidos al inventario`
          : ''),
      meta: {
        folio: current.folio,
        status: current.status,
        title: current.title,
        description: current.description,
        asset: current.asset?.name ?? null,
        zone: current.zone?.name ?? null,
        created_by: current.created_by?.name ?? null,
        completed_at: current.completed_at ? current.completed_at.toISOString() : null,
        resolution_notes: current.resolution_notes ?? null,
        inventory_movements: current.inventory_transactions.slice(0, 100).map((movement) => ({
          item_id: movement.item_id,
          amount: movement.amount,
          reason: movement.reason,
          unit_cost: movement.unit_cost ?? null,
          external_id: movement.external_id ?? null,
          created_at: movement.created_at.toISOString(),
        })),
        inventory_movements_total: current.inventory_transactions.length,
        restored_stock: restoredStock,
        costs: current.costs.slice(0, 50).map((cost) => ({ amount: cost.amount, description: cost.description })),
        costs_total: totalCosts,
        comments: current.comments.slice(0, 50).map((comment) => ({
          body: comment.body.slice(0, 200),
          attachment_name: comment.attachment_name ?? null,
          created_at: comment.created_at.toISOString(),
        })),
        documents: current.documents.map((doc) => doc.file_name),
        deleted_files: deletedFiles,
        failed_files: failedFiles,
        related_counts: {
          comments: current.comments.length,
          documents: current.documents.length,
          costs: current.costs.length,
          downtimes: current.downtimes.length,
          relations: current.relations_from.length + current.relations_to.length,
          approvals: current.approvals.length,
          sla_events: current.sla_events.length,
        },
      },
    });

    emitWorkOrderUpdated(id);
    if (restoredStock.length > 0) emitRefresh('refresh_inventory');

    res.json({
      message: 'Orden eliminada con éxito',
      restored_stock: restoredStock.length,
      deleted_files: deletedFiles.length,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error al eliminar orden de trabajo' });
  }
};

export const joinWorkOrder = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const userId = req.user?.userId;

    if (!userId) {
      res.status(401).json({ error: 'No autorizado' });
      return;
    }

    const currentWorkOrder = await prisma.workOrder.findUnique({ 
      where: { id },
      include: { assigned_technicians: true }
    });

    if (!currentWorkOrder) {
      res.status(404).json({ error: 'Orden no encontrada' });
      return;
    }

    if (currentWorkOrder.status === 'FINALIZADO' || currentWorkOrder.status === 'ANULADO') {
      res.status(400).json({ error: 'No puedes unirte a una orden finalizada o anulada' });
      return;
    }

    // Connect user
    const updated = await prisma.workOrder.update({
      where: { id },
      data: {
        assigned_technicians: {
          connect: [{ id: userId }]
        }
      },
      include: {
        asset: true,
        zone: true,
        created_by: { select: { id: true, name: true } },
        assigned_technicians: { select: { id: true, name: true } }
      }
    });

    emitWorkOrderUpdated(id);
    res.json(updated);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error al unirse a la orden' });
  }
};
/** POST /api/work-orders/:id/seen — marca la orden como revisada por el usuario. */
export const markWorkOrderSeen = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const workOrderId = req.params.id as string;
    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({ error: 'No autenticado' });
      return;
    }
    await prisma.workOrderView.upsert({
      where: { user_id_work_order_id: { user_id: userId, work_order_id: workOrderId } },
      update: { last_seen_at: new Date() },
      create: { user_id: userId, work_order_id: workOrderId },
    });
    res.json({ success: true });
  } catch (error) {
    console.error('Error marcando la OT como vista:', error);
    res.status(500).json({ error: 'No se pudo marcar la orden como revisada' });
  }
};