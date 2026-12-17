import { Router } from 'express';
import { getDailyReport, saveDailyReportNotes, updateDailyReportSettings } from '../controllers/dailyReportController';
import { authenticate, requireRole } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticate);

// Informe diario: lectura para todos; notas del supervisor para Administrador y Gestionador;
// la hora de corte solo la cambia el Administrador.
router.get('/', getDailyReport);
router.put('/notes', requireRole(['ADMINISTRADOR', 'GESTIONADOR']), saveDailyReportNotes);
router.put('/settings', requireRole(['ADMINISTRADOR']), updateDailyReportSettings);

export default router;
