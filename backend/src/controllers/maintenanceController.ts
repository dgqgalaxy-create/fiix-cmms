import { Request, Response } from 'express';
import prisma from '../config/prisma';
import { emitRefresh } from '../utils/socket';
import { parseDateInput } from '../utils/parseDateInput';
import { classifyPlanSizing, parseEstimatedHours } from '../utils/laborEstimate';
import { AuthRequest } from '../middlewares/authMiddleware';
import { advancePlanDueDate, findOpenPlanOrder, generatePlanWorkOrder } from '../utils/pmGenerator';

const MAX_TASKS = 50;
const MAX_TASK_LENGTH = 300;
const OPEN_STATUSES = ['PENDIENTE', 'EN_PROCESO', 'EN_ESPERA'] as const;

/** Pasos del plan: textos no vacíos, recortados. `undefined` = no vino en el request. */
function parseTasks(raw: unknown): { ok: true; value: string[] | undefined } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (!Array.isArray(raw)) return { ok: false, error: 'Los pasos del plan deben ser una lista.' };
  const tasks = raw.map((task) => String(task ?? '').trim()).filter(Boolean);
  if (tasks.length > MAX_TASKS) return { ok: false, error: `Un plan admite hasta ${MAX_TASKS} pasos.` };
  if (tasks.some((task) => task.length > MAX_TASK_LENGTH)) {
    return { ok: false, error: `Cada paso admite hasta ${MAX_TASK_LENGTH} caracteres.` };
  }
  return { ok: true, value: tasks };
}

/** Responsables y cuadrilla: solo usuarios / cuadrillas que existan y estén activos. */
async function parseAssignment(body: any): Promise<
  { ok: true; userIds: string[] | undefined; crewId: string | null | undefined } | { ok: false; error: string }
> {
  let userIds: string[] | undefined;
  if (body.assigned_user_ids !== undefined) {
    if (!Array.isArray(body.assigned_user_ids)) return { ok: false, error: 'Los responsables deben ser una lista.' };
    const ids = [...new Set(body.assigned_user_ids.map((id: unknown) => String(id)).filter(Boolean))] as string[];
    const valid = ids.length
      ? await prisma.user.findMany({ where: { id: { in: ids }, is_active: true }, select: { id: true } }).catch(() => [])
      : [];
    if (valid.length !== ids.length) return { ok: false, error: 'Algún responsable no existe o está inactivo.' };
    userIds = ids;
  }
  let crewId: string | null | undefined;
  if (body.crew_id !== undefined) {
    crewId = body.crew_id ? String(body.crew_id) : null;
    if (crewId) {
      const crew = await prisma.crew.findFirst({ where: { id: crewId, is_active: true }, select: { id: true } }).catch(() => null);
      if (!crew) return { ok: false, error: 'La cuadrilla no existe o está inactiva.' };
    }
  }
  return { ok: true, userIds, crewId };
}

const SCHEDULE_MODES = ['FIJO', 'DESDE_CIERRE'] as const;
/** Modo de programación: `undefined` = no vino; null = inválido. */
function parseScheduleMode(raw: unknown): string | null | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const value = String(raw).toUpperCase();
  return (SCHEDULE_MODES as readonly string[]).includes(value) ? value : null;
}

const planInclude = {
  asset: true,
  crew: { select: { id: true, name: true } },
  required_items: { include: { item: true } },
} as const;

const HOUR_MS = 3_600_000;
/** OT cerradas más recientes de cada plan que se usan para comparar estimado contra real. */
const SIZING_SAMPLE = 10;

