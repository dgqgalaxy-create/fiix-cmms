import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { generateToken } from './auth';

/**
 * Sesión del navegador en una cookie httpOnly (JavaScript no la puede leer, así un script
 * malicioso no puede robar la sesión). Los clientes de API siguen pudiendo usar
 * `Authorization: Bearer`.
 */
export const SESSION_COOKIE = 'gtz_session';

/** Duración de la cookie/JWT; se renueva sola mientras el usuario esté activo. */
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
/** Se renueva cuando le quedan menos de 12 h. */
export const SESSION_RENEW_BELOW_MS = 12 * 60 * 60 * 1000;
/** Tope absoluto desde el inicio de sesión: después hay que volver a escribir la contraseña. */
export const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface SessionClaims {
  userId: string;
  role: string;
  /** token_version del usuario al emitirse; si cambia, la sesión deja de valer. */
  tv?: number;
  /** Momento del inicio de sesión (ms). Las renovaciones lo conservan. */
  at?: number;
  exp?: number;
  iat?: number;
}

/** Lee una cookie del encabezado sin dependencias externas. */
export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      const value = part.slice(eq + 1).trim();
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return null;
}

export type TokenSource = 'bearer' | 'cookie';

/** Token de la petición: primero `Authorization: Bearer`, luego la cookie de sesión. */
export function readRequestToken(req: Request): { token: string; source: TokenSource } | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return { token, source: 'bearer' };
  }
  const cookie = readCookie(req.headers.cookie, SESSION_COOKIE);
  if (cookie) return { token: cookie, source: 'cookie' };
  return null;
}

/** ¿La conexión llegó por HTTPS? (directo o detrás de Cloudflare/nginx/Tailscale). */
export function isSecureRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  const first = (Array.isArray(proto) ? proto[0] : proto || '').split(',')[0].trim().toLowerCase();
  return first === 'https';
}

function cookieOptions(req: Request) {
  return {
    httpOnly: true,
    // Lax: el navegador no la manda en peticiones POST desde otros sitios.
    sameSite: 'lax' as const,
    // Por HTTP plano (LAN :3000) el navegador rechaza cookies Secure: se marca solo con HTTPS.
    secure: isSecureRequest(req),
    path: '/',
  };
}

/** Emite la cookie de sesión. `authTime` conserva el inicio de sesión original al renovar. */
export function issueSession(
  req: Request,
  res: Response,
  user: { id: string; role: string; token_version: number },
  authTime: number = Date.now()
): string {
  const token = generateToken(user.id, user.role, { tv: user.token_version, at: authTime });
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(req), maxAge: SESSION_TTL_MS });
  return token;
}

export function clearSession(req: Request, res: Response): void {
  res.clearCookie(SESSION_COOKIE, cookieOptions(req));
}

/**
 * ¿Toca renovar? Solo cookies (los tokens Bearer los maneja su cliente), cuando quedan
 * menos de 12 h y sin pasar el tope de 7 días desde el inicio de sesión.
 */
export function shouldRenew(claims: SessionClaims, now: number = Date.now()): boolean {
  if (!claims.exp) return false;
  const remaining = claims.exp * 1000 - now;
  if (remaining > SESSION_RENEW_BELOW_MS) return false;
  const authTime = claims.at ?? (claims.iat ? claims.iat * 1000 : now);
  return now - authTime < SESSION_MAX_AGE_MS;
}

/** Lee los claims sin verificar (solo tras verifyToken). */
export function decodeClaims(token: string): SessionClaims | null {
  const decoded = jwt.decode(token);
  return decoded && typeof decoded === 'object' ? (decoded as SessionClaims) : null;
}

/** IP del cliente (primera de X-Forwarded-For si hay proxy). */
export function clientIp(req: Request): string | null {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd || '').split(',')[0].trim();
  return (first || req.socket?.remoteAddress || '').slice(0, 64) || null;
}
