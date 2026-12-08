import { AsyncLocalStorage } from 'async_hooks';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Request, Response, NextFunction } from 'express';
import prisma from '../config/prisma';
import { notifyAdmins } from './backupMonitor';

/**
 * Monitor de errores propio (sin servicios externos): guarda en la base los errores del
 * servidor y de los navegadores, agrupados por «huella» para que el mismo error repetido mil
 * veces sea una sola fila con su contador. Avisa a los administradores cuando aparece uno nuevo
 * o vuelve uno que se había marcado como resuelto.
 *
 * Regla de oro: el monitor nunca debe romper la petición ni provocar más errores.
 */

export type ErrorSource = 'server' | 'client';

export interface CaptureInput {
  source: ErrorSource;
  kind: string;
  message: string;
  stack?: string | null;
  path?: string | null;
  method?: string | null;
  status?: number | null;
  userId?: string | null;
  userAgent?: string | null;
  release?: string | null;
}

export const ERRORS_LINK = '/settings?tab=errors';
const MAX_MESSAGE = 500;
const MAX_STACK = 4000;
const MAX_USERS = 50;
/** Avisos como máximo por hora (una avalancha no debe inundar la campana). */
export const MAX_ALERTS_PER_HOUR = 5;
/** Tras un fallo de la base, no se intenta guardar errores durante este tiempo. */
const BACKOFF_MS = 60_000;

let release = 'desconocida';
try {
  release = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8')).version;
} catch {
  /* sin package.json */
}
export const APP_RELEASE = release;

const clip = (text: string | null | undefined, max: number) =>
  text ? (text.length > max ? `${text.slice(0, max - 1)}…` : text) : null;

