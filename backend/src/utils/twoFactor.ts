import prisma from '../config/prisma';
import {
  consumeRecoveryCode,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  otpauthUri,
  verifyTotp,
} from './totp';

/**
 * Verificación en dos pasos (M-11), opcional por usuario:
 *  1. setup: se crea una clave «pendiente» y el QR para la app autenticadora.
 *  2. enable: el usuario escribe un código de la app; si coincide, queda activa y recibe 8 códigos
 *     de recuperación (se muestran una sola vez).
 *  3. Al iniciar sesión, después de la contraseña se pide el código (o un código de recuperación).
 *  4. disable / reset: el propio usuario (con su contraseña) o un administrador la quitan.
 */

const ISSUER = 'Manvik';

export async function twoFactorStatus(userId: string): Promise<{ enabled: boolean; recovery_codes_left: number }> {
  const [user, tf] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { totp_enabled: true } }),
    prisma.userTwoFactor.findUnique({ where: { user_id: userId }, select: { recovery_codes: true } }),
  ]);
  const codes = Array.isArray(tf?.recovery_codes) ? tf.recovery_codes.length : 0;
  return { enabled: Boolean(user?.totp_enabled), recovery_codes_left: user?.totp_enabled ? codes : 0 };
}

export async function startTwoFactorSetup(userId: string, account: string): Promise<{ secret: string; otpauth_uri: string }> {
  const secret = generateTotpSecret();
  await prisma.userTwoFactor.upsert({
    where: { user_id: userId },
    create: { user_id: userId, pending_secret: secret },
    update: { pending_secret: secret },
  });
  return { secret, otpauth_uri: otpauthUri(secret, account, ISSUER) };
}

/** Confirma la configuración con un código de la app. Devuelve los códigos de recuperación o null. */
export async function confirmTwoFactorSetup(userId: string, code: string): Promise<string[] | null> {
  const tf = await prisma.userTwoFactor.findUnique({ where: { user_id: userId } });
  if (!tf?.pending_secret) return null;
  const step = verifyTotp(tf.pending_secret, code);
  if (step === null) return null;
  const recovery = generateRecoveryCodes();
  await prisma.$transaction([
    prisma.userTwoFactor.update({
      where: { user_id: userId },
      data: {
        secret: tf.pending_secret,
        pending_secret: null,
        last_step: step,
        recovery_codes: recovery.map(hashRecoveryCode),
      },
    }),
    prisma.user.update({ where: { id: userId }, data: { totp_enabled: true } }),
  ]);
  return recovery;
}

export async function newRecoveryCodes(userId: string): Promise<string[]> {
  const recovery = generateRecoveryCodes();
  await prisma.userTwoFactor.update({ where: { user_id: userId }, data: { recovery_codes: recovery.map(hashRecoveryCode) } });
  return recovery;
}

export async function removeTwoFactor(userId: string): Promise<void> {
  await prisma.$transaction([
    prisma.userTwoFactor.deleteMany({ where: { user_id: userId } }),
    prisma.user.update({ where: { id: userId }, data: { totp_enabled: false } }),
  ]);
}

/**
 * Comprueba el segundo paso: código de 6 dígitos (no se acepta dos veces el mismo) o código de
 * recuperación (se gasta al usarlo).
 */
export async function checkSecondFactor(userId: string, code: string): Promise<{ ok: boolean; usedRecovery?: boolean }> {
  const tf = await prisma.userTwoFactor.findUnique({ where: { user_id: userId } });
  if (!tf?.secret) return { ok: false };
  const clean = code.trim();
  if (/^\d[\d\s]*$/.test(clean)) {
    const step = verifyTotp(tf.secret, clean, { lastStep: tf.last_step });
    if (step === null) return { ok: false };
    // Solo se guarda si nadie usó un paso posterior mientras tanto (dos inicios a la vez).
    const claimed = await prisma.userTwoFactor.updateMany({
      where: { user_id: userId, OR: [{ last_step: null }, { last_step: { lt: step } }] },
      data: { last_step: step },
    });
    return { ok: claimed.count === 1 };
  }
  const remaining = consumeRecoveryCode(tf.recovery_codes, clean);
  if (!remaining) return { ok: false };
  await prisma.userTwoFactor.update({ where: { user_id: userId }, data: { recovery_codes: remaining } });
  return { ok: true, usedRecovery: true };
}