export const getMaintenancePlans = async (req: Request, res: Response) => {
  try {
    const plans = await prisma.maintenancePlan.findMany({
      include: planInclude,
      orderBy: { created_at: 'desc' }
    });
    const assigneeIds = [...new Set(plans.flatMap((plan) => plan.assigned_user_ids))];
    const assigneeUsers = assigneeIds.length
      ? await prisma.user.findMany({ where: { id: { in: assigneeIds } }, select: { id: true, name: true, is_active: true } })
      : [];
    const userById = new Map(assigneeUsers.map((user) => [user.id, user]));

    // Tamaño del preventivo: horas reales de sus últimas OT cerradas vs la estimación.
    const closed = plans.length
      ? await prisma.workOrder.findMany({
          where: { maintenance_plan_id: { in: plans.map((plan) => plan.id) }, status: 'FINALIZADO' },
          select: { maintenance_plan_id: true, accumulated_time_ms: true, completed_at: true, due_date: true },
          orderBy: { completed_at: 'desc' },
        })
      : [];
    const samplesByPlan = new Map<string, number[]>();
    const complianceByPlan = new Map<string, { on_time: number; late: number }>();
    for (const wo of closed) {
      if (!wo.maintenance_plan_id) continue;
      if (wo.due_date && wo.completed_at) {
        const stats = complianceByPlan.get(wo.maintenance_plan_id) ?? { on_time: 0, late: 0 };
        if (wo.completed_at.getTime() <= wo.due_date.getTime()) stats.on_time += 1;
        else stats.late += 1;
        complianceByPlan.set(wo.maintenance_plan_id, stats);
      }
      const list = samplesByPlan.get(wo.maintenance_plan_id) ?? [];
      if (list.length < SIZING_SAMPLE) list.push(Number(wo.accumulated_time_ms ?? 0) / HOUR_MS);
      samplesByPlan.set(wo.maintenance_plan_id, list);
    }
    const openOrders = plans.length
      ? await prisma.workOrder.findMany({
          where: { maintenance_plan_id: { in: plans.map((plan) => plan.id) }, status: { in: [...OPEN_STATUSES] } },
          select: { id: true, folio: true, maintenance_plan_id: true, due_date: true },
          orderBy: { created_at: 'desc' },
        })
      : [];
    const openByPlan = new Map<string, (typeof openOrders)[number]>();
    for (const wo of openOrders) if (wo.maintenance_plan_id && !openByPlan.has(wo.maintenance_plan_id)) openByPlan.set(wo.maintenance_plan_id, wo);
    res.json(
      plans.map((plan) => {
        const compliance = complianceByPlan.get(plan.id) ?? { on_time: 0, late: 0 };
        const measured = compliance.on_time + compliance.late;
        return {
          ...plan,
          assignees: plan.assigned_user_ids
            .map((id) => userById.get(id))
            .filter((user): user is { id: string; name: string; is_active: boolean } => Boolean(user)),
          open_order: openByPlan.get(plan.id) ?? null,
          compliance: { ...compliance, pct: measured ? Math.round((compliance.on_time / measured) * 100) : null },
          labor: classifyPlanSizing(plan.estimated_hours, samplesByPlan.get(plan.id) ?? []),
        };
      })
    );
  } catch (error) {
    console.error('Error fetching maintenance plans:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const createMaintenancePlan = async (req: Request, res: Response) => {
  try {
    const { 
      title, description, asset_id, frequency_type, frequency_value, 
      days_in_advance, is_active, required_items, next_due_date: nextDueRaw
    } = req.body;

    const estimate = parseEstimatedHours(req.body.estimated_hours);
    if (!estimate.ok) {
      res.status(400).json({ error: estimate.error });
      return;
    }
    const tasks = parseTasks(req.body.tasks);
    if (!tasks.ok) {
      res.status(400).json({ error: tasks.error });
      return;
    }
    const assignment = await parseAssignment(req.body);
    if (!assignment.ok) {
      res.status(400).json({ error: assignment.error });
      return;
    }
    const scheduleMode = parseScheduleMode(req.body.schedule_mode);
    if (scheduleMode === null) {
      res.status(400).json({ error: 'El modo de programación no es válido.' });
      return;
    }

    if (Array.isArray(required_items)) {
      for (const item of required_items) {
        const qty = Number(item.quantity_required);
        if (!Number.isFinite(qty) || qty <= 0) {
          res.status(400).json({ error: 'La cantidad de cada refacción del plan debe ser un número positivo mayor a 0.' });
          return;
        }
      }
    }

    // Primera fecha programada: si viene en el request se respeta (debe ser futura);
    // si no, se calcula a partir de hoy según la frecuencia.
    const now = new Date();
    let next_due_date: Date;
    const requestedDate = parseDateInput(nextDueRaw);
    if (requestedDate) {
      if (requestedDate.getTime() <= now.getTime()) {
        res.status(400).json({ error: 'La fecha programada debe ser una fecha futura.' });
        return;
      }
      next_due_date = requestedDate;
    } else {
      next_due_date = advancePlanDueDate(now, frequency_type, Number(frequency_value));
    }

    const plan = await prisma.maintenancePlan.create({
      data: {
        title,
        description,
        asset_id,
        frequency_type,
        frequency_value: Number(frequency_value),
        days_in_advance: Number(days_in_advance) || 3,
        is_active: is_active ?? true,
        estimated_hours: estimate.value,
        next_due_date,
        tasks: tasks.value ?? [],
        assigned_user_ids: assignment.userIds ?? [],
        crew_id: assignment.crewId ?? null,
        schedule_mode: scheduleMode ?? 'FIJO',
        required_items: {
          create: required_items?.map((item: any) => ({
            item_id: item.item_id,
            quantity_required: Number(item.quantity_required)
          })) || []
        }
      },
      include: planInclude
    });

    emitRefresh('refresh_maintenance');
    res.status(201).json(plan);
  } catch (error) {
    console.error('Error creating maintenance plan:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const updateMaintenancePlan = async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const { 
      title, description, asset_id, frequency_type, frequency_value, 
      days_in_advance, is_active, required_items, next_due_date: nextDueRaw
    } = req.body;

    const estimate = parseEstimatedHours(req.body.estimated_hours);
    if (!estimate.ok) {
      res.status(400).json({ error: estimate.error });
      return;
    }
    const tasks = parseTasks(req.body.tasks);
    if (!tasks.ok) {
      res.status(400).json({ error: tasks.error });
      return;
    }
    const assignment = await parseAssignment(req.body);
    if (!assignment.ok) {
      res.status(400).json({ error: assignment.error });
      return;
    }
    const scheduleMode = parseScheduleMode(req.body.schedule_mode);
    if (scheduleMode === null) {
      res.status(400).json({ error: 'El modo de programación no es válido.' });
      return;
    }

    if (Array.isArray(required_items)) {
      for (const item of required_items) {
        const qty = Number(item.quantity_required);
        if (!Number.isFinite(qty) || qty <= 0) {
          res.status(400).json({ error: 'La cantidad de cada refacción del plan debe ser un número positivo mayor a 0.' });
          return;
        }
      }
    }

    // Check if we need to recalculate next_due_date based on new frequency
    // For simplicity, we just update it if frequency changes
    const existing = await prisma.maintenancePlan.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ error: 'Plan not found' });
    }

    let next_due_date = existing.next_due_date;
    const requestedDate = parseDateInput(nextDueRaw);
    if (requestedDate) {
      if (requestedDate.getTime() <= Date.now()) {
        return res.status(400).json({ error: 'La fecha programada debe ser una fecha futura.' });
      }
      next_due_date = requestedDate;
    } else if (
      (frequency_type !== undefined && existing.frequency_type !== frequency_type) ||
      (frequency_value !== undefined && existing.frequency_value !== Number(frequency_value))
    ) {
      const baseDate = existing.last_triggered_at || new Date();
      next_due_date = advancePlanDueDate(
        baseDate,
        frequency_type ?? existing.frequency_type,
        frequency_value !== undefined ? Number(frequency_value) : existing.frequency_value
      );
    }
    if (asset_id && asset_id !== existing.asset_id) {
      const asset = await prisma.asset.findUnique({ where: { id: String(asset_id) }, select: { id: true } }).catch(() => null);
      if (!asset) return res.status(400).json({ error: 'El equipo seleccionado no existe.' });
    }
    if (frequency_value !== undefined && (!Number.isInteger(Number(frequency_value)) || Number(frequency_value) < 1)) {
      return res.status(400).json({ error: 'La frecuencia debe ser un número entero mayor a 0.' });
    }
    if (days_in_advance !== undefined && (!Number.isInteger(Number(days_in_advance)) || Number(days_in_advance) < 0)) {
      return res.status(400).json({ error: 'Los días de anticipación deben ser un número entero de 0 o más.' });
    }

    // Usaremos transaction para borrar items viejos y crear los nuevos
    const plan = await prisma.$transaction(async (tx) => {
      if (required_items) {
        await tx.planItem.deleteMany({
          where: { maintenance_plan_id: id }
        });
      }

      return await tx.maintenancePlan.update({
        where: { id },
        // Solo lo que vino en el request (Pausar/Reactivar manda únicamente is_active).
        data: {
          ...(title !== undefined ? { title } : {}),
          ...(asset_id ? { asset_id: String(asset_id) } : {}),
          ...(description !== undefined ? { description } : {}),
          ...(frequency_type !== undefined ? { frequency_type } : {}),
          ...(frequency_value !== undefined ? { frequency_value: Number(frequency_value) } : {}),
          ...(days_in_advance !== undefined ? { days_in_advance: Number(days_in_advance) } : {}),
          ...(is_active !== undefined ? { is_active: Boolean(is_active) } : {}),
          next_due_date,
          ...(req.body.estimated_hours !== undefined ? { estimated_hours: estimate.value } : {}),
          ...(tasks.value !== undefined ? { tasks: tasks.value } : {}),
          ...(assignment.userIds !== undefined ? { assigned_user_ids: assignment.userIds } : {}),
          ...(assignment.crewId !== undefined ? { crew_id: assignment.crewId } : {}),
          ...(scheduleMode !== undefined ? { schedule_mode: scheduleMode } : {}),
          ...(required_items && {
            required_items: {
              create: required_items.map((item: any) => ({
                item_id: item.item_id,
                quantity_required: Number(item.quantity_required)
              }))
            }
          })
        },
        include: planInclude
      });
    });

    emitRefresh('refresh_maintenance');
    res.json(plan);
  } catch (error) {
    console.error('Error updating maintenance plan:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const deleteMaintenancePlan = async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    
    // Check if it has generated orders?
    // Actually we can just delete it, or soft delete.
    // It's better to delete the plan, and WorkOrders will have maintenance_plan_id set to null (if onDelete is SetNull, which is default if optional).
    // Wait, in schema.prisma we didn't specify onDelete for WorkOrder.maintenance_plan. It defaults to SetNull.
    
    await prisma.maintenancePlan.delete({
      where: { id }
    });

    emitRefresh('refresh_maintenance');
    res.status(204).send();
  } catch (error) {
    console.error('Error deleting maintenance plan:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

/**
 * PATCH /api/maintenance/plans/:id/estimate  { estimated_hours, apply_to_open?: boolean }
 * Ajusta solo la estimación del plan (p. ej. al aceptar la sugerencia). Con
 * apply_to_open también corrige las OT abiertas que generó y no se han iniciado.
 */
export const updateMaintenancePlanEstimate = async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const estimate = parseEstimatedHours(req.body?.estimated_hours);
    if (!estimate.ok) {
      res.status(400).json({ error: estimate.error });
      return;
    }
    const existing = await prisma.maintenancePlan.findUnique({ where: { id }, select: { id: true } });
    if (!existing) {
      res.status(404).json({ error: 'Plan no encontrado' });
      return;
    }
    const applyToOpen = req.body?.apply_to_open === true || req.body?.apply_to_open === 'true';
    const result = await prisma.$transaction(async (tx) => {
      const plan = await tx.maintenancePlan.update({
        where: { id },
        data: { estimated_hours: estimate.value },
        select: { id: true, estimated_hours: true },
      });
      const updatedOrders = applyToOpen
        ? (
            await tx.workOrder.updateMany({
              where: { maintenance_plan_id: id, status: 'PENDIENTE' },
              data: { estimated_hours: estimate.value },
            })
          ).count
        : 0;
      return { ...plan, updated_orders: updatedOrders };
    });
    emitRefresh('refresh_maintenance');
    if (result.updated_orders) {
      emitRefresh('refresh_work_orders');
      emitRefresh('refresh_workload');
    }
    res.json(result);
  } catch (error) {
    console.error('Error updating plan estimate:', error);
    res.status(500).json({ error: 'No se pudo guardar la estimación del plan' });
  }
};

/**
 * POST /api/maintenance/plans/:id/generate  { force?: boolean }
 * Crea ya la OT de la fecha actual del plan y avanza la fecha. Si el plan tiene una
 * OT abierta responde 409 con su folio (el usuario confirma y reintenta con force).
 */
export const generatePlanNow = async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id as string;
    const plan = await prisma.maintenancePlan.findUnique({ where: { id }, select: { id: true } });
    if (!plan) {
      res.status(404).json({ error: 'Plan no encontrado' });
      return;
    }
    const force = req.body?.force === true || req.body?.force === 'true';
    if (!force) {
      const open = await findOpenPlanOrder(id);
      if (open) {
        res.status(409).json({ error: 'El plan ya tiene una orden abierta.', open_order: open });
        return;
      }
    }
    const actorId = req.user?.userId ?? null;
    const result = await generatePlanWorkOrder(id, actorId);
    if (!result) {
      res.status(404).json({ error: 'Plan no encontrado' });
      return;
    }
    res.status(201).json(result);
  } catch (error) {
    console.error('Error generating plan order now:', error);
    res.status(500).json({ error: 'No se pudo generar la orden del plan' });
  }
};

