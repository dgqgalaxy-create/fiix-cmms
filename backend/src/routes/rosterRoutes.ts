import { Router } from 'express';
import multer from 'multer';
import { getTimeDebts, createTimeDebt, getRoster, assignPattern, getPatternHistory, removePattern, addException, removeException, importRosterCalendar } from '../controllers/rosterController';
import { authenticate, requirePermission } from '../middlewares/authMiddleware';
import { guardUuidParams } from '../middlewares/uuidParams';

const router = Router();
guardUuidParams(router);

router.use(authenticate);

/** Sube el .xlsx del calendario de turnos a memoria (máx. 10 MB, un solo archivo). */
const uploadCalendar = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
});

router.get('/', getRoster);
router.get('/time-debts', requirePermission('MANAGE_SHIFTS'), getTimeDebts);
router.post('/time-debts', requirePermission('MANAGE_SHIFTS'), createTimeDebt);
router.post('/pattern', requirePermission('MANAGE_SHIFTS'), assignPattern);
router.get('/pattern/:userId', requirePermission('MANAGE_SHIFTS'), getPatternHistory);
router.delete('/pattern/:userId', requirePermission('MANAGE_SHIFTS'), removePattern);
router.post('/exception', requirePermission('MANAGE_SHIFTS'), addException);
router.post(
  '/import',
  requirePermission('MANAGE_SHIFTS'),
  uploadCalendar.single('file'),
  importRosterCalendar
);
router.delete('/exception/:id', requirePermission('MANAGE_SHIFTS'), removeException);

export default router;
