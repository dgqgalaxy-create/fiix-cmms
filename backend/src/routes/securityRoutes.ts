import { Router, Response, NextFunction } from 'express';
import { authenticate, type AuthRequest } from '../middlewares/authMiddleware';
import { listLoginEvents, revokeUserSessions } from '../controllers/securityController';
import { guardUuidParams } from '../middlewares/uuidParams';

/** Seguridad de cuentas (solo administradores): bitácora de accesos y cierre de sesiones. */
const router = Router();
guardUuidParams(router);

const requireAdmin = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (req.user?.role !== 'ADMINISTRADOR') {
    res.status(403).json({ error: 'Solo administradores' });
    return;
  }
  next();
};

router.get('/login-events', authenticate, requireAdmin, listLoginEvents);
router.post('/users/:id/revoke-sessions', authenticate, requireAdmin, revokeUserSessions);

export default router;
