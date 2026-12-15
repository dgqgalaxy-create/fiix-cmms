import type { Request } from 'express';
import prisma from '../config/prisma';
import { clientIp } from './session';
import { notifyAdmins } from './backupMonitor';

/**
 * Bitácora de inicios de sesión: quién entró, desde dónde y los intentos fallidos.
 * Nunca debe romper el flujo de login: los errores se registran en consola y se ignoran.
 */
export type LoginEventType =
  | 'LOGIN_OK'
  | 'BAD_PASSWORD'
  | 'UNKNOWN_USER'
  | 'INACTIVE'
  | 'RATE_LIMITED'
  | 'LOGOUT'
  | 'LOGOUT_OTHERS'
  | 'PASSWORD_CHANGED'
  | 'SESSIONS_REVOKED'
  | 'BAD_2FA_CODE'
  | 'RECOVERY_CODE_USED'
  | 'TWO_FACTOR_ENABLED'
  | 'TWO_FACTOR_DISABLED'
  | 'TWO_FACTOR_RESET';

export const FAILED_EVENTS: LoginEventType[] = ['BAD_PASSWORD', 'UNKNOWN_USER', 'INACTIVE', 'RATE_LIMITED', 'BAD_2FA_CODE'];

/** Intentos fallidos sobre una cuenta existente que disparan el aviso a administradores. */
export const FAILED_ALERT_THRESHOLD = 5;
export const FAILED_ALERT_WINDOW_MS = 15 * 60 * 1000;
/** Antigüedad máxima de la bitácora. */
export const LOGIN_EVENT_RETENTION_DAYS = 180;

const SECURITY_LINK = '/settings?tab=sessions';

export function userAgentOf(req: Request): string | null {
  const ua = req.headers['user-agent'];
  return ua ? String(ua).slice(0, 300) : null;
}

export async function recordLoginEvent(
  req: Request,
  event: LoginEventType,
  opts: { userId?: string | null; identifier?: string | null; actorId?: string | null } = {}
): Promise<void> {
  try {
    await prisma.loginEvent.create({
      data: {
        user_id: opts.userId ?? null,
        identifier: opts.identifier ? String(opts.identifier).toLowerCase().trim().slice(0, 200) : null,
        event,
        success: !FAILED_EVENTS.includes(event),
        ip: clientIp(req),
        user_agent: userAgentOf(req),
        actor_id: opts.actorId ?? null,
      },
    });
  } catch (error) {
    console.error('[LoginEvent] No se pudo registrar el evento', event, error);
  }
}

/** Último aviso por cuenta (en memoria): uno cada ventana como máximo. */
const lastAlertAt = new Map<string, number>();

/**
 * Tras un fallo en una cuenta existente: si acumula ≥5 en 15 min, avisa a los administradores
 * (posible intento de adivinar la contraseña).
 */
export async function checkFailedBurst(userId: string, userName: string, now = Date.now()): Promise<boolean> {
  try {
    const last = lastAlertAt.get(userId) ?? 0;
    if (now - last < FAILED_ALERT_WINDOW_MS) return false;
    const since = new Date(now - FAILED_ALERT_WINDOW_MS);
    const failures = await prisma.loginEvent.findMany({
      where: { user_id: userId, success: false, created_at: { gte: since } },
      select: { ip: true },
    });
    if (failures.length < FAILED_ALERT_THRESHOLD) return false;
    lastAlertAt.set(userId, now);
    const ips = Array.from(new Set(failures.map((f) => f.ip).filter(Boolean)));
    await notifyAdmins(
      '🔐 Intentos fallidos de inicio de sesión',
      `La cuenta de ${userName} tuvo ${failures.length} intentos fallidos en los últimos 15 minutos` +
        (ips.length ? ` (desde ${ips.slice(0, 3).join(', ')}${ips.length > 3 ? '…' : ''}).` : '.') +
        ' Si no fue esa persona, revisa «Inicios de sesión».',
      SECURITY_LINK
    );
    return true;
  } catch (error) {
    console.error('[LoginEvent] Error al revisar intentos fallidos', error);
    return false;
  }
}

/** Borra eventos más viejos que la retención (cron diario). */
export async function pruneLoginEvents(now = Date.now()): Promise<number> {
  const cutoff = new Date(now - LOGIN_EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const { count } = await prisma.loginEvent.deleteMany({ where: { created_at: { lt: cutoff } } });
  return count;
}

/** Resume el navegador/dispositivo a partir del user-agent, para mostrarlo legible. */
export function describeUserAgent(ua: string | null | undefined): string {
  if (!ua) return 'Desconocido';
  const s = ua;
  let device = 'Computadora';
  if (/iPhone/i.test(s)) device = 'iPhone';
  else if (/iPad/i.test(s)) device = 'iPad';
  else if (/Android/i.test(s)) device = /Mobile/i.test(s) ? 'Android' : 'Tableta Android';
  else if (/Windows/i.test(s)) device = 'Windows';
  else if (/Macintosh|Mac OS X/i.test(s)) device = 'Mac';
  else if (/Linux/i.test(s)) device = 'Linux';
  let browser = '';
  if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/OPR\//i.test(s)) browser = 'Opera';
  else if (/Chrome\//i.test(s)) browser = 'Chrome';
  else if (/Firefox\//i.test(s)) browser = 'Firefox';
  else if (/Safari\//i.test(s)) browser = 'Safari';
  else if (/curl|axios|node|python|postman/i.test(s)) browser = 'Cliente de API';
  return browser ? `${browser} · ${device}` : device;
}
