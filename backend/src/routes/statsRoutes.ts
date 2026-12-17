import { Router } from 'express';
import { getAging, getConsumption, getReliability, getCosts, getRequests } from '../controllers/statsController';
import { getInventoryCompliance } from '../controllers/inventoryComplianceController';
import { getOrdersOverview } from '../controllers/ordersOverviewController';
import { authenticate, requireRole } from '../middlewares/authMiddleware';
import { guardUuidParams } from '../middlewares/uuidParams';

const router = Router();
guardUuidParams(router);

router.use(authenticate);

// Estadística: solo lectura de datos operativos, igual que KPIs.
router.get('/aging', getAging);
router.get('/orders-overview', getOrdersOverview);
router.get('/consumption', getConsumption);
router.get('/reliability', getReliability);
router.get('/costs', getCosts);
router.get('/requests', getRequests);

// Cumplimiento de salidas por persona: evalúa a técnicos y gestionadores, solo lo ve el administrador.
router.get('/inventory-compliance', requireRole(['ADMINISTRADOR']), getInventoryCompliance);

export default router;
