import { Request, Response, NextFunction } from 'express';
import { verifyToken } from '../utils/auth';
import prisma from '../config/prisma';
import { getPermissionSnapshot, snapshotAllows } from '../utils/userPermissions';
import {
  readRequestToken,
  issueSession,
  clearSession,
  shouldRenew,
  type SessionClaims,
  type TokenSource,
} from '../utils/session';

export interface AuthRequest extends Request {
  user?: {
    userId: string;
    role: string;
    roleId?: string | null;
    roleName?: string | null;
  };
}

/**
 * Valida JWT + existencia + is_active + token_version. Usa el rol actual de la BD (no solo
 * el del token). Si la BD está temporalmente no disponible (p. ej. durante una restauración
 * del respaldo), se confía en los claims del token verificado para no desloguear a todos.
 */
export interface ResolvedAuthUser {
  userId: string;
  role: string;
  roleId?: string | null;
  roleName?: string | null;
  /** token_version actual (para renovar la cookie). Ausente si la BD no respondió. */
  tokenVersion?: number;
  claims?: SessionClaims;
}

export async function resolveAuthUser(
  token: string
): Promise<ResolvedAuthUser | { error: string; status: number }> {
  let decoded: SessionClaims;
  try {
    decoded = verifyToken(token) as SessionClaims;
  } catch {
    return { error: 'Token expirado o inválido', status: 401 };
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: {
        id: true,
        role: true,
        is_active: true,
        token_version: true,
        role_id: true,
        role_def: { select: { name: true } },
      },
    });
    if (!user) {
      return { error: 'El usuario ya no existe', status: 401 };
    }
    if (!user.is_active) {
      return { error: 'Usuario desactivado', status: 401 };
    }
    // Sesión cerrada a distancia (cambio de contraseña, «cerrar en otros dispositivos», admin).
    if ((decoded.tv ?? 0) !== user.token_version) {
      return { error: 'La sesión se cerró. Vuelve a iniciar sesión.', status: 401 };
    }
    return {
      userId: user.id,
      role: user.role,
      roleId: user.role_id,
      roleName: user.role_def?.name ?? null,
      tokenVersion: user.token_version,
      claims: decoded,
    };
  } catch (dbError) {
    // Error de conexión/esquema (no «usuario inexistente»): mantener la sesión
    // con lo que dice el token; en cuanto la BD vuelva se valida normalmente.
    console.error('[Auth] BD no disponible al autenticar; se usan claims del token:', dbError);
    return { userId: decoded.userId, role: decoded.role, claims: decoded };
  }
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Protección CSRF para la cookie: una petición que muta datos y se autentica SOLO con la
 * cookie debe traer `X-Requested-With: XMLHttpRequest`. Un formulario de otro sitio no puede
 * poner ese encabezado, y el CORS del servidor impide que otro origen lo envíe con fetch.
 */
export function failsCsrfCheck(req: Request, source: TokenSource): boolean {
  if (source !== 'cookie') return false;
  if (!MUTATING.has(req.method.toUpperCase())) return false;
  return String(req.headers['x-requested-with'] || '').toLowerCase() !== 'xmlhttprequest';
}

export const authenticate = (req: AuthRequest, res: Response, next: NextFunction): void => {
  const found = readRequestToken(req);
  if (!found) {
    res.status(401).json({ error: 'Token no proporcionado o inválido' });
    return;
  }
  if (failsCsrfCheck(req, found.source)) {
    res.status(403).json({ error: 'Petición rechazada por seguridad (falta el encabezado de la aplicación).' });
    return;
  }

  void resolveAuthUser(found.token).then((result) => {
    if ('error' in result) {
      if (found.source === 'cookie') clearSession(req, res);
      res.status(result.status).json({ error: result.error });
      return;
    }
    // Renovación deslizante: mientras se use la app, la cookie se extiende (tope 7 días).
    if (found.source === 'cookie' && result.claims && result.tokenVersion !== undefined && shouldRenew(result.claims)) {
      issueSession(
        req,
        res,
        { id: result.userId, role: result.role, token_version: result.tokenVersion },
        result.claims.at ?? (result.claims.iat ? result.claims.iat * 1000 : Date.now())
      );
    }
    req.user = { userId: result.userId, role: result.role, roleId: result.roleId, roleName: result.roleName };
    next();
  });
};

/**
 * Protege GET /uploads: exige sesión (cookie o Authorization).
 * Desactivar con PUBLIC_UPLOADS=1 (emergencia / depuración).
 */
export const requireUploadAccess = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  if (process.env.PUBLIC_UPLOADS === '1' || process.env.PUBLIC_UPLOADS === 'true') {
    next();
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ error: 'Método no permitido' });
    return;
  }
  const found = readRequestToken(req);
  if (!found) {
    res.status(401).json({ error: 'Se requiere autenticación para ver archivos' });
    return;
  }
  void resolveAuthUser(found.token).then((result) => {
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    next();
  });
};

export const requireRole = (roles: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'No autenticado' });
      return;
    }

    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'No tienes permisos para realizar esta acción' });
      return;
    }

    next();
  };
};

/**
 * Bloquea mutaciones para OBSERVADOR (solo consulta + Mensajes).
 * No aplicar en /api/chat ni en lecturas / preferencias / notificaciones vistas.
 */
/**
 * Exige el permiso «puede modificar datos» (PERFORM_WRITE_ACTIONS).
 * Antes estaba fijo al rol Observador; ahora se configura en Roles y permisos.
 */
export const requireWritable = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  if (!req.user) {
    res.status(401).json({ error: 'No autenticado' });
    return;
  }
  try {
    const snapshot = await getPermissionSnapshot(req.user.userId);
    if (!snapshot) {
      res.status(401).json({ error: 'Usuario no encontrado' });
      return;
    }
    if (!snapshotAllows(snapshot, 'PERFORM_WRITE_ACTIONS')) {
      res.status(403).json({
        error: 'Tu rol solo permite consultar. Pide al administrador el permiso para modificar datos.',
      });
      return;
    }
    next();
  } catch (error) {
    res.status(500).json({ error: 'Error verificando permisos' });
  }
};

export const requirePermission = (permission: string) => {
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      res.status(401).json({ error: 'No autenticado' });
      return;
    }

    try {
      const snapshot = await getPermissionSnapshot(req.user.userId);
      if (!snapshot) {
        res.status(401).json({ error: 'Usuario no encontrado' });
        return;
      }


      if (snapshotAllows(snapshot, permission)) {
        next();
      } else {
        res.status(403).json({ error: 'No tienes el permiso: ' + permission });
      }
    } catch (err) {
      res.status(500).json({ error: 'Error verificando permisos' });
    }
  };
};

export const requireAnyPermission = (permissions: string[]) => {
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      res.status(401).json({ error: 'No autenticado' });
      return;
    }

    try {
      const snapshot = await getPermissionSnapshot(req.user.userId);
      if (!snapshot) {
        res.status(401).json({ error: 'Usuario no encontrado' });
        return;
      }

      if (permissions.some((permission) => snapshotAllows(snapshot, permission))) {
        next();
      } else {
        res.status(403).json({ error: 'No tienes los permisos requeridos' });
      }
    } catch (err) {
      res.status(500).json({ error: 'Error verificando permisos' });
    }
  };
};
