import { Router } from 'express';
import {
  getCustomFields,
  createCustomField,
  updateCustomField,
  deleteCustomField,
  getCustomFieldValues,
  saveCustomFieldValues,
  getCustomFieldValuesBulk,
} from '../controllers/customFieldController';
import { authenticate, requirePermission, requireWritable } from '../middlewares/authMiddleware';
import { guardUuidParams } from '../middlewares/uuidParams';

const router = Router();
guardUuidParams(router);

router.use(authenticate);

// Definiciones: lectura para todos; cambios solo con permiso de configuración.
router.get('/', getCustomFields);
router.post('/', requireWritable, requirePermission('MANAGE_SETTINGS'), createCustomField);
router.put('/:id', requireWritable, requirePermission('MANAGE_SETTINGS'), updateCustomField);
router.delete('/:id', requireWritable, requirePermission('MANAGE_SETTINGS'), deleteCustomField);

// Valores por registro (OT, activo o repuesto).
router.get('/values/:entity/:entityId', getCustomFieldValues);
router.put('/values/:entity/:entityId', requireWritable, saveCustomFieldValues);
// Valores de muchos registros (exportaciones). Es lectura: no requiere modo escritura.
router.post('/values-bulk/:entity', getCustomFieldValuesBulk);

export default router;
