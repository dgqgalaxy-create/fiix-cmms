import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import type { Prisma } from '@prisma/client';
import prisma from '../config/prisma';
import { Role } from '@prisma/client';
import { emitRefresh, emitToUser, getConnectedUserIds } from '../utils/socket';
import { writeAuditLog } from '../utils/auditLog';
import { diffRequestedChanges } from '../utils/auditChanges';
import { removeTwoFactor } from '../utils/twoFactor';
import { recordLoginEvent } from '../utils/loginEvents';

/** Largo mínimo de contraseña (igual que al cambiarla uno mismo). */
export const MIN_PASSWORD_LENGTH = 6;

export const getUsers = async (req: Request, res: Response): Promise<void> => {
  try {
    const { role } = req.query;
    
    const filter: any = {};
    if (role && Object.values(Role).includes(role as Role)) {
      filter.role = role;
    }

    const users = await prisma.user.findMany({
      where: filter,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        role_id: true,
        role_def: { select: { id: true, name: true, base_role: true } },
        is_active: true,
        created_at: true,
        hourly_rate: true,
        // Última conexión (heartbeat cada 30 s): la muestran las tarjetas de Personal.
        last_active: true,
        // Verificación en dos pasos activa (sin claves): la ve el administrador en Personal.
        totp_enabled: true,
      }
    });

    res.json(users);
  } catch (error) {
    console.error('Error fetching users:', error);
    res.status(500).json({ error: 'Error al obtener usuarios' });
  }
};

export const createUser = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, email, password, role, hourly_rate, role_id } = req.body;
    
    if (!name || !email || !password || !role) {
      res.status(400).json({ error: 'Todos los campos son obligatorios' });
      return;
    }
    if (String(password).trim().length < MIN_PASSWORD_LENGTH) {
      res.status(400).json({ error: `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.` });
      return;
    }

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
       res.status(400).json({ error: 'El correo electrónico ya está registrado' });
       return;
    }
    
    const password_hash = await bcrypt.hash(password, 10);
    const rate = hourly_rate === undefined || hourly_rate === null || hourly_rate === ''
      ? null
      : Number(hourly_rate);
    const definition = role_id
      ? await prisma.roleDefinition.findUnique({ where: { id: String(role_id) } })
      : null;
    const user = await prisma.user.create({
      data: {
        name,
        email,
        password_hash,
        role: definition?.base_role ?? role,
        ...(definition ? { role_id: definition.id } : {}),
        ...(rate !== null && Number.isFinite(rate) ? { hourly_rate: rate } : {}),
      },
    });
    
    emitRefresh('refresh_users');
    res.status(201).json({ id: user.id, name: user.name, email: user.email, role: user.role, role_id: user.role_id });
  } catch(error) {
    console.error('Error creating user:', error);
    res.status(500).json({ error: 'Error al crear usuario' });
  }
};