/**
 * GET /api/maintenance/plans/:id/history
 * Órdenes que generó el plan (más recientes primero) y su cumplimiento:
 * a tiempo = cerrada a más tardar en su fecha límite.
 */
export const getPlanHistory = async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const plan = await prisma.maintenancePlan.findUnique({ where: { id }, select: { id: true, title: true } });
    if (!plan) {
      res.status(404).json({ error: 'Plan no encontrado' });
      return;
    }
    const orders = await prisma.workOrder.findMany({
      where: { maintenance_plan_id: id },
      orderBy: { created_at: 'desc' },
      take: 100,
      select: {
        id: true, folio: true, status: true, created_at: true, scheduled_date: true, due_date: true, completed_at: true,
        accumulated_time_ms: true,
        assigned_technicians: { select: { id: true, name: true } },
        tasks: { select: { status: true } },
      },
    });
    const now = Date.now();
    let onTime = 0;
    let late = 0;
    const rows = orders.map((wo) => {
      let timing: 'A_TIEMPO' | 'TARDE' | 'VENCIDA' | 'EN_PLAZO' | 'SIN_FECHA' | 'ANULADA' = 'SIN_FECHA';
      if (wo.status === 'ANULADO') timing = 'ANULADA';
      else if (wo.due_date) {
        if (wo.status === 'FINALIZADO' && wo.completed_at) {
          timing = wo.completed_at.getTime() <= wo.due_date.getTime() ? 'A_TIEMPO' : 'TARDE';
          if (timing === 'A_TIEMPO') onTime += 1;
          else late += 1;
        } else timing = wo.due_date.getTime() < now ? 'VENCIDA' : 'EN_PLAZO';
      }
      const doneTasks = wo.tasks.filter((task) => task.status !== 'PENDIENTE').length;
      return {
        id: wo.id,
        folio: wo.folio,
        status: wo.status,
        created_at: wo.created_at,
        scheduled_date: wo.scheduled_date ?? null,
        due_date: wo.due_date ?? null,
        completed_at: wo.completed_at ?? null,
        hours: Number(wo.accumulated_time_ms ?? 0) / HOUR_MS,
        technicians: wo.assigned_technicians,
        tasks_total: wo.tasks.length,
        tasks_done: doneTasks,
        timing,
      };
    });
    const measured = onTime + late;
    res.json({
      plan,
      orders: rows,
      summary: {
        generated: rows.length,
        closed: rows.filter((row) => row.status === 'FINALIZADO').length,
        on_time: onTime,
        late,
        overdue_open: rows.filter((row) => row.timing === 'VENCIDA').length,
        pct: measured ? Math.round((onTime / measured) * 100) : null,
      },
    });
  } catch (error) {
    console.error('Error fetching plan history:', error);
    res.status(500).json({ error: 'No se pudo cargar el historial del plan' });
  }
};
