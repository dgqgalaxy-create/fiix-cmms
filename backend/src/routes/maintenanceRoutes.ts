import { Router } from 'express';
import { 
  getMaintenancePlans, 
  createMaintenancePlan, 
  updateMaintenancePlan, 
  deleteMaintenancePlan,
  updateMaintenancePlanEstimate,
  generatePlanNow,
  getPlanHistory,
} from '../controllers/maintenanceController';
import { getPartsForecast, getPlanningForecast } from '../controllers/planningController';
import { authenticate, requirePermission } from '../middlewares/authMiddleware';
import { guardUuidParams } from '../middlewares/uuidParams';

const router = Router();
guardUuidParams(router);

router.use(authenticate);

// Permiso: MANAGE_MAINTENANCE_PLANS.
router.get('/plans', getMaintenancePlans);
router.get('/forecast', getPlanningForecast);
router.get('/parts-forecast', getPartsForecast);
router.post('/plans', requirePermission('MANAGE_MAINTENANCE_PLANS'), createMaintenancePlan);
router.patch('/plans/:id', requirePermission('MANAGE_MAINTENANCE_PLANS'), updateMaintenancePlan);
router.patch('/plans/:id/estimate', requirePermission('MANAGE_MAINTENANCE_PLANS'), updateMaintenancePlanEstimate);
router.get('/plans/:id/history', getPlanHistory);
router.post('/plans/:id/generate', requirePermission('MANAGE_MAINTENANCE_PLANS'), generatePlanNow);
router.delete('/plans/:id', requirePermission('MANAGE_MAINTENANCE_PLANS'), deleteMaintenancePlan);

export default router;
