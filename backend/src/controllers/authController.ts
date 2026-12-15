import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import prisma from '../config/prisma';
import { issueSession, clearSession, readRequestToken, decodeClaims } from '../utils/session';
import { recordLoginEvent, checkFailedBurst, describeUserAgent } from '../utils/loginEvents';
import { resolveAuthUser } from '../middlewares/authMiddleware';
import { emitToUser } from '../utils/socket';
import { issueTwoFactorChallenge, readTwoFactorChallenge } from '../utils/totp';
import {
  checkSecondFactor,
  confirmTwoFactorSetup,
  newRecoveryCodes,
  removeTwoFactor,
  startTwoFactorSetup,
  twoFactorStatus,
} from '../utils/twoFactor';

/** Contraseñas por defecto conocidas (seed / import CSV). */
const DEFAULT_PASSWORDS = ['password123', 'CMMS2026*'];

/** ¿La petición viene del navegador de la app? (axios pone este encabezado). */
const isBrowserApp = (req: Request) =>
  String(req.headers['x-requested-with'] || '').toLowerCase() === 'xmlhttprequest';

type LoginUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  token_version: number;
  preferences: unknown;
};

/** Emite la sesión y responde igual que siempre al iniciar sesión (con o sin segundo paso). */
async function completeLogin(req: Request, res: Response, user: LoginUser, mustChange: boolean): Promise<void> {
  // Navegador: la sesión viaja en una cookie httpOnly que JavaScript no puede leer.
  const token = issueSession(req, res, user);
  await recordLoginEvent(req, 'LOGIN_OK', { userId: user.id, identifier: user.email });

  res.json({
    message: 'Inicio de sesión exitoso',
    // Scripts y clientes de API (sin el encabezado de la app) reciben el token para usar
    // `Authorization: Bearer`. La app web no lo necesita ni lo guarda.
    ...(isBrowserApp(req) ? {} : { token }),
    mustChangePassword: mustChange,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      preferences: user.preferences,
      must_change_password: mustChange,
    },
  });
}

/**
 * Segundo paso del inicio de sesión: código de 6 dígitos de la app autenticadora o uno de los
 * códigos de recuperación. Recibe el pase que dio /login tras la contraseña correcta.
 */
export const loginSecondStep = async (req: Request, res: Response): Promise<void> => {
  try {
    const { challenge, code } = req.body || {};
    const pass = readTwoFactorChallenge(String(challenge || ''));
    if (!pass) {
      res.status(401).json({ error: 'Pasaron más de 5 minutos. Vuelve a escribir tu contraseña.', restart: true });
      return;
    }
    const user = await prisma.user.findUnique({ where: { id: pass.userId } });
    if (!user || !user.is_active || user.token_version !== pass.tv || !user.totp_enabled) {
      res.status(401).json({ error: 'Vuelve a iniciar sesión.', restart: true });
      return;
    }
    const result = await checkSecondFactor(user.id, String(code || ''));
    if (!result.ok) {
      await recordLoginEvent(req, 'BAD_2FA_CODE', { userId: user.id, identifier: user.email });
      void checkFailedBurst(user.id, user.name);
      res.status(401).json({ error: 'El código no es correcto. Revisa la app autenticadora e inténtalo de nuevo.' });
      return;
    }
    if (result.usedRecovery) {
      await recordLoginEvent(req, 'RECOVERY_CODE_USED', { userId: user.id, identifier: user.email });
    }
    await completeLogin(req, res, user, user.must_change_password);
  } catch (error) {
    console.error('Login 2FA error:', error);
    res.status(500).json({ error: 'Error del servidor' });
  }
};

export const login = async (req: Request, res: Response): Promise<void> => {
  const { email, password } = req.body || {};

  if (!email || !password) {
    res.status(400).json({ error: 'Email y contraseña son obligatorios' });
    return;
  }

  try {
    const identifier = String(email).trim();
    const user = await prisma.user.findUnique({ where: { email: identifier } });
    if (!user) {
      await recordLoginEvent(req, 'UNKNOWN_USER', { identifier });
      // Mismo mensaje que contraseña incorrecta (no revelar si el usuario existe).
      res.status(401).json({ error: 'Contraseña o usuario incorrectos' });
      return;
    }

    if (!user.is_active) {
      await recordLoginEvent(req, 'INACTIVE', { userId: user.id, identifier });
      res.status(403).json({ error: 'Esta cuenta ha sido dada de baja. Contacta a un administrador.' });
      return;
    }

    const passwordMatch = await bcrypt.compare(password, user.password_hash);
    if (!passwordMatch) {
      await recordLoginEvent(req, 'BAD_PASSWORD', { userId: user.id, identifier });
      void checkFailedBurst(user.id, user.name);
      res.status(401).json({ error: 'Contraseña o usuario incorrectos' });
      return;
    }

    let mustChange = user.must_change_password;
    if (!mustChange && DEFAULT_PASSWORDS.includes(password)) {
      mustChange = true;
      await prisma.user.update({
        where: { id: user.id },
        data: { must_change_password: true },
      });
    }

    // Verificación en dos pasos: la contraseña ya es correcta, falta el código de la app
    // autenticadora. Todavía no hay sesión; se entrega un pase de 5 minutos.
    if (user.totp_enabled) {
      res.json({ twoFactorRequired: true, challenge: issueTwoFactorChallenge(user.id, user.token_version) });
      return;
    }

    await completeLogin(req, res, user, mustChange);
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Error del servidor' });
  }
};

