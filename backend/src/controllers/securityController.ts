import { Response } from 'express';
import type { Prisma } from '@prisma/client';
import prisma from '../config/prisma';
import type { AuthRequest } from '../middlewares/authMiddleware';
import { describeUserAgent, recordLoginEvent } from '../utils/loginEvents';
import { emitToUser } from '../utils/socket';
import { writeAuditLog } from '../utils/auditLog';

const PAGE_SIZE = 50;

/**
 * GET /api/security/login-events — bitácora de inicios de sesión (solo administradores).
 * Filtros: days (1–180, por defecto 7), userId, onlyFailed=1, q (correo escrito o IP), page.
 */
export const listLoginEvents = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const days = Math.min(180, Math.max(1, Number(req.query.days) || 7));
    const page = Math.max(1, Number(req.query.page) || 1);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const where: Prisma.LoginEventWhereInput = { created_at: { gte: since } };
    if (typeof req.query.userId === 'string' && req.query.userId) where.user_id = req.query.userId;
    if (req.query.onlyFailed === '1' || req.query.onlyFailed === 'true') where.success = false;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q) {
      where.OR = [
        { identifier: { contains: q.toLowerCase() } },
        { ip: { contains: q } },
        { user: { name: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const baseWhere: Prisma.LoginEventWhereInput = { created_at: { gte: since } };
    const [total, rows, okCount, failCount, failedByUser, distinctUsers] = await Promise.all([
      prisma.loginEvent.count({ where }),
      prisma.loginEvent.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        include: { user: { select: { id: true, name: true, email: true, is_active: true } } },
      }),
      prisma.loginEvent.count({ where: { ...baseWhere, event: 'LOGIN_OK' } }),
      prisma.loginEvent.count({ where: { ...baseWhere, success: false } }),
      prisma.loginEvent.groupBy({
        by: ['user_id'],
        where: { ...baseWhere, success: false, user_id: { not: null } },
        _count: { _all: true },
        orderBy: { _count: { user_id: 'desc' } },
        take: 5,
      }),
      prisma.loginEvent.findMany({
        where: { ...baseWhere, event: 'LOGIN_OK', user_id: { not: null } },
        distinct: ['user_id'],
        select: { user_id: true },
      }),
    ]);

    const topIds = failedByUser.map((r) => r.user_id).filter((id): id is string => Boolean(id));
    const topUsers = topIds.length
      ? await prisma.user.findMany({ where: { id: { in: topIds } }, select: { id: true, name: true } })
      : [];
    const nameOf = new Map(topUsers.map((u) => [u.id, u.name]));

    res.json({
      days,
      page,
      pageSize: PAGE_SIZE,
      total,
      summary: {
        logins: okCount,
        failed: failCount,
        activeUsers: distinctUsers.length,
        topFailed: failedByUser.map((r) => ({
          userId: r.user_id,
          name: (r.user_id && nameOf.get(r.user_id)) || '—',
          count: r._count._all,
        })),
      },
      events: rows.map((r) => ({
        id: r.id,
        event: r.event,
        success: r.success,
        identifier: r.identifier,
        ip: r.ip,
        device: describeUserAgent(r.user_agent),
        user_agent: r.user_agent,
        created_at: r.created_at,
        user: r.user,
      })),
    });
  } catch (error) {
    console.error('listLoginEvents', error);
    res.status(500).json({ error: 'No se pudo cargar la bitácora de inicios de sesión' });
  }
};

/**
 * POST /api/security/users/:id/revoke-sessions — cierra todas las sesiones de una persona
 * (p. ej. perdió el teléfono). Tendrá que volver a escribir su contraseña.
 */
export const revokeUserSessions = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const target = await prisma.user.findUnique({ where: { id }, select: { id: true, name: true } });
    if (!target) {
      res.status(404).json({ error: 'Usuario no encontrado' });
      return;
    }
    await prisma.user.update({ where: { id }, data: { token_version: { increment: 1 } } });
    await recordLoginEvent(req, 'SESSIONS_REVOKED', { userId: id, actorId: req.user?.userId ?? null });
    const actor = req.user?.userId
      ? await prisma.user.findUnique({ where: { id: req.user.userId }, select: { name: true } })
      : null;
    await writeAuditLog({
      userId: req.user?.userId ?? null,
      userName: actor?.name ?? null,
      action: 'USER_SESSIONS_REVOKED',
      entity: 'user',
      entityId: id,
      summary: `Se cerraron todas las sesiones de ${target.name}`,
      meta: { user_id: id },
    });
    emitToUser(id, 'force_logout', { reason: 'revoked' });
    res.json({ message: `Se cerraron todas las sesiones de ${target.name}.` });
  } catch (error) {
    console.error('revokeUserSessions', error);
    res.status(500).json({ error: 'No se pudieron cerrar las sesiones' });
  }
};
