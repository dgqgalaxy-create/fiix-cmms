import { Router } from 'express';
import { authenticate, requireWritable } from '../middlewares/authMiddleware';
import {
  applyCount,
  cancelCount,
  createCount,
  getCount,
  getCountOptions,
  listCounts,
  previewCount,
  recordLine,
  reopenCount,
  submitCount,
} from '../controllers/inventoryCountController';
import { guardUuidParams } from '../middlewares/uuidParams';

/**
 * Conteo físico de inventario. Los permisos finos viven en el controlador:
 * gestionar (crear, revisar, aplicar) requiere MANAGE_INVENTORY; contar, ser la
 * persona asignada o tener MANAGE_INVENTORY.
 */
const router = Router();
guardUuidParams(router);

router.use(authenticate);

router.get('/', listCounts);
router.get('/options', getCountOptions);
router.post('/preview', previewCount);
router.post('/', requireWritable, createCount);
router.get('/:id', getCount);
router.put('/:id/lines/:lineId', requireWritable, recordLine);
router.post('/:id/submit', requireWritable, submitCount);
router.post('/:id/reopen', requireWritable, reopenCount);
router.post('/:id/cancel', requireWritable, cancelCount);
router.post('/:id/apply', requireWritable, applyCount);

export default router;
