import { Router } from 'express';
import { getAssets, getAssetById, getAssetMetrics, getDepreciationSummary, createAsset, updateAsset, deleteAsset, getLineCosts, updateLineCostsVisibleZones } from '../controllers/assetController';
import { getAssetHierarchy, moveAssetParent } from '../controllers/assetHierarchyController';
import { authenticate, requirePermission } from '../middlewares/authMiddleware';
import { createDiskUploader } from '../middlewares/upload';
import path from 'path';
import { guardUuidParams } from '../middlewares/uuidParams';

const router = Router();
guardUuidParams(router);

const uploadDir = path.join(__dirname, '../../uploads/assets');
const upload = createDiskUploader(uploadDir, { allowPdf: true, maxFiles: 4 });

router.use(authenticate);

// Todos pueden leer (Admin, Gestionador, Tecnico)
router.get('/', getAssets);
router.get('/line-costs', getLineCosts);
router.get('/depreciation/summary', getDepreciationSummary);
router.put('/line-costs/visible-zones', requirePermission('MANAGE_LINE_COSTS'), updateLineCostsVisibleZones);
router.get('/:id', getAssetById);
router.get('/:id/metrics', getAssetMetrics);
router.get('/:id/hierarchy', getAssetHierarchy);

// Solo los que tienen permiso MANAGE_ASSETS pueden crear, editar y eliminar
router.post('/', requirePermission('MANAGE_ASSETS'), upload.fields([{ name: 'image', maxCount: 1 }, { name: 'document', maxCount: 1 }]), createAsset);
router.patch('/:id', requirePermission('MANAGE_ASSETS'), upload.fields([{ name: 'image', maxCount: 1 }, { name: 'document', maxCount: 1 }]), updateAsset);
router.patch('/:id/parent', requirePermission('MANAGE_ASSETS'), moveAssetParent);
router.delete('/:id', requirePermission('MANAGE_ASSETS'), deleteAsset);

export default router;
