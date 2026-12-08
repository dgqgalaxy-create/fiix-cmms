import { Router, Response, NextFunction } from 'express';
import { authenticate, type AuthRequest } from '../middlewares/authMiddleware';
import { getBackupHealth, isVerifyRunning } from '../utils/backupService';
import { createRateLimiter } from '../middlewares/rateLimit';
import {
  reportClientError,
  listErrorEvents,
  setErrorResolved,
  resolveAllErrors,
} from '../controllers/errorEventsController';
import { guardUuidParams } from '../middlewares/uuidParams';

/**
 * Estado del sistema para el Administrador (sin contraseña de desarrollador):
 * solo lectura. Las acciones (respaldar, probar restauración) siguen en /api/dev.
 */
const router = Router();
guardUuidParams(router);

const requireAdmin = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (req.user?.role !== 'ADMINISTRADOR') {
    res.status(403).json({ error: 'Solo administradores' });
    return;
  }
  next();
};

router.get('/backup-status', authenticate, requireAdmin, (_req: AuthRequest, res: Response) => {
  const health = getBackupHealth();
  res.json({ ...health, verify_running: isVerifyRunning() });
});

/** Errores del navegador: sin sesión obligatoria, 20 por minuto por IP. */
const clientErrorLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  message: 'Demasiados reportes de error.',
});
router.post('/client-errors', clientErrorLimiter, reportClientError);

router.get('/errors', authenticate, requireAdmin, listErrorEvents);
router.post('/errors/resolve-all', authenticate, requireAdmin, resolveAllErrors);
router.post('/errors/:id/resolve', authenticate, requireAdmin, setErrorResolved(true));
router.post('/errors/:id/reopen', authenticate, requireAdmin, setErrorResolved(false));

export default router;
