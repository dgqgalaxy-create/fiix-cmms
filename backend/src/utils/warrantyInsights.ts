import prisma from '../config/prisma';
import { notifyUsers } from './notifyUsers';
import { plantDateParts } from './plantTimezone';

/** Días de anticipación del aviso de garantía por vencer. */
export const WARRANTY_NOTICE_DAYS = 30;

const DAY_MS = 86_400_000;

/** Hoy (día de planta) como medianoche UTC, igual que las columnas DATE. */
function plantTodayUtc(now: Date): Date {
  const p = plantDateParts(now);
  return new Date(Date.UTC(p.year, p.month - 1, p.day));
}

const formatDay = (date: Date) =>
  `${String(date.getUTCDate()).padStart(2, '0')}/${String(date.getUTCMonth() + 1).padStart(2, '0')}/${date.getUTCFullYear()}`;

/**
 * Aviso diario: activos cuya garantía vence en los próximos 30 días (una vez por fecha).
 * Avisa a Administradores y Gestionadores.
 */
export async function runWarrantyCheck(now: Date = new Date()): Promise<number> {
  const today = plantTodayUtc(now);
  const limit = new Date(today.getTime() + WARRANTY_NOTICE_DAYS * DAY_MS);
  const assets = await prisma.asset.findMany({
    where: {
      is_obsolete: false,
      warranty_notified_at: null,
      warranty_until: { gte: today, lte: limit },
    },
    select: { id: true, name: true, internal_code: true, warranty_until: true },
    orderBy: { warranty_until: 'asc' },
  });
  if (assets.length === 0) return 0;

  const managers = await prisma.user.findMany({
    where: { is_active: true, role: { in: ['ADMINISTRADOR', 'GESTIONADOR'] } },
    select: { id: true },
  });
  const managerIds = managers.map((u) => u.id);

  for (const asset of assets) {
    const until = asset.warranty_until!;
    const days = Math.round((until.getTime() - today.getTime()) / DAY_MS);
    const when = days === 0 ? 'vence hoy' : days === 1 ? 'vence mañana' : `vence en ${days} días`;
    await notifyUsers(
      managerIds,
      `Garantía por vencer: ${asset.name}`,
      `${asset.internal_code} · La garantía ${when} (${formatDay(until)})`,
      `/assets?asset=${asset.id}`,
      `warranty-${asset.id}`
    );
    await prisma.asset.update({ where: { id: asset.id }, data: { warranty_notified_at: now } });
  }
  return assets.length;
}
