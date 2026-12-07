import { Router, Response, NextFunction } from 'express';
import { authenticate, type AuthRequest } from '../middlewares/authMiddleware';
import { getBackupHealth, isVerifyRunning } from '../utils/backupService';

/**
 * Estado del sistema para el Administrador (sin contraseña de desarrollador):
 * solo lectura. Las acciones (respaldar, probar restauración) siguen en /api/dev.
 */
const router = Router();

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

export default router;
