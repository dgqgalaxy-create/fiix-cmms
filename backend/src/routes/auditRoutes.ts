import { Router, Response, NextFunction } from 'express';
import { authenticate, requirePermission, type AuthRequest } from '../middlewares/authMiddleware';
import { listAuditLogs, exportAuditLogs, entityHistoryHandler } from '../controllers/auditController';
import { guardUuidParams } from '../middlewares/uuidParams';

const router = Router();
guardUuidParams(router);

const requireAdmin = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (req.user?.role !== 'ADMINISTRADOR') {
    res.status(403).json({ error: 'Solo administradores pueden ver la bitácora' });
    return;
  }
  next();
};

router.get('/', authenticate, requireAdmin, listAuditLogs);
router.get('/export', authenticate, requireAdmin, exportAuditLogs);

// Historial de cambios en la ficha (M-10): quien administra repuestos o activos.
router.get('/history/item/:id', authenticate, requirePermission('MANAGE_INVENTORY'), entityHistoryHandler('item'));
router.get('/history/asset/:id', authenticate, requirePermission('MANAGE_ASSETS'), entityHistoryHandler('asset'));

export default router;
