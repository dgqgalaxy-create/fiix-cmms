import { Router } from 'express';
import { getSettings, updateSettings, getFeatures, getDateTimePreferences, getFieldConfigHandler, updateFieldConfigHandler, getUoms, createUom, updateUom, deleteUom, getPurchaseLink, updatePurchaseLink } from '../controllers/settingsController';
import { authenticate, requirePermission } from '../middlewares/authMiddleware';
import { guardUuidParams } from '../middlewares/uuidParams';

const router = Router();
guardUuidParams(router);

// Lectura/escritura de ajustes globales del sistema: solo Administrador.
router.get('/', authenticate, requirePermission('MANAGE_SETTINGS'), getSettings);
router.patch('/', authenticate, requirePermission('MANAGE_SETTINGS'), updateSettings);

// Características visibles para cualquier usuario autenticado (menú lateral).
router.get('/features', authenticate, getFeatures);
router.get('/preferences', authenticate, getDateTimePreferences);

// Campos propios de Manvik (ocultar, renombrar, obligatorio): lectura para todos, escritura Administrador.
router.get('/field-config', authenticate, getFieldConfigHandler);
router.put('/field-config', authenticate, requirePermission('MANAGE_SETTINGS'), updateFieldConfigHandler);

// Botón de Compras hacia el sistema externo de la empresa: lectura para todos, escritura Administrador.
router.get('/purchase-link', authenticate, getPurchaseLink);
router.put('/purchase-link', authenticate, requirePermission('MANAGE_SETTINGS'), updatePurchaseLink);

// UOM (Unidades de medida)
router.get('/uom', authenticate, getUoms);
router.post('/uom', authenticate, requirePermission('MANAGE_INVENTORY'), createUom);
router.patch('/uom/:id', authenticate, requirePermission('MANAGE_INVENTORY'), updateUom);
router.delete('/uom/:id', authenticate, requirePermission('MANAGE_INVENTORY'), deleteUom);

export default router;
