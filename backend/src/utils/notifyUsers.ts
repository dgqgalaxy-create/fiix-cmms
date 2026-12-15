import prisma from '../config/prisma';
import { getIO } from './socket';
import { sendWebPushToUsers } from './webPush';

/**
 * Aviso en la campana + web push a usuarios activos (sin repetir).
 * Devuelve a cuántos se avisó.
 */
export async function notifyUsers(userIds: string[], title: string, message: string, link: string, tag: string): Promise<number> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return 0;
  const active = await prisma.user.findMany({ where: { id: { in: ids }, is_active: true }, select: { id: true } });
  const targets = active.map((u) => u.id);
  if (targets.length === 0) return 0;
  await prisma.appNotification.createMany({ data: targets.map((user_id) => ({ user_id, title, message, link })) });
  try {
    getIO().emit('new_notification');
  } catch {
    /* socket aún no listo */
  }
  await sendWebPushToUsers(targets, { title, body: message, url: link, tag, ttl: 24 * 60 * 60 });
  return targets.length;
}
