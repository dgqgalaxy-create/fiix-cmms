import { Router } from 'express';
import { authenticate } from '../middlewares/authMiddleware';
import { getHomeOverview } from '../controllers/homeController';

const router = Router();
router.use(authenticate);

// Pantalla de Inicio: «Hoy» y alertas de otros módulos (solo lectura).
router.get('/overview', getHomeOverview);

export default router;