export const updateUser = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const { name, email, password, role, is_active, hourly_rate, role_id } = req.body;

    const beforeUser = await prisma.user.findUnique({
      where: { id },
      select: { name: true, email: true, role: true, is_active: true, role_id: true },
    });
    if (!beforeUser) {
      res.status(404).json({ error: 'Usuario no encontrado' });
      return;
    }

    const updateData: any = { name, email, role };
    if (is_active !== undefined) {
      updateData.is_active = is_active;
    }
    if (role_id !== undefined) {
      if (role_id === null || role_id === '') {
        updateData.role_id = null;
      } else {
        const definition = await prisma.roleDefinition.findUnique({ where: { id: String(role_id) } });
        if (!definition) {
          res.status(404).json({ error: 'El rol indicado no existe.' });
          return;
        }
        updateData.role_id = definition.id;
        // El enum se mantiene sincronizado con el rol base para los checks heredados.
        updateData.role = definition.base_role;
      }
    }
    if (hourly_rate !== undefined) {
      const rate = hourly_rate === null || hourly_rate === '' ? null : Number(hourly_rate);
      updateData.hourly_rate = rate !== null && Number.isFinite(rate) ? rate : null;
    }
    let passwordChanged = false;
    if (password && password.trim() !== '') {
      if (password.trim().length < MIN_PASSWORD_LENGTH) {
        res.status(400).json({ error: `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.` });
        return;
      }
      updateData.password_hash = await bcrypt.hash(password, 10);
      passwordChanged = true;
    }
    // Contraseña restablecida por el administrador o cuenta dada de baja: las sesiones
    // abiertas de esa persona dejan de valer en todos sus dispositivos.
    const revokeSessions = passwordChanged || (is_active === false && beforeUser.is_active);
    if (revokeSessions) {
      updateData.token_version = { increment: 1 };
    }

    const user = await prisma.user.update({
      where: { id },
      data: updateData
    });

    // Bitácora: valores anteriores → nuevos (solo campos presentes en el request).
    const labels: Record<string, string> = {
      name: 'nombre',
      email: 'correo',
      role: 'rol',
      is_active: 'activo',
    };
    const requestedDiff: Record<string, unknown> = {};
    if (name !== undefined) requestedDiff.name = name;
    if (email !== undefined) requestedDiff.email = email;
    if (role !== undefined) requestedDiff.role = role;
    if (is_active !== undefined) requestedDiff.is_active = is_active;
    const changes = diffRequestedChanges(
      {
        name: beforeUser.name,
        email: beforeUser.email,
        role: beforeUser.role,
        is_active: beforeUser.is_active,
      },
      requestedDiff,
      labels
    );
    if (passwordChanged) {
      changes.push({ campo: 'contraseña', antes: '(oculta)', despues: '(cambiada)' });
    }
    if (changes.length > 0) {
      const actorU = (req as any).user?.userId as string | undefined;
      const actorN = actorU
        ? (await prisma.user.findUnique({ where: { id: actorU }, select: { name: true } }))?.name
        : null;
      await writeAuditLog({
        userId: actorU ?? null,
        userName: actorN,
        action: 'USER_UPDATE',
        entity: 'user',
        entityId: id,
        summary: `Usuario ${user.name} actualizado (${changes.length} campo${changes.length === 1 ? '' : 's'})`,
        meta: { user_id: id, changes: changes as unknown as Prisma.InputJsonValue },
      });
    }

    emitRefresh('refresh_users');

    // Aplicar el cambio de inmediato a la sesión del usuario afectado.
    if (role !== undefined && role !== beforeUser.role) {
      emitToUser(id, 'user_session_refresh', {
        id: user.id, name: user.name, email: user.email, role: user.role,
      });
    }
    if (is_active === false) {
      // Desactivado: forzar cierre de sesión en su navegador.
      emitToUser(id, 'force_logout', { reason: 'deactivated' });
    } else if (passwordChanged) {
      emitToUser(id, 'force_logout', { reason: 'password_reset' });
    }

    res.json({ id: user.id, name: user.name, email: user.email, role: user.role });
  } catch(error: any) {
    console.error('Error updating user:', error);
    if (error.code === 'P2002') {
       res.status(400).json({ error: 'El correo electrónico ya está registrado en otra cuenta' });
       return;
    }
    res.status(500).json({ error: 'Error al actualizar usuario' });
  }
};

export const deleteUser = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    await prisma.user.delete({ where: { id } });
    emitRefresh('refresh_users');
    res.json({ message: 'Usuario eliminado' });
  } catch(error: any) {
    console.error('Error deleting user:', error);
    if (error.code === 'P2003') {
       res.status(400).json({ error: 'No es posible eliminar el usuario debido a que tiene registros ligados (órdenes de trabajo o movimientos de inventario). Por favor, dalo de baja marcándolo como Inactivo.' });
       return;
    }
    res.status(500).json({ error: 'Error al eliminar usuario' });
  }
};

export const heartbeat = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user?.userId;
    if (!userId) {
      res.status(401).json({ error: 'No autenticado' });
      return;
    }

    const rawPath = typeof req.body?.path === 'string'
      ? req.body.path
      : typeof req.body?.module === 'string'
        ? req.body.module
        : undefined;
    const current_path = typeof rawPath === 'string' && rawPath.trim()
      ? rawPath.trim().slice(0, 200)
      : undefined;

    await prisma.user.update({
      where: { id: userId },
      data: {
        last_active: new Date(),
        ...(current_path !== undefined ? { current_path } : {})
      }
    });

    res.json({ message: 'Heartbeat registrado' });
  } catch (error) {
    console.error('Error in heartbeat:', error);
    res.status(500).json({ error: 'Error registrando heartbeat' });
  }
};

export const getOnlineUsers = async (req: Request, res: Response): Promise<void> => {
  try {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    let connectedIds: string[] = [];
    try {
      connectedIds = getConnectedUserIds();
    } catch {
      connectedIds = [];
    }

    const onlineUsers = await prisma.user.findMany({
      where: {
        is_active: true,
        OR: [
          { last_active: { gte: fiveMinutesAgo } },
          ...(connectedIds.length > 0 ? [{ id: { in: connectedIds } }] : []),
        ],
      },
      select: {
        id: true,
        name: true,
        role: true,
        last_active: true,
        current_path: true,
      },
      orderBy: {
        last_active: 'desc',
      },
    });

    res.json(onlineUsers);
  } catch (error) {
    console.error('Error fetching online users:', error);
    res.status(500).json({ error: 'Error al obtener usuarios en línea' });
  }
};

