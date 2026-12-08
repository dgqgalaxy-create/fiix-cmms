import { Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import prisma from '../config/prisma';
import type { AuthRequest } from '../middlewares/authMiddleware';
import { resolveAuthUser } from '../middlewares/authMiddleware';
import { readRequestToken } from '../utils/session';
import { captureError, APP_RELEASE } from '../utils/errorMonitor';

const PAGE_SIZE = 30;

/**
 * POST /api/system/client-errors — el navegador informa un error de la app. No exige sesión
 * (puede fallar antes de iniciarla); si la hay, se anota el usuario. Limitado por IP en la ruta.
 */
export const reportClientError = async (req: Request, res: Response): Promise<void> => {
  const b = (req.body || {}) as Record<string, unknown>;
  const message = typeof b.message === 'string' ? b.message.trim() : '';
  if (!message) {
    res.status(400).json({ error: 'Falta el mensaje del error' });
    return;
  }
  const kinds = ['window_error', 'unhandled_rejection', 'react_render'];
  const kind = typeof b.kind === 'string' && kinds.includes(b.kind) ? b.kind : 'window_error';
  let userId: string | null = null;
  const found = readRequestToken(req);
  if (found) {
    const result = await resolveAuthUser(found.token);
    if (!('error' in result)) userId = result.userId;
  }
  await captureError({
    source: 'client',
    kind,
    message,
    stack: typeof b.stack === 'string' ? b.stack : null,
    path: typeof b.path === 'string' ? b.path : null,
    userId,
    userAgent: req.headers['user-agent'] ? String(req.headers['user-agent']) : null,
    release: typeof b.release === 'string' ? b.release.slice(0, 40) : null,
  });
  res.status(204).end();
};

/** GET /api/system/errors?status=open|resolved|all&source=server|client&q=&page= (Administrador). */
export const listErrorEvents = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const status = String(req.query.status || 'open');
    const page = Math.max(1, Number(req.query.page) || 1);
    const where: Prisma.ErrorEventWhereInput = {};
    if (status === 'open') where.resolved = false;
    if (status === 'resolved') where.resolved = true;
    if (req.query.source === 'server' || req.query.source === 'client') where.source = req.query.source;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q) {
      where.OR = [
        { message: { contains: q, mode: 'insensitive' } },
        { path: { contains: q, mode: 'insensitive' } },
      ];
    }
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [total, rows, open, last24h, newLast24h] = await Promise.all([
      prisma.errorEvent.count({ where }),
      prisma.errorEvent.findMany({
        where,
        orderBy: { last_seen: 'desc' },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
      prisma.errorEvent.count({ where: { resolved: false } }),
      prisma.errorEvent.count({ where: { last_seen: { gte: dayAgo } } }),
      prisma.errorEvent.count({ where: { first_seen: { gte: dayAgo } } }),
    ]);
    const userIds = Array.from(new Set(rows.map((r) => r.last_user_id).filter((id): id is string => Boolean(id))));
    const users = userIds.length
      ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [];
    const nameOf = new Map(users.map((u) => [u.id, u.name]));
    res.json({
      page,
      pageSize: PAGE_SIZE,
      total,
      release: APP_RELEASE,
      summary: { open, last24h, newLast24h },
      errors: rows.map((r) => ({
        ...r,
        users_affected: r.user_ids.length,
        user_ids: undefined,
        last_user_name: r.last_user_id ? nameOf.get(r.last_user_id) ?? null : null,
      })),
    });
  } catch (error) {
    console.error('listErrorEvents', error);
    res.status(500).json({ error: 'No se pudo cargar la lista de errores' });
  }
};

/** POST /api/system/errors/:id/resolve | /reopen */
export const setErrorResolved = (resolved: boolean) => async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const updated = await prisma.errorEvent.update({
      where: { id },
      data: resolved
        ? { resolved: true, resolved_at: new Date(), resolved_by: req.user?.userId ?? null }
        : { resolved: false, resolved_at: null, resolved_by: null },
      select: { id: true, resolved: true },
    });
    res.json(updated);
  } catch (error: unknown) {
    if ((error as { code?: string })?.code === 'P2025') {
      res.status(404).json({ error: 'Error no encontrado' });
      return;
    }
    console.error('setErrorResolved', error);
    res.status(500).json({ error: 'No se pudo actualizar' });
  }
};

/** POST /api/system/errors/resolve-all — marca como resueltos todos los abiertos. */
export const resolveAllErrors = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { count } = await prisma.errorEvent.updateMany({
      where: { resolved: false },
      data: { resolved: true, resolved_at: new Date(), resolved_by: req.user?.userId ?? null },
    });
    res.json({ count });
  } catch (error) {
    console.error('resolveAllErrors', error);
    res.status(500).json({ error: 'No se pudo actualizar' });
  }
};
