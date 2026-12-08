import { Router } from 'express';
import { 
  getMaintenancePlans, 
  createMaintenancePlan, 
  updateMaintenancePlan, 
  deleteMaintenancePlan,
  updateMaintenancePlanEstimate,
} from '../controllers/maintenanceController';
import { authenticate, requirePermission } from '../middlewares/authMiddleware';
import { guardUuidParams } from '../middlewares/uuidParams';

const router = Router();
guardUuidParams(router);

router.use(authenticate);

// Permiso: MANAGE_MAINTENANCE_PLANS.
router.get('/plans', getMaintenancePlans);
router.post('/plans', requirePermission('MANAGE_MAINTENANCE_PLANS'), createMaintenancePlan);
router.patch('/plans/:id', requirePermission('MANAGE_MAINTENANCE_PLANS'), updateMaintenancePlan);
router.patch('/plans/:id/estimate', requirePermission('MANAGE_MAINTENANCE_PLANS'), updateMaintenancePlanEstimate);
router.delete('/plans/:id', requirePermission('MANAGE_MAINTENANCE_PLANS'), deleteMaintenancePlan);

export default router;
