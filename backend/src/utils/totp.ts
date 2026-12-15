import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { resolveJwtSecret } from './auth';

/**
 * Verificación en dos pasos (M-11) con códigos de 6 dígitos que cambian cada 30 s (TOTP, RFC 6238),
 * compatibles con Google Authenticator, Microsoft Authenticator, Authy, 1Password, etc.
 */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const TOTP_PERIOD_S = 30;
export const TOTP_DIGITS = 6;
/** Pasos de 30 s aceptados antes y después del actual (reloj del celular un poco desfasado). */
const TOTP_WINDOW = 1;
export const RECOVERY_CODE_COUNT = 8;
const CHALLENGE_TTL = '5m';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error('Clave base32 inválida');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Clave nueva de 160 bits (la que se guarda en la app autenticadora). */
export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

/** Código de un paso de tiempo (HOTP, RFC 4226). */
export function hotp(secret: string, counter: number): string {
  const key = base32Decode(secret);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const bin =
    ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(bin % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

export const totpStep = (nowMs: number = Date.now()) => Math.floor(nowMs / 1000 / TOTP_PERIOD_S);

/**
 * Comprueba el código. Devuelve el paso de tiempo que coincidió (para no aceptar el mismo
 * código dos veces) o null. `lastStep`: último paso ya usado por la cuenta.
 */
export function verifyTotp(secret: string, code: string, opts: { nowMs?: number; lastStep?: number | null } = {}): number | null {
  const clean = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(clean)) return null;
  const current = totpStep(opts.nowMs);
  for (let delta = -TOTP_WINDOW; delta <= TOTP_WINDOW; delta += 1) {
    const step = current + delta;
    if (opts.lastStep != null && step <= opts.lastStep) continue;
    const expected = hotp(secret, step);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(clean))) return step;
  }
  return null;
}

/** Dirección otpauth:// que la app autenticadora lee del código QR. */
export function otpauthUri(secret: string, account: string, issuer: string): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_S}`;
}

/** Códigos de recuperación de un solo uso (formato XXXX-XXXX, sin letras confusas). */
export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: count }, () => {
    const bytes = crypto.randomBytes(8);
    const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
    return `${chars.slice(0, 4)}-${chars.slice(4)}`;
  });
}

export const normalizeRecoveryCode = (code: string) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export const hashRecoveryCode = (code: string) =>
  crypto.createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex');

/**
 * Busca el código de recuperación entre los guardados (hash) y devuelve la lista sin él,
 * o null si no coincide.
 */
export function consumeRecoveryCode(stored: unknown, code: string): string[] | null {
  const list = Array.isArray(stored) ? stored.filter((h): h is string => typeof h === 'string') : [];
  if (normalizeRecoveryCode(code).length !== 8) return null;
  const hash = hashRecoveryCode(code);
  const idx = list.findIndex((h) => h.length === hash.length && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(hash)));
  if (idx < 0) return null;
  return [...list.slice(0, idx), ...list.slice(idx + 1)];
}

/**
 * Pase temporal entre «contraseña correcta» y «código correcto» (5 min). Firmado con una clave
 * distinta a la de las sesiones, así nunca sirve como sesión.
 */
const challengeSecret = () => `${resolveJwtSecret()}|two-factor-challenge`;

export function issueTwoFactorChallenge(userId: string, tokenVersion: number): string {
  return jwt.sign({ sub: userId, tv: tokenVersion, purpose: '2fa' }, challengeSecret(), { expiresIn: CHALLENGE_TTL });
}

export function readTwoFactorChallenge(token: string): { userId: string; tv: number } | null {
  try {
    const claims = jwt.verify(String(token || ''), challengeSecret()) as jwt.JwtPayload;
    if (claims.purpose !== '2fa' || typeof claims.sub !== 'string') return null;
    return { userId: claims.sub, tv: Number(claims.tv ?? 0) };
  } catch {
    return null;
  }
}