/** Cierra la sesión de este navegador (borra la cookie). Funciona aunque ya haya expirado. */
export const logout = async (req: Request, res: Response): Promise<void> => {
  const found = readRequestToken(req);
  if (found) {
    const result = await resolveAuthUser(found.token);
    if (!('error' in result)) {
      await recordLoginEvent(req, 'LOGOUT', { userId: result.userId });
    }
  }
  clearSession(req, res);
  res.json({ message: 'Sesión cerrada' });
};

/**
 * Cierra la sesión en todos los demás dispositivos: sube token_version (invalida todos los
 * tokens emitidos) y vuelve a emitir la cookie de este navegador.
 */
export const logoutOthers = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user?.userId as string | undefined;
    if (!userId) {
      res.status(401).json({ error: 'No autenticado' });
      return;
    }
    const user = await prisma.user.update({
      where: { id: userId },
      data: { token_version: { increment: 1 } },
    });
    const found = readRequestToken(req);
    const claims = found ? decodeClaims(found.token) : null;
    issueSession(req, res, user, claims?.at);
    await recordLoginEvent(req, 'LOGOUT_OTHERS', { userId });
    // Los otros navegadores comprueban su sesión al recibir este aviso y salen solos.
    emitToUser(userId, 'session_check', { reason: 'logout_others' });
    res.json({ message: 'Se cerró la sesión en los demás dispositivos.' });
  } catch (error) {
    console.error('logoutOthers', error);
    res.status(500).json({ error: 'No se pudo cerrar la sesión en los demás dispositivos' });
  }
};

/**
 * Migra una sesión antigua (token en localStorage, versiones ≤ 1.128) a la cookie httpOnly.
 * El token llega por Authorization; si es válido se emite la cookie y el navegador ya
 * puede olvidar el token.
 */
export const upgradeSession = async (req: Request, res: Response): Promise<void> => {
  const found = readRequestToken(req);
  if (!found || found.source !== 'bearer') {
    res.status(400).json({ error: 'No hay sesión anterior que migrar' });
    return;
  }
  const result = await resolveAuthUser(found.token);
  if ('error' in result) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  const claims = decodeClaims(found.token);
  issueSession(
    req,
    res,
    { id: result.userId, role: result.role, token_version: result.tokenVersion ?? 0 },
    claims?.at ?? (claims?.iat ? claims.iat * 1000 : Date.now())
  );
  res.json({ message: 'Sesión actualizada' });
};

/** Últimos inicios de sesión de la propia cuenta (para detectar accesos que no reconoce). */
export const myLoginEvents = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user?.userId as string | undefined;
    if (!userId) {
      res.status(401).json({ error: 'No autenticado' });
      return;
    }
    const rows = await prisma.loginEvent.findMany({
      where: { user_id: userId },
      orderBy: { created_at: 'desc' },
      take: 20,
    });
    res.json(
      rows.map((r) => ({
        id: r.id,
        event: r.event,
        success: r.success,
        ip: r.ip,
        device: describeUserAgent(r.user_agent),
        created_at: r.created_at,
      }))
    );
  } catch (error) {
    console.error('myLoginEvents', error);
    res.status(500).json({ error: 'No se pudo cargar tu historial de accesos' });
  }
};

/**
 * Pista pública de credenciales iniciales: solo se muestra mientras el admin
 * sembrado no haya hecho su primer inicio de sesión (must_change_password).
 * Desaparece del login tras el primer acceso/cambio de contraseña.
 */
export const getLoginHint = async (_req: Request, res: Response): Promise<void> => {
  try {
    const admin = await prisma.user.findUnique({
      where: { email: 'admin@manvik.local' },
      select: { is_active: true, must_change_password: true },
    });
    const show = Boolean(admin && admin.is_active && admin.must_change_password);
    res.json(
      show
        ? {
            show: true,
            username: 'admin@manvik.local',
            password: 'password123',
            note: 'Credenciales iniciales. Al iniciar sesión por primera vez deberás cambiarlas; este aviso desaparecerá del inicio de sesión.',
          }
        : { show: false }
    );
  } catch (error) {
    console.error('getLoginHint', error);
    res.status(500).json({ error: 'Error al obtener la pista de inicio de sesión' });
  }
};

