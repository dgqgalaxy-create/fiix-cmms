import { Router } from 'express';
import {
  login,
  logout,
  logoutOthers,
  upgradeSession,
  myLoginEvents,
  changePassword,
  getLoginHint,
  loginSecondStep,
  getTwoFactor,
  setupTwoFactor,
  enableTwoFactor,
  disableTwoFactor,
  regenerateRecoveryCodes,
} from '../controllers/authController';
import { authenticate } from '../middlewares/authMiddleware';
import { createRateLimiter } from '../middlewares/rateLimit';
import { recordLoginEvent } from '../utils/loginEvents';
import { guardUuidParams } from '../middlewares/uuidParams';

const router = Router();
guardUuidParams(router);

/** Pista de credenciales iniciales (pública; solo visible en instalaciones nuevas). */
router.get('/login-hint', getLoginHint);

/** Login: 10 intentos / 15 min por IP+email (anti fuerza bruta). Los bloqueos quedan en la bitácora. */
const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Demasiados intentos de inicio de sesión. Espera 15 minutos o prueba más tarde.',
  keyFn: (req) => String(req.body?.email || '').toLowerCase().trim(),
  onLimited: (req) => {
    void recordLoginEvent(req, 'RATE_LIMITED', { identifier: String(req.body?.email || '') || null });
  },
});

router.post('/login', loginLimiter, login);

/** Segundo paso (código de la app autenticadora): 10 intentos / 15 min por pase e IP. */
const twoFactorLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Demasiados códigos incorrectos. Espera 15 minutos o prueba más tarde.',
  keyFn: (req) => String(req.body?.challenge || '').slice(-24),
  onLimited: (req) => {
    void recordLoginEvent(req, 'RATE_LIMITED', { identifier: 'código de verificación' });
  },
});
router.post('/login/2fa', twoFactorLimiter, loginSecondStep);

/** Verificación en dos pasos de la propia cuenta (opcional). */
const twoFactorManageLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20 });
router.get('/2fa', authenticate, getTwoFactor);
router.post('/2fa/setup', authenticate, twoFactorManageLimiter, setupTwoFactor);
router.post('/2fa/enable', authenticate, twoFactorManageLimiter, enableTwoFactor);
router.post('/2fa/disable', authenticate, twoFactorManageLimiter, disableTwoFactor);
router.post('/2fa/recovery-codes', authenticate, twoFactorManageLimiter, regenerateRecoveryCodes);
/** Sin authenticate: debe poder borrar la cookie aunque la sesión ya haya caducado. */
router.post('/logout', logout);
router.post('/logout-others', authenticate, logoutOthers);
router.post('/upgrade-session', upgradeSession);
router.get('/my-logins', authenticate, myLoginEvents);
router.post('/change-password', authenticate, changePassword);

export default router;
