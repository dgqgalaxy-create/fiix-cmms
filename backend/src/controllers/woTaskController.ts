import { Response } from 'express';
import prisma from '../config/prisma';
import { AuthRequest } from '../middlewares/authMiddleware';

const TASK_STATUSES = new Set(['PENDIENTE', 'HECHO', 'NO_APLICA']);
const taskSelect = {
  id: true,
  order: true,
  text: true,
  status: true,
  done_at: true,
  done_by: { select: { id: true, name: true } },
} as const;

/** GET /api/work-orders/:id/tasks — pasos de la orden en su orden. */
export const listWorkOrderTasks = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const tasks = await prisma.workOrderTask.findMany({
      where: { work_order_id: req.params.id as string },
      orderBy: { order: 'asc' },
      select: taskSelect,
    });
    res.json(tasks);
  } catch (error) {
    console.error('Error listing work order tasks:', error);
    res.status(500).json({ error: 'No se pudieron cargar los pasos de la orden' });
  }
};

/**
 * PATCH /api/work-orders/:id/tasks/:taskId  { status: PENDIENTE | HECHO | NO_APLICA }
 * Solo con la orden abierta. Un técnico solo marca pasos de órdenes donde está asignado.
 */
export const updateWorkOrderTask = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const taskId = req.params.taskId as string;
    const status = String(req.body?.status ?? '');
    if (!TASK_STATUSES.has(status)) {
      res.status(400).json({ error: 'Estado de paso inválido' });
      return;
    }
    const workOrder = await prisma.workOrder.findUnique({
      where: { id },
      select: { id: true, status: true, assigned_technicians: { select: { id: true } } },
    });
    if (!workOrder) {
      res.status(404).json({ error: 'Orden no encontrada' });
      return;
    }
    if (workOrder.status === 'FINALIZADO' || workOrder.status === 'ANULADO') {
      res.status(409).json({ error: 'La orden ya está cerrada; sus pasos no se pueden cambiar.' });
      return;
    }
    const userId = req.user?.userId;
    if (req.user?.role === 'TECNICO' && !workOrder.assigned_technicians.some((tech) => tech.id === userId)) {
      res.status(403).json({ error: 'Solo los técnicos asignados a la orden marcan sus pasos. Usa «Unirme» para sumarte.' });
      return;
    }
    const task = await prisma.workOrderTask.findFirst({ where: { id: taskId, work_order_id: id }, select: { id: true } });
    if (!task) {
      res.status(404).json({ error: 'Paso no encontrado' });
      return;
    }
    const updated = await prisma.workOrderTask.update({
      where: { id: taskId },
      data:
        status === 'PENDIENTE'
          ? { status, done_at: null, done_by_id: null }
          : { status, done_at: new Date(), done_by_id: userId ?? null },
      select: taskSelect,
    });
    await prisma.workOrder.update({ where: { id }, data: { last_activity_at: new Date() } }).catch(() => undefined);
    res.json(updated);
  } catch (error) {
    console.error('Error updating work order task:', error);
    res.status(500).json({ error: 'No se pudo guardar el paso' });
  }
};
