import prisma from '../config/prisma';
import { getIO } from '../utils/socket';
import { formatWorkOrderFolio } from '../utils/folio';
import { sendWebPushToUsers } from '../utils/webPush';

/**
 * Aviso de orden nueva a Administradores, Gestionadores y Técnicos.
 * `excludeUserIds`: quienes ya reciben el aviso específico «Te asignaron…» (no se les duplica).
 */
export const triggerNewWorkOrderNotification = async (workOrder: any, excludeUserIds: string[] = []) => {
  const title = `Nueva Solicitud: ${formatWorkOrderFolio(workOrder.folio)}`;
  const message = `${workOrder.title} (Prioridad: ${workOrder.priority})`;
  const link = `/dashboard?wo=${workOrder.id}`;

  // 1. Notificaciones dentro de la app para administradores y técnicos
  const usersToNotify = await prisma.user.findMany({
    where: {
      is_active: true,
      role: { in: ['ADMINISTRADOR', 'GESTIONADOR', 'TECNICO'] },
      ...(excludeUserIds.length > 0 ? { id: { notIn: excludeUserIds } } : {}),
    }
  });

  const notifications = usersToNotify.map(user => ({
    user_id: user.id,
    title,
    message,
    link
  }));

  if (notifications.length > 0) {
    await prisma.appNotification.createMany({ data: notifications });
  }

  // 2. Web Push (opt-in por dispositivo/suscripción)
  await sendWebPushToUsers(
    usersToNotify.map((u) => u.id),
    { title, body: message, url: link }
  );

  // Emit event via socket for live update
  getIO().emit('new_notification');
};

/** Prioridad en palabras para el aviso (el valor guardado es el código: ALTA, MEDIA…). */
const PRIORITY_LABEL: Record<string, string> = {
  URGENTE: 'Urgente',
  NORMAL: 'Normal',
  BAJO: 'Bajo',
};

/**
 * Aviso «Te asignaron la orden …» solo a las personas recién asignadas (campana + push).
 * No avisa a quien se asigna a sí mismo (aceptar, unirse) ni a usuarios inactivos.
 */
export const triggerWorkOrderAssignedNotification = async (
  workOrder: { id: string; folio: number | null; title: string; priority?: string | null },
  assignedUserIds: string[],
  actorId?: string | null
): Promise<number> => {
  const targetIds = [...new Set(assignedUserIds.filter((uid) => uid && uid !== actorId))];
  if (targetIds.length === 0) return 0;
  const users = await prisma.user.findMany({
    where: { id: { in: targetIds }, is_active: true },
    select: { id: true },
  });
  if (users.length === 0) return 0;

  const actor = actorId
    ? await prisma.user.findUnique({ where: { id: actorId }, select: { name: true } })
    : null;
  const folio = formatWorkOrderFolio(workOrder.folio);
  const priority = workOrder.priority ? PRIORITY_LABEL[workOrder.priority] || workOrder.priority : null;
  const title = `Te asignaron la orden ${folio}`;
  const message = [
    workOrder.title,
    priority ? `Prioridad: ${priority}` : null,
    actor?.name ? `Asignada por ${actor.name}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const link = `/dashboard?wo=${workOrder.id}`;
  const ids = users.map((u) => u.id);

  await prisma.appNotification.createMany({
    data: ids.map((user_id) => ({ user_id, title, message, link })),
  });
  try {
    getIO().emit('new_notification');
  } catch {
    /* socket aún no listo */
  }
  await sendWebPushToUsers(ids, {
    title,
    body: message,
    url: link,
    tag: `wo-assigned-${workOrder.id}`,
    // Una asignación sigue importando horas después: el teléfono la recibe al reconectarse.
    ttl: 24 * 60 * 60,
  });
  return ids.length;
};
