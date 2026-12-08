import { Router } from 'express';
import { getRoles, createRole, updateRole, deleteRole } from '../controllers/roleController';
import { authenticate, requirePermission } from '../middlewares/authMiddleware';
import { guardUuidParams } from '../middlewares/uuidParams';

const router = Router();
guardUuidParams(router);

router.use(authenticate);
router.use(requirePermission('MANAGE_ROLES'));

router.get('/', getRoles);
router.post('/', createRole);
router.put('/:id', updateRole);
router.delete('/:id', deleteRole);

export default router;
