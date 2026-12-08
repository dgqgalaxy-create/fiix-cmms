import { Router } from 'express';
import { globalSearch } from '../controllers/searchController';
import { authenticate } from '../middlewares/authMiddleware';
import { guardUuidParams } from '../middlewares/uuidParams';

const router = Router();
guardUuidParams(router);

router.use(authenticate);
router.get('/', globalSearch);

export default router;
