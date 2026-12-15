import { Response } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../config/prisma';
import type { AuthRequest } from '../middlewares/authMiddleware';

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseOptionalYmd(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s) return null;
  if (!YMD_RE.test(s)) return null;
  return s;
}

/** Límites inclusivos del día civil en America/Mexico_City → UTC. */
function mexicoCityDayBounds(ymd: string, endOfDay: boolean): Date {
  // Mediodía UTC como ancla; luego desplazamos con el offset real de ese día en MX.
  const probe = new Date(`${ymd}T12:00:00.000Z`);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Mexico_City',
    timeZoneName: 'longOffset',
  }).formatToParts(probe);
  const tzName = parts.find((p) => p.type === 'timeZoneName')?.value || 'GMT-06:00';
  const m = tzName.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/i);
  let offsetMinutes = -6 * 60;
  if (m) {
    const sign = m[1] === '-' ? -1 : 1;
    const hh = Number(m[2]);
    const mm = Number(m[3] || '0');
    offsetMinutes = sign * (hh * 60 + mm);
  }
  // Queremos ymd 00:00:00.000 (o 23:59:59.999) en México → UTC = local - offset
  // Si offset es GMT-06, Mexico = UTC-6, so UTC = local + 6h = local - offsetMinutes when offsetMinutes=-360
  // UTC = localWall - offsetMinutes*60000 where offsetMinutes is the signed offset from UTC
  // local 00:00 with offset -360 → UTC = 00:00 - (-360min) = 06:00 UTC
  const [y, mo, d] = ymd.split('-').map(Number);
  const localAsUtcMs = Date.UTC(y, mo - 1, d, endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, endOfDay ? 999 : 0);
  return new Date(localAsUtcMs - offsetMinutes * 60_000);
}

export const listAuditLogs = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const limitRaw = Number(req.query.limit);
    const limit = Number.isFinite(limitRaw) ? Math.min(200, Math.max(1, limitRaw)) : 50;
    const entity = typeof req.query.entity === 'string' ? req.query.entity.trim() : '';

    const logs = await prisma.auditLog.findMany({
      where: entity ? { entity } : undefined,
      orderBy: { created_at: 'desc' },
      take: limit,
    });

    res.json(logs);
  } catch (error) {
    console.error('listAuditLogs:', error);
    res.status(500).json({ error: 'Error al listar la bitácora' });
  }
};

/**
 * Exporta la bitácora completa (sin tope de filas) o filtrada por periodo (días civiles México).
 * Responde JSON para que el cliente genere Excel (.xlsx).
 * Query: from=YYYY-MM-DD, to=YYYY-MM-DD (ambos opcionales; si faltan → histórico completo).
 */
export const exportAuditLogs = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const from = parseOptionalYmd(req.query.from);
    const to = parseOptionalYmd(req.query.to);

    if (req.query.from != null && String(req.query.from).trim() && !from) {
      res.status(400).json({ error: 'from debe ser YYYY-MM-DD' });
      return;
    }
    if (req.query.to != null && String(req.query.to).trim() && !to) {
      res.status(400).json({ error: 'to debe ser YYYY-MM-DD' });
      return;
    }
    if (from && to && from > to) {
      res.status(400).json({ error: 'La fecha inicial no puede ser posterior a la final' });
      return;
    }

    const created_at: Prisma.DateTimeFilter = {};
    if (from) created_at.gte = mexicoCityDayBounds(from, false);
    if (to) created_at.lte = mexicoCityDayBounds(to, true);

    const where: Prisma.AuditLogWhereInput =
      Object.keys(created_at).length > 0 ? { created_at } : {};

    const logs = await prisma.auditLog.findMany({
      where,
      orderBy: { created_at: 'desc' },
    });

    res.json({
      from: from || null,
      to: to || null,
      count: logs.length,
      rows: logs,
    });
  } catch (error) {
    console.error('exportAuditLogs:', error);
    res.status(500).json({ error: 'Error al exportar la bitácora' });
  }
};

