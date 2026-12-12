import { Router } from 'express';
import { authenticate, requireRole } from '../middlewares/authMiddleware';
import {
  cancelSystemUpdate,
  getUpdateNotes,
  getUpdaterStatus,
  requestSystemUpdate,
} from '../controllers/updaterController';
import { guardUuidParams } from '../middlewares/uuidParams';

/**
 * Actualización del sistema desde la app (solo Administrador).
 * La app solo deja la solicitud; el agente del servidor la aplica (ver utils/systemUpdater.ts).
 */
const router = Router();
guardUuidParams(router);
router.use(authenticate, requireRole(['ADMINISTRADOR']));

router.get('/status', getUpdaterStatus);
router.get('/notes', getUpdateNotes);
router.post('/request', requestSystemUpdate);
router.post('/cancel', cancelSystemUpdate);

export default router;
