import { reopenWorkOrder } from '../controllers/woReopenController';
import { getRecentAssetFailures } from '../controllers/failureInsightsController';
﻿import { Router } from 'express';
import { getWorkOrderTimeline } from '../controllers/woTimelineController';
import {
  getCostCategories,
  createCostCategory,
  updateCostCategory,
  getWorkOrderCosts,
  addWorkOrderCost,
  deleteWorkOrderCost,
} from '../controllers/workOrderCostController';
import {
  getWorkOrderRelations,
  createWorkOrderRelation,
  deleteWorkOrderRelation,
  searchWorkOrdersForRelation,
} from '../controllers/woRelationsController';
import {
  getWorkOrders,
  getWorkOrdersSummary,
  getWorkOrderById,
  getLineStoppageStatus,
  createWorkOrder,
  updateWorkOrder,
  deleteWorkOrder,
  joinWorkOrder,
  getRequesters,
  getMineOpenCount,
  markWorkOrderSeen,
} from '../controllers/workOrderController';
import {
  listWorkOrderComments,
  createWorkOrderComment,
  woCommentUpload,
} from '../controllers/woCommentsController';
import { updateWorkOrderEstimate } from '../controllers/workOrderEstimateController';
import { authenticate, requirePermission, requireWritable } from '../middlewares/authMiddleware';
import { verifyDevPasswordStrict } from '../middlewares/devPassword';
import { upload } from '../middlewares/upload';
import { guardUuidParams } from '../middlewares/uuidParams';

import { listWorkOrderTasks, updateWorkOrderTask } from '../controllers/woTaskController';
const router = Router();
guardUuidParams(router);

router.get('/', authenticate, getWorkOrders);

// Categorías de costo (antes de /:id para que no las capture la ruta de detalle).
router.get('/cost-categories', authenticate, getCostCategories);
router.post('/cost-categories', authenticate, requireWritable, requirePermission('EDIT_WORK_ORDERS'), createCostCategory);
router.patch('/cost-categories/:id', authenticate, requireWritable, requirePermission('EDIT_WORK_ORDERS'), updateCostCategory);

// Costos adicionales por orden.
router.get('/:id/costs', authenticate, getWorkOrderCosts);
router.post('/:id/costs', authenticate, requireWritable, requirePermission('EDIT_WORK_ORDERS'), addWorkOrderCost);
router.delete('/:id/costs/:costId', authenticate, requireWritable, requirePermission('EDIT_WORK_ORDERS'), deleteWorkOrderCost);

router.get('/requesters', authenticate, getRequesters);
router.get('/mine-open-count', authenticate, getMineOpenCount);
router.get('/recent-failures', authenticate, getRecentAssetFailures);

router.get('/summary', authenticate, getWorkOrdersSummary);
router.get('/line-stoppage', authenticate, getLineStoppageStatus);
router.post('/:id/seen', authenticate, markWorkOrderSeen);
router.get('/:id/timeline', authenticate, getWorkOrderTimeline);
router.get('/:id/relations', authenticate, getWorkOrderRelations);
router.get('/:id/relations/search', authenticate, searchWorkOrdersForRelation);
router.post('/:id/relations', authenticate, requireWritable, createWorkOrderRelation);
router.delete('/:id/relations/:relationId', authenticate, requireWritable, deleteWorkOrderRelation);
router.get('/:id/tasks', authenticate, listWorkOrderTasks);
router.patch('/:id/tasks/:taskId', authenticate, requireWritable, requirePermission('EDIT_WORK_ORDERS'), updateWorkOrderTask);
router.get('/:id/comments', authenticate, listWorkOrderComments);
router.post(
  '/:id/comments',
  authenticate,
  requireWritable,
  woCommentUpload.fields([{ name: 'attachment', maxCount: 1 }]),
  createWorkOrderComment
);
router.get('/:id', authenticate, getWorkOrderById);
router.post(
  '/', 
  authenticate,
  requireWritable,
  requirePermission('CREATE_WORK_ORDERS'), 
  upload.fields([{ name: 'request_image', maxCount: 1 }]), 
  createWorkOrder
);
router.patch(
  '/:id', 
  authenticate,
  requireWritable,
  requirePermission('EDIT_WORK_ORDERS'),
  upload.fields([{ name: 'before_image', maxCount: 1 }, { name: 'after_image', maxCount: 1 }]), 
  updateWorkOrder
);
router.delete(
  '/:id',
  authenticate,
  requireWritable,
  requirePermission('DELETE_WORK_ORDERS'),
  verifyDevPasswordStrict,
  deleteWorkOrder
);
router.patch('/:id/estimate', authenticate, requireWritable, requirePermission('EDIT_WORK_ORDERS'), updateWorkOrderEstimate);
router.post('/:id/join', authenticate, requireWritable, requirePermission('EDIT_WORK_ORDERS'), joinWorkOrder);
router.post('/:id/reopen', authenticate, requireWritable, requirePermission('REOPEN_WORK_ORDERS'), reopenWorkOrder);

export default router;