/**
 * M-10: historial de cambios de un repuesto o de un activo (quién cambió qué y cuándo).
 * GET /api/audit/history/item/:id   (permiso MANAGE_INVENTORY)
 * GET /api/audit/history/asset/:id  (permiso MANAGE_ASSETS)
 * Las entradas y salidas de stock no se incluyen: ya están en los movimientos del repuesto.
 */
const HISTORY_ENTITIES: Record<string, string[]> = {
  item: ['inventory', 'Item'],
  asset: ['Asset'],
};
const HISTORY_SKIP_ACTIONS = ['INVENTORY_IN', 'INVENTORY_OUT'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type HistoryChange = { campo: string; antes: unknown; despues: unknown };

/** Nombres legibles para los valores que son IDs (categoría, proveedor, ubicación, zona…). */
async function resolveIdNames(ids: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (ids.length === 0) return names;
  const where = { id: { in: ids } };
  const [cats, assetCats, vendors, locations, zones, sections] = await Promise.all([
    prisma.itemCategory.findMany({ where, select: { id: true, name: true } }).catch(() => []),
    prisma.assetCategory.findMany({ where, select: { id: true, name: true } }).catch(() => []),
    prisma.vendor.findMany({ where, select: { id: true, name: true } }).catch(() => []),
    prisma.itemLocation.findMany({ where, select: { id: true, name: true } }).catch(() => []),
    prisma.zone.findMany({ where, select: { id: true, name: true } }).catch(() => []),
    prisma.zoneSection.findMany({ where, select: { id: true, name: true } }).catch(() => []),
  ]);
  for (const r of [...cats, ...assetCats, ...vendors, ...locations, ...zones, ...sections]) names.set(r.id, r.name);
  return names;
}

export const entityHistoryHandler = (kind: 'item' | 'asset') => async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const entities = HISTORY_ENTITIES[kind];
    if (!entities || !UUID_RE.test(id)) {
      res.status(400).json({ error: 'Historial no disponible' });
      return;
    }
    const logs = await prisma.auditLog.findMany({
      where: { entity: { in: entities }, entity_id: id, action: { notIn: HISTORY_SKIP_ACTIONS } },
      orderBy: { created_at: 'desc' },
      take: 200,
    });

    const userIds = [...new Set(logs.filter((l) => !l.user_name && l.user_id).map((l) => l.user_id as string))];
    const users = userIds.length
      ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [];
    const userName = new Map(users.map((u) => [u.id, u.name]));

    const changesOf = (meta: Prisma.JsonValue | null): HistoryChange[] => {
      const list = meta && typeof meta === 'object' && !Array.isArray(meta) ? (meta as Record<string, unknown>).changes : null;
      return Array.isArray(list) ? (list as HistoryChange[]).filter((c) => c && typeof c.campo === 'string') : [];
    };
    const idValues = new Set<string>();
    for (const l of logs) {
      for (const c of changesOf(l.meta)) {
        for (const v of [c.antes, c.despues]) if (typeof v === 'string' && UUID_RE.test(v)) idValues.add(v);
      }
    }
    const idNames = await resolveIdNames([...idValues]);
    const readable = (v: unknown) => (typeof v === 'string' && idNames.has(v) ? idNames.get(v) : v);

    res.json(
      logs.map((l) => ({
        id: l.id,
        created_at: l.created_at,
        user_name: l.user_name ?? (l.user_id ? userName.get(l.user_id) ?? null : null),
        action: l.action,
        summary: l.summary,
        changes: changesOf(l.meta).map((c) => ({ campo: c.campo, antes: readable(c.antes), despues: readable(c.despues) })),
      }))
    );
  } catch (error) {
    console.error('getEntityHistory:', error);
    res.status(500).json({ error: 'No se pudo leer el historial' });
  }
};