class InvalidPreferenceError extends Error {}

export const updateMyPreferences = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user?.userId;
    if (!userId) {
      res.status(401).json({ error: 'No autenticado' });
      return;
    }

    const incoming = (req.body as { preferences?: unknown })?.preferences;
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
      res.status(400).json({ error: 'Preferencias inválidas' });
      return;
    }
    if (JSON.stringify(incoming).length > 20_000) {
      res.status(400).json({ error: 'Las preferencias son demasiado grandes' });
      return;
    }

    const user = await prisma.$transaction(async (prisma) => {
    await prisma.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
    const current = await prisma.user.findUnique({
      where: { id: userId },
      select: { preferences: true },
    });
    if (!current) {
      throw new Error('Usuario no encontrado');
    }
    const currentPrefs =
      current.preferences && typeof current.preferences === 'object' && !Array.isArray(current.preferences)
        ? { ...(current.preferences as Record<string, unknown>) }
        : {};

    // FUSIÓN en servidor (no reemplazo): una preferencia nueva no borra las demás.
    const merged: Record<string, unknown> = { ...currentPrefs, ...(incoming as Record<string, unknown>) };

    // El candado anti-fuerza-bruta del menú de desarrollador NO es una preferencia
    // editable por el cliente: se conserva siempre el valor que tiene el servidor.
    if (currentPrefs.dev_menu_lock !== undefined) {
      merged.dev_menu_lock = currentPrefs.dev_menu_lock;
    } else {
      delete merged.dev_menu_lock;
    }

    // Idioma propio: 'es' | 'en', o null para volver al idioma del sistema.
    if ('language' in (incoming as Record<string, unknown>)) {
      const language = (incoming as Record<string, unknown>).language;
      if (language === null) delete merged.language;
      else if (language !== 'es' && language !== 'en') throw new InvalidPreferenceError('Idioma inválido');
    }

    return prisma.user.update({
      where: { id: userId },
      data: { preferences: merged as Prisma.InputJsonValue },
    });

    });
    res.json({ id: user.id, preferences: user.preferences });
  } catch (error) {
    if (error instanceof InvalidPreferenceError) {
      res.status(400).json({ error: error.message });
      return;
    }
    console.error('Error updating preferences:', error);
    res.status(500).json({ error: 'Error al actualizar preferencias' });
  }
};

export const getMe = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user?.userId;
    if (!userId) {
      res.status(401).json({ error: 'No autenticado' });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        preferences: true,
        must_change_password: true,
      }
    });

    if (!user) {
      res.status(404).json({ error: 'Usuario no encontrado' });
      return;
    }

    // Flag de UI para todos los roles: con SLA desactivado se ocultan los badges
    // «En riesgo / Vencido» y demás indicativos SLA en el frontend.
    const settings = await prisma.systemSettings.findFirst({
      select: { sla_enabled: true },
    });

    res.json({
      ...user,
      sla_enabled: settings?.sla_enabled !== false,
    });
  } catch (error) {
    console.error('Error fetching me:', error);
    res.status(500).json({ error: 'Error al obtener datos del usuario' });
  }
};

/**
 * POST /users/:id/reset-2fa — el administrador quita la verificación en dos pasos de una cuenta
 * (p. ej. perdió el celular y sus códigos de recuperación). La persona entra solo con su contraseña
 * y puede volver a activarla.
 */
export const resetUserTwoFactor = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const user = await prisma.user.findUnique({ where: { id }, select: { id: true, name: true, totp_enabled: true } });
    if (!user) {
      res.status(404).json({ error: 'Usuario no encontrado' });
      return;
    }
    await removeTwoFactor(id);
    const actorU = (req as any).user?.userId as string | undefined;
    await recordLoginEvent(req, 'TWO_FACTOR_RESET', { userId: id, actorId: actorU ?? null });
    await writeAuditLog({
      userId: actorU ?? null,
      action: 'USER_2FA_RESET',
      entity: 'user',
      entityId: id,
      summary: `Verificación en dos pasos quitada a ${user.name}`,
    });
    emitRefresh('refresh_users');
    res.json({ id, totp_enabled: false });
  } catch (error) {
    console.error('Error resetting 2FA:', error);
    res.status(500).json({ error: 'No se pudo quitar la verificación en dos pasos.' });
  }
};
