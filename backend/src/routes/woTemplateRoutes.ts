import { Router } from 'express';
import { listWorkOrderTemplates, createWorkOrderTemplate, deleteWorkOrderTemplate } from '../controllers/woTemplateController';
import { authenticate, requirePermission, requireWritable } from '../middlewares/authMiddleware';
import { guardUuidParams } from '../middlewares/uuidParams';

/** Plantillas de orden de trabajo (trabajos repetitivos). */
const router = Router();
guardUuidParams(router);

router.use(authenticate, requirePermission('CREATE_WORK_ORDERS'));
router.get('/', listWorkOrderTemplates);
router.post('/', requireWritable, createWorkOrderTemplate);
router.delete('/:id', requireWritable, deleteWorkOrderTemplate);

export default router;