/** Cambia la contraseña del usuario autenticado y limpia must_change_password. */
export const changePassword = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user?.userId;
    if (!userId) {
      res.status(401).json({ error: 'No autenticado' });
      return;
    }

    const { currentPassword, newPassword } = req.body || {};
    if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 6) {
      res.status(400).json({ error: 'La nueva contraseña debe tener al menos 6 caracteres.' });
      return;
    }

    if (DEFAULT_PASSWORDS.includes(newPassword)) {
      res.status(400).json({ error: 'Elige una contraseña distinta a las predeterminadas del sistema.' });
      return;
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      res.status(404).json({ error: 'Usuario no encontrado' });
      return;
    }

    // Si ya debe cambiar (seed/CSV), no exigimos la actual; si no, sí.
    if (!user.must_change_password) {
      if (!currentPassword) {
        res.status(400).json({ error: 'La contraseña actual es obligatoria.' });
        return;
      }
      const ok = await bcrypt.compare(currentPassword, user.password_hash);
      if (!ok) {
        res.status(401).json({ error: 'Contraseña actual incorrecta.' });
        return;
      }
    } else if (currentPassword) {
      const ok = await bcrypt.compare(currentPassword, user.password_hash);
      if (!ok) {
        res.status(401).json({ error: 'Contraseña actual incorrecta.' });
        return;
      }
    }

    const password_hash = await bcrypt.hash(newPassword, 10);
    // Al cambiar la contraseña se cierran las sesiones abiertas en otros dispositivos;
    // este navegador recibe una cookie nueva y sigue dentro.
    const updated = await prisma.user.update({
      where: { id: userId },
      data: { password_hash, must_change_password: false, token_version: { increment: 1 } },
    });
    const found = readRequestToken(req);
    const claims = found ? decodeClaims(found.token) : null;
    const token = issueSession(req, res, updated, claims?.at);
    await recordLoginEvent(req, 'PASSWORD_CHANGED', { userId });
    emitToUser(userId, 'session_check', { reason: 'password_changed' });

    res.json({
      message: 'Contraseña actualizada correctamente.',
      mustChangePassword: false,
      // Clientes de API: su token anterior dejó de valer.
      ...(isBrowserApp(req) ? {} : { token }),
    });
  } catch (error) {
    console.error('Change password error:', error);
    res.status(500).json({ error: 'Error al cambiar la contraseña' });
  }
};

/** Comprueba la contraseña del usuario autenticado (para activar o quitar la verificación en dos pasos). */
async function confirmOwnPassword(req: Request, res: Response): Promise<{ id: string; email: string } | null> {
  const userId = (req as any).user?.userId as string | undefined;
  if (!userId) {
    res.status(401).json({ error: 'No autenticado' });
    return null;
  }
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, password_hash: true } });
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!user || !password || !(await bcrypt.compare(password, user.password_hash))) {
    res.status(400).json({ error: 'La contraseña no es correcta.' });
    return null;
  }
  return { id: user.id, email: user.email };
}

/** GET /auth/2fa: ¿está activa la verificación en dos pasos? */
export const getTwoFactor = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json(await twoFactorStatus((req as any).user.userId));
  } catch (error) {
    console.error('getTwoFactor', error);
    res.status(500).json({ error: 'No se pudo leer la verificación en dos pasos.' });
  }
};

/** POST /auth/2fa/setup { password }: clave nueva y QR para la app autenticadora. */
export const setupTwoFactor = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = await confirmOwnPassword(req, res);
    if (!user) return;
    res.json(await startTwoFactorSetup(user.id, user.email));
  } catch (error) {
    console.error('setupTwoFactor', error);
    res.status(500).json({ error: 'No se pudo preparar la verificación en dos pasos.' });
  }
};

/** POST /auth/2fa/enable { code }: confirma con un código de la app y la activa. */
export const enableTwoFactor = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user.userId as string;
    const codes = await confirmTwoFactorSetup(userId, String(req.body?.code || ''));
    if (!codes) {
      res.status(400).json({ error: 'El código no coincide. Revisa que la hora del celular sea la correcta y escribe el código que se ve ahora.' });
      return;
    }
    await recordLoginEvent(req, 'TWO_FACTOR_ENABLED', { userId });
    res.json({ enabled: true, recovery_codes: codes });
  } catch (error) {
    console.error('enableTwoFactor', error);
    res.status(500).json({ error: 'No se pudo activar la verificación en dos pasos.' });
  }
};

/** POST /auth/2fa/disable { password }: la quita de la propia cuenta. */
export const disableTwoFactor = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = await confirmOwnPassword(req, res);
    if (!user) return;
    await removeTwoFactor(user.id);
    await recordLoginEvent(req, 'TWO_FACTOR_DISABLED', { userId: user.id });
    res.json({ enabled: false });
  } catch (error) {
    console.error('disableTwoFactor', error);
    res.status(500).json({ error: 'No se pudo quitar la verificación en dos pasos.' });
  }
};

/** POST /auth/2fa/recovery-codes { password }: códigos de recuperación nuevos (los anteriores dejan de servir). */
export const regenerateRecoveryCodes = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = await confirmOwnPassword(req, res);
    if (!user) return;
    const status = await twoFactorStatus(user.id);
    if (!status.enabled) {
      res.status(400).json({ error: 'La verificación en dos pasos no está activa.' });
      return;
    }
    res.json({ recovery_codes: await newRecoveryCodes(user.id) });
  } catch (error) {
    console.error('regenerateRecoveryCodes', error);
    res.status(500).json({ error: 'No se pudieron generar los códigos.' });
  }
};
