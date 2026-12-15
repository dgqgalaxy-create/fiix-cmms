import { Response } from 'express';
import prisma from '../config/prisma';
import { AuthRequest } from '../middlewares/authMiddleware';
import { emitWorkOrderUpdated } from '../utils/socket';
import { writeAuditLog } from '../utils/auditLog';
import { formatWorkOrderFolio } from '../utils/folio';
import { notifyUsers } from '../utils/notifyUsers';

/**
 * POST /api/work-orders/:id/reopen — vuelve a abrir una orden finalizada (con motivo).
 * Queda Pendiente con los mismos técnicos; se piden de nuevo las firmas al cerrar.
 * Lo consumido y el tiempo de labor se conservan; cuenta como retrabajo.
 */
export const reopenWorkOrder = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const reason = String(req.body?.reason ?? '').trim();
    if (reason.length < 5) {
      res.status(400).json({ error: 'Escribe el motivo de la reapertura (mínimo 5 caracteres).' });
      return;
    }
    if (reason.length > 500) {
      res.status(400).json({ error: 'El motivo no puede pasar de 500 caracteres.' });
      return;
    }
    const order = await prisma.workOrder.findUnique({
      where: { id },
      select: { id: true, folio: true, title: true, status: true, created_by_id: true, assigned_technicians: { select: { id: true } } },
    });
    if (!order) {
      res.status(404).json({ error: 'Orden no encontrada' });
      return;
    }
    if (order.status !== 'FINALIZADO') {
      res.status(400).json({ error: 'Solo se puede reabrir una orden finalizada.' });
      return;
    }

    const now = new Date();
    // Comparar-y-actualizar: si otra persona la reabrió al mismo tiempo, solo una gana.
    const result = await prisma.workOrder.updateMany({
      where: { id, status: 'FINALIZADO' },
      data: {
        status: 'PENDIENTE',
        completed_at: null,
        signature_clean_area: null,
        signature_delivery: null,
        paused_at: null,
        last_resumed_at: null,
        hold_reason: null,
        reopen_count: { increment: 1 },
        reopened_at: now,
        reopen_reason: reason,
        last_activity_at: now,
      },
    });
    if (result.count === 0) {
      res.status(409).json({ error: 'La orden cambió mientras tanto. Actualiza la pantalla.' });
      return;
    }

    const actor = req.user?.userId
      ? await prisma.user.findUnique({ where: { id: req.user.userId }, select: { id: true, name: true } })
      : null;
    const folio = formatWorkOrderFolio(order.folio);
    await writeAuditLog({
      userId: actor?.id,
      userName: actor?.name,
      action: 'WO_REOPENED',
      entity: 'work_order',
      entityId: id,
      summary: `Motivo: ${reason}`,
    });
    emitWorkOrderUpdated(id);

    const recipients = [...order.assigned_technicians.map((t) => t.id), order.created_by_id].filter((uid) => uid !== actor?.id);
    try {
      await notifyUsers(recipients, `Reabrieron la orden ${folio}`, `${order.title} · Motivo: ${reason}`, `/dashboard?wo=${id}`, `wo-reopen-${id}`);
    } catch (notifyError) {
      console.error('Error avisando la reapertura', notifyError);
    }
    res.json({ ok: true, status: 'PENDIENTE' });
  } catch (error) {
    console.error('Error reabriendo orden', error);
    res.status(500).json({ error: 'No se pudo reabrir la orden' });
  }
};
