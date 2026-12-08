import { Router } from 'express';
import { getVersionStatus } from '../controllers/versionController';
import { guardUuidParams } from '../middlewares/uuidParams';

const router = Router();
guardUuidParams(router);

/** Público: versión desplegada vs GitHub (para aviso de actualización). */
router.get('/status', getVersionStatus);

export default router;
