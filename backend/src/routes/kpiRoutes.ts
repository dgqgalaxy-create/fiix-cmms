import { Router } from 'express';
import {
  getKPIs,
  updateGoals,
  getChartData,
  getCostsByAsset,
  getTopFailingAssets,
  getAssetFailureOrders,
  getTechnicianPerformance,
  getTechnicianPerformanceDetail,
  getMttrMtbfByLine,
  getLineAssetsMttrMtbf,
  getResponseTimeZones,
  updateResponseTimeZones,
} from '../controllers/kpiController';
import { authenticate, requirePermission } from '../middlewares/authMiddleware';
import { guardUuidParams } from '../middlewares/uuidParams';

const router = Router();
guardUuidParams(router);

router.use(authenticate);

router.get('/', getKPIs);
router.get('/charts', getChartData);
router.get('/costs-by-asset', getCostsByAsset);
router.get('/top-failures', getTopFailingAssets);
router.get('/top-failures/:assetId/orders', getAssetFailureOrders);
router.get('/technician-performance', getTechnicianPerformance);
router.get('/technician-performance/:technicianId', getTechnicianPerformanceDetail);
router.get('/by-line', getMttrMtbfByLine);
router.get('/by-line/:line/assets', getLineAssetsMttrMtbf);
router.get('/response-time-zones', getResponseTimeZones);
router.put('/response-time-zones', requirePermission('MANAGE_KPIS'), updateResponseTimeZones);
router.put('/goals', requirePermission('MANAGE_KPIS'), updateGoals);

export default router;
