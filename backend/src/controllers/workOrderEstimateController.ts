import type { Response } from 'express';
import prisma from '../config/prisma';
import type { AuthRequest } from '../middlewares/authMiddleware';
import { writeAuditLog } from '../utils/auditLog';
import { parseEstimatedHours } from '../utils/laborEstimate';
import { emitRefresh, emitWorkOrderUpdated } from '../utils/socket';

/**
 * PATCH /api/work-orders/:id/estimate  { estimated_hours: number | null }
 *
 * Planeación: solo Administrador y Gestionador (los técnicos no cambian
 * datos de origen de la OT). Se puede corregir aun con la OT cerrada para
 * que los reportes de eficiencia queden bien.
 */
export const updateWorkOrderEstimate = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    if (!req.user || req.user.role === 'TECNICO' || req.user.role === 'OBSERVADOR') {
      res.status(403).json({ error: 'Solo Administrador o Gestionador pueden estimar horas.' });
      return;
    }
    const parsed = parseEstimatedHours(req.body?.estimated_hours);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const id = String(req.params.id);
    const current = await prisma.workOrder.findUnique({ where: { id }, select: { id: true, folio: true, status: true, estimated_hours: true } });
    if (!current) {
      res.status(404).json({ error: 'Orden no encontrada' });
      return;
    }
    if (current.status === 'ANULADO') {
      res.status(409).json({ error: 'La orden está anulada.' });
      return;
    }
    const updated = await prisma.workOrder.update({
      where: { id },
      data: { estimated_hours: parsed.value },
      select: { id: true, estimated_hours: true },
    });
    if ((current.estimated_hours ?? null) !== parsed.value) {
      await writeAuditLog({
        userId: req.user.userId,
        action: 'WORK_ORDER_ESTIMATE_CHANGED',
        entity: 'WorkOrder',
        entityId: id,
        summary: `OT ${current.folio}: horas estimadas ${current.estimated_hours ?? '—'} → ${parsed.value ?? '—'}`,
      });
    }
    emitWorkOrderUpdated(id);
    emitRefresh('refresh_workload');
    res.json(updated);
  } catch (error) {
    console.error('[work-orders] estimate', error);
    res.status(500).json({ error: 'No se pudo guardar la estimación' });
  }
};