/** Quita lo variable de un mensaje (ids, números, textos entre comillas) para agrupar. */
export function normalizeMessage(message: string): string {
  return message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<hex>')
    .replace(/(["'`]).{0,200}?\1/g, '<txt>')
    .replace(/\d+(\.\d+)?/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

/** Primera línea de la pila que es código propio (no node_modules ni internos de Node). */
export function topFrame(stack: string | null | undefined): string {
  if (!stack) return '';
  for (const raw of stack.split('\n').slice(1)) {
    const line = raw.trim();
    if (!line) continue;
    if (/node_modules|node:internal|internal\/|<anonymous>/.test(line)) continue;
    return line
      .replace(/:\d+:\d+\)?$/, '') // línea:columna cambian con cada versión
      .replace(/\?[^\s)]*$/, '') // ?v=hash de Vite
      .replace(/-[A-Za-z0-9_-]{8}\.js/, '.js') // hash del paquete compilado
      .replace(/https?:\/\/[^/\s]+/, ''); // host
  }
  return '';
}

/** Ruta sin ids ni números: /api/work-orders/<id>/close. */
export function normalizePath(p: string | null | undefined): string {
  if (!p) return '';
  return p
    .split('?')[0]
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/\/\d+(?=\/|$)/g, '/:n');
}

export function fingerprintOf(input: Pick<CaptureInput, 'source' | 'kind' | 'message' | 'stack' | 'path' | 'method'>): string {
  const frame = topFrame(input.stack);
  // Sin pila útil (p. ej. un 500 sin excepción) la ruta distingue un error de otro.
  const where = frame || `${input.method || ''} ${normalizePath(input.path)}`;
  const basis = [input.source, input.kind, normalizeMessage(input.message), where].join('|');
  return crypto.createHash('sha1').update(basis).digest('hex');
}

/** Errores del navegador que no indican un fallo de la app (extensiones, red, recargas). */
export function isClientNoise(message: string): boolean {
  return /ResizeObserver loop|^Script error\.?$|Load failed|NetworkError when attempting|Failed to fetch$|AbortError|The user aborted|cancelled|Non-Error promise rejection captured|chrome-extension:|moz-extension:/i.test(
    message
  );
}

/** Tras actualizar la app, un navegador con la versión vieja puede no encontrar un archivo: se registra, sin aviso. */
export function isStaleBundle(message: string): boolean {
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError/i.test(
    message
  );
}

let pausedUntil = 0;
const alertTimes: number[] = [];

function canAlert(now: number): boolean {
  while (alertTimes.length && now - alertTimes[0] > 3_600_000) alertTimes.shift();
  if (alertTimes.length >= MAX_ALERTS_PER_HOUR) return false;
  alertTimes.push(now);
  return true;
}

/** Solo para pruebas. */
export function resetErrorMonitorState(): void {
  pausedUntil = 0;
  alertTimes.length = 0;
}

/**
 * Registra un error. Devuelve 'new' (primera vez), 'reopened' (volvió tras resolverse),
 * 'repeat' o 'skipped'. Nunca lanza.
 */
export async function captureError(input: CaptureInput): Promise<'new' | 'reopened' | 'repeat' | 'skipped'> {
  const now = Date.now();
  if (now < pausedUntil) return 'skipped';
  const message = clip(String(input.message || 'Error sin mensaje'), MAX_MESSAGE)!;
  if (input.source === 'client' && isClientNoise(message)) return 'skipped';
  try {
    const fingerprint = fingerprintOf({ ...input, message });
    const data = {
      message,
      stack: clip(input.stack, MAX_STACK),
      path: clip(input.path, 300),
      method: input.method ?? null,
      status: input.status ?? null,
      last_user_id: input.userId ?? null,
      user_agent: clip(input.userAgent, 300),
      release: input.release ?? APP_RELEASE,
      last_seen: new Date(now),
    };
    const existing = await prisma.errorEvent.findUnique({
      where: { fingerprint },
      select: { id: true, resolved: true, user_ids: true },
    });

    let outcome: 'new' | 'reopened' | 'repeat';
    let id: string;
    if (!existing) {
      try {
        const created = await prisma.errorEvent.create({
          data: {
            ...data,
            fingerprint,
            source: input.source,
            kind: input.kind,
            user_ids: input.userId ? [input.userId] : [],
          },
          select: { id: true },
        });
        id = created.id;
        outcome = 'new';
      } catch {
        // Otra petición lo creó al mismo tiempo: contar como repetición.
        await prisma.errorEvent.update({ where: { fingerprint }, data: { ...data, count: { increment: 1 } } });
        return 'repeat';
      }
    } else {
      const users =
        input.userId && !existing.user_ids.includes(input.userId) && existing.user_ids.length < MAX_USERS
          ? { user_ids: { push: input.userId } }
          : {};
      await prisma.errorEvent.update({
        where: { id: existing.id },
        data: {
          ...data,
          ...users,
          count: { increment: 1 },
          ...(existing.resolved ? { resolved: false, resolved_at: null, resolved_by: null } : {}),
        },
      });
      id = existing.id;
      outcome = existing.resolved ? 'reopened' : 'repeat';
    }

    if (outcome !== 'repeat' && !(input.source === 'client' && isStaleBundle(message)) && canAlert(now)) {
      await prisma.errorEvent.update({ where: { id }, data: { alerted_at: new Date(now) } });
      const where = input.source === 'server' ? 'el servidor' : 'la app (navegador)';
      await notifyAdmins(
        outcome === 'new' ? '🐞 Error nuevo en el sistema' : '🐞 Volvió a aparecer un error',
        `${outcome === 'new' ? 'Apareció' : 'Reapareció'} un error en ${where}: ${clip(message, 160)}` +
          (input.path ? ` (${clip(input.path, 80)})` : '') +
          '. Detalle en «Errores del sistema».',
        ERRORS_LINK
      );
    }
    return outcome;
  } catch (dbError) {
    pausedUntil = now + BACKOFF_MS;
    originalConsoleError('[ErrorMonitor] No se pudo registrar el error (pausa 60 s):', dbError);
    return 'skipped';
  }
}

/* ------------------------------------------------------------------------------------------
 * Captura en el servidor
 * ---------------------------------------------------------------------------------------- */

interface RequestScope {
  lastError?: Error;
  captured?: boolean;
}
const requestScope = new AsyncLocalStorage<RequestScope>();
const originalConsoleError = console.error.bind(console);
let consolePatched = false;

/**
 * Muchos controladores hacen `console.error('...', error)` y responden 500. Se recuerda el último
 * Error que pasó por console.error durante la petición, para guardar su pila real con el 500.
 */
export function patchConsoleError(): void {
  if (consolePatched) return;
  consolePatched = true;
  console.error = (...args: unknown[]) => {
    const scope = requestScope.getStore();
    if (scope) {
      const err = args.find((a): a is Error => a instanceof Error);
      if (err) scope.lastError = err;
    }
    originalConsoleError(...args);
  };
}

const userIdOf = (req: Request) => (req as Request & { user?: { userId?: string } }).user?.userId ?? null;

/**
 * Middleware (al inicio): abre el contexto de la petición y, al terminar, registra cualquier
 * respuesta 5xx que no haya registrado ya el manejador de errores.
 */
export function errorCaptureMiddleware(req: Request, res: Response, next: NextFunction): void {
  const scope: RequestScope = {};
  let bodyError: string | null = null;
  const originalJson = res.json.bind(res);
  res.json = (body: unknown) => {
    if (res.statusCode >= 500 && body && typeof body === 'object') {
      const b = body as { error?: unknown; message?: unknown };
      bodyError = String(b.error ?? b.message ?? '') || null;
    }
    return originalJson(body);
  };
  res.on('finish', () => {
    if (res.statusCode < 500 || scope.captured) return;
    // 503 de mantenimiento: es intencional, no un fallo.
    if (res.statusCode === 503) return;
    const err = scope.lastError;
    const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : req.originalUrl;
    void captureError({
      source: 'server',
      kind: err ? 'exception' : 'http_500',
      message: err ? `${err.name}: ${err.message}` : bodyError || `Respuesta ${res.statusCode} sin detalle`,
      stack: err?.stack ?? null,
      path: route,
      method: req.method,
      status: res.statusCode,
      userId: userIdOf(req),
      userAgent: req.headers['user-agent'] ? String(req.headers['user-agent']) : null,
    });
  });
  requestScope.run(scope, () => next());
}

/** Para el manejador de errores de Express: registra la excepción con su pila. */
export function captureRequestException(err: unknown, req: Request, status = 500): void {
  const scope = requestScope.getStore();
  if (scope) scope.captured = true;
  const e = err instanceof Error ? err : new Error(String(err));
  void captureError({
    source: 'server',
    kind: 'exception',
    message: `${e.name}: ${e.message}`,
    stack: e.stack ?? null,
    path: req.route?.path ? `${req.baseUrl}${req.route.path}` : req.originalUrl,
    method: req.method,
    status,
    userId: userIdOf(req),
    userAgent: req.headers['user-agent'] ? String(req.headers['user-agent']) : null,
  });
}

/** Errores fuera de una petición (promesas sin catch, excepciones no capturadas). */
export function captureProcessError(kind: 'unhandled_rejection' | 'uncaught_exception', reason: unknown): void {
  const e = reason instanceof Error ? reason : new Error(typeof reason === 'string' ? reason : JSON.stringify(reason));
  void captureError({ source: 'server', kind, message: `${e.name}: ${e.message}`, stack: e.stack ?? null });
}

/** Limpieza diaria: resueltos de más de 90 días y cualquiera sin repetirse en 180 días. */
export async function pruneErrorEvents(now = Date.now()): Promise<number> {
  const day = 24 * 60 * 60 * 1000;
  const { count } = await prisma.errorEvent.deleteMany({
    where: {
      OR: [
        { resolved: true, last_seen: { lt: new Date(now - 90 * day) } },
        { last_seen: { lt: new Date(now - 180 * day) } },
      ],
    },
  });
  return count;
}
