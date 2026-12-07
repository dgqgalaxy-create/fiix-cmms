import { Request, Response } from 'express';
import prisma from '../config/prisma';
import { emitRefresh } from '../utils/socket';
import { parseDateInput } from '../utils/parseDateInput';
import { classifyPlanSizing, parseEstimatedHours } from '../utils/laborEstimate';

const HOUR_MS = 3_600_000;
/** OT cerradas más recientes de cada plan que se usan para comparar estimado contra real. */
const SIZING_SAMPLE = 10;

export const getMaintenancePlans = async (req: Request, res: Response) => {
  try {
    const plans = await prisma.maintenancePlan.findMany({
      include: {
        asset: true,
        required_items: {
          include: {
            item: true
          }
        }
      },
      orderBy: { created_at: 'desc' }
    });

    // Tamaño del preventivo: horas reales de sus últimas OT cerradas vs la estimación.
    const closed = plans.length
      ? await prisma.workOrder.findMany({
          where: { maintenance_plan_id: { in: plans.map((plan) => plan.id) }, status: 'FINALIZADO' },
          select: { maintenance_plan_id: true, accumulated_time_ms: true, completed_at: true },
          orderBy: { completed_at: 'desc' },
        })
      : [];
    const samplesByPlan = new Map<string, number[]>();
    for (const wo of closed) {
      if (!wo.maintenance_plan_id) continue;
      const list = samplesByPlan.get(wo.maintenance_plan_id) ?? [];
      if (list.length < SIZING_SAMPLE) list.push(Number(wo.accumulated_time_ms ?? 0) / HOUR_MS);
      samplesByPlan.set(wo.maintenance_plan_id, list);
    }
    res.json(
      plans.map((plan) => ({
        ...plan,
        labor: classifyPlanSizing(plan.estimated_hours, samplesByPlan.get(plan.id) ?? []),
      }))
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
      next_due_date = new Date(now);
      if (frequency_type === 'DIAS') next_due_date.setDate(now.getDate() + Number(frequency_value));
      else if (frequency_type === 'SEMANAS') next_due_date.setDate(now.getDate() + (Number(frequency_value) * 7));
      else if (frequency_type === 'MESES') next_due_date.setMonth(now.getMonth() + Number(frequency_value));
      else if (frequency_type === 'ANUAL') next_due_date.setFullYear(now.getFullYear() + Number(frequency_value));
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
        required_items: {
          create: required_items?.map((item: any) => ({
            item_id: item.item_id,
            quantity_required: Number(item.quantity_required)
          })) || []
        }
      },
      include: {
        asset: true,
        required_items: {
          include: { item: true }
        }
      }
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
      title, description, frequency_type, frequency_value, 
      days_in_advance, is_active, required_items, next_due_date: nextDueRaw
    } = req.body;

    const estimate = parseEstimatedHours(req.body.estimated_hours);
    if (!estimate.ok) {
      res.status(400).json({ error: estimate.error });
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
    } else if (existing.frequency_type !== frequency_type || existing.frequency_value !== Number(frequency_value)) {
      const baseDate = existing.last_triggered_at || new Date();
      next_due_date = new Date(baseDate);
      if (frequency_type === 'DIAS') next_due_date.setDate(next_due_date.getDate() + Number(frequency_value));
      else if (frequency_type === 'SEMANAS') next_due_date.setDate(next_due_date.getDate() + (Number(frequency_value) * 7));
      else if (frequency_type === 'MESES') next_due_date.setMonth(next_due_date.getMonth() + Number(frequency_value));
      else if (frequency_type === 'ANUAL') next_due_date.setFullYear(next_due_date.getFullYear() + Number(frequency_value));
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
        data: {
          title,
          description,
          frequency_type,
          frequency_value: Number(frequency_value),
          days_in_advance: Number(days_in_advance),
          is_active,
          next_due_date,
          ...(req.body.estimated_hours !== undefined ? { estimated_hours: estimate.value } : {}),
          ...(required_items && {
            required_items: {
              create: required_items.map((item: any) => ({
                item_id: item.item_id,
                quantity_required: Number(item.quantity_required)
              }))
            }
          })
        },
        include: {
          asset: true,
          required_items: {
            include: { item: true }
          }
        }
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
