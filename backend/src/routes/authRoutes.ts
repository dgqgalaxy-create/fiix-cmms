import { Router } from 'express';
import {
  login,
  logout,
  logoutOthers,
  upgradeSession,
  myLoginEvents,
  changePassword,
  getLoginHint,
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
/** Sin authenticate: debe poder borrar la cookie aunque la sesión ya haya caducado. */
router.post('/logout', logout);
router.post('/logout-others', authenticate, logoutOthers);
router.post('/upgrade-session', upgradeSession);
router.get('/my-logins', authenticate, myLoginEvents);
router.post('/change-password', authenticate, changePassword);

export default router;
