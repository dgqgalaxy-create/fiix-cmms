import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';
import http from 'http';

dotenv.config();

import { initSocket } from './utils/socket';
import { assertJwtConfigured } from './utils/auth';
import { corsOriginDelegate } from './utils/corsOrigins';
import { authenticate, requireUploadAccess } from './middlewares/authMiddleware';
import { getSharedMaintenanceState } from './utils/maintenance';
import {
  patchConsoleError,
  errorCaptureMiddleware,
  captureRequestException,
  captureProcessError,
} from './utils/errorMonitor';

assertJwtConfigured();
// Monitor de errores: recuerda la pila de los console.error de cada petición (ver errorMonitor.ts).
patchConsoleError();

// La columna "WorkOrder".accumulated_time_ms es int64 (BigInt) desde la migración a
// 64 bits: sin esto, JSON.stringify lanzaría con valores bigint al responder órdenes.
// El rango real (ms de labor acumulada) cabe de sobra en un number de JS.
(BigInt.prototype as unknown as { toJSON?: () => unknown }).toJSON = function () {
  return Number(this);
};

// Restart trigger

const app = express();
const server = http.createServer(app);

// Inicializar WebSockets
initSocket(server);

const PORT = process.env.PORT || 3000;

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);
app.use(
  cors({
    origin: corsOriginDelegate,
    credentials: true,
  })
);
// Registra en «Errores del sistema» toda respuesta 5xx (con su pila si la hubo).
app.use(errorCaptureMiddleware);
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || '2mb' }));
app.use(
  '/uploads',
  requireUploadAccess,
  express.static(path.join(__dirname, '../uploads'), {
    fallthrough: false,
    index: false,
  })
);

// Modo mantenimiento (p. ej. importación en curso): bloquear mutaciones para todos.
// Lecturas (GET/HEAD) siguen disponibles; el import en sí ya pasó este middleware
// antes de activar el modo, así que no se bloquea a sí mismo.
app.get('/api/maintenance-state', authenticate, async (_req, res) => { res.json(await getSharedMaintenanceState()); });
/**
 * Rutas exentas del bloqueo de escrituras durante mantenimiento:
 * login/refresh y el control del propio import (cancelar debe funcionar
 * justo cuando el servidor está en solo lectura por una importación).
 */
const MAINTENANCE_BYPASS = [/^\/api\/auth\//, /^\/api\/dev\/import-cancel$/];
app.use(async (req: Request, res: Response, next: NextFunction) => {
  if (
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase()) &&
    !MAINTENANCE_BYPASS.some((re) => re.test(req.path)) &&
    (await getSharedMaintenanceState()).active
  ) {
    res.status(503).json({
      error:
        'El servidor está en mantenimiento. Puedes seguir navegando, pero las escrituras están deshabilitadas temporalmente.',
      maintenance: true,
    });
    return;
  }
  next();
});

import authRoutes from './routes/authRoutes';
import assetRoutes from './routes/assetRoutes';
import meterRoutes from './routes/meterRoutes';
import documentRoutes from './routes/documentRoutes';
import downtimeRoutes from './routes/downtimeRoutes';
import statsRoutes from './routes/statsRoutes';
import dailyReportRoutes from './routes/dailyReportRoutes';
import roleRoutes from './routes/roleRoutes';
import crewRoutes from './routes/crewRoutes';
import kitRoutes from './routes/kitRoutes';
import customFieldRoutes from './routes/customFieldRoutes';
import integrationRoutes from './routes/integrationRoutes';
import apiV1Routes from './routes/apiV1Routes';
import approvalRoutes from './routes/approvalRoutes';
import contractorRoutes from './routes/contractorRoutes';
import { ensureSystemRoles } from './controllers/roleController';
import workOrderRoutes from './routes/workOrderRoutes';
import woTemplateRoutes from './routes/woTemplateRoutes';
import kpiRoutes from './routes/kpiRoutes';
import permissionRoutes from './routes/permissionRoutes';
import userRoutes from './routes/userRoutes';
import zoneRoutes from './routes/zoneRoutes';
import inventoryRoutes from './routes/inventoryRoutes';
import inventoryCountRoutes from './routes/inventoryCountRoutes';
import maintenanceRoutes from './routes/maintenanceRoutes';
import purchaseOrderRoutes from './routes/purchaseOrderRoutes';
import rcaRoutes from './routes/rcaRoutes';
import devRoutes from './routes/devRoutes';
import homeRoutes from './routes/homeRoutes';
import publicRoutes from './routes/publicRoutes';
import brandingRoutes from './routes/brandingRoutes';
import checklistRoutes from './routes/checklistRoutes';
import settingsRoutes from './routes/settingsRoutes';
import notificationRoutes from './routes/notificationRoutes';
import requesterRoutes from './routes/requesterRoutes';
import rosterRoutes from './routes/rosterRoutes';
import performanceRoutes from './routes/performanceRoutes';
import categoryRoutes from './routes/categoryRoutes';
import workloadRoutes from './routes/workloadRoutes';
import searchRoutes from './routes/searchRoutes';
import systemRoutes from './routes/systemRoutes';
import securityRoutes from './routes/securityRoutes';
import auditRoutes from './routes/auditRoutes';
import versionRoutes from './routes/versionRoutes';
import updaterRoutes from './routes/updaterRoutes';
import { syncUpdateAudit } from './controllers/updaterController';
import notesRoutes from './routes/notesRoutes';
import chatRoutes from './routes/chatRoutes';
import aiRoutes from './routes/aiRoutes';
import { initCronJobs } from './utils/cronJobs';
import { loadDriveDbSettings } from './utils/googleDriveImport';
import { pingDatabase } from './utils/dbHealthCheck';

app.get('/api/health', async (_req: Request, res: Response) => {
  const dbOk = await pingDatabase();
  const db = dbOk ? 'ok' : 'error';
  const status = dbOk ? 'ok' : 'degraded';
  let version = 'unknown';
  try {
    version = JSON.parse(
      fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8')
    ).version;
  } catch {
    /* ignore */
  }
  res.status(dbOk ? 200 : 503).json({
    status,
    db,
    version,
    message: dbOk ? 'CMMS API is running' : 'CMMS API is up but database is unreachable',
  });
});

// Import and use routes here
app.use('/api/auth', authRoutes);
app.use('/api/assets', assetRoutes);
app.use('/api/meters', meterRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/downtimes', downtimeRoutes);
app.use('/api/stats', statsRoutes);
app.use('/api/reports/daily', dailyReportRoutes);
app.use('/api/home', homeRoutes);
app.use('/api/roles', roleRoutes);
app.use('/api/crews', crewRoutes);
app.use('/api/kits', kitRoutes);
app.use('/api/custom-fields', customFieldRoutes);
app.use('/api/integrations', integrationRoutes);
app.use('/api/v1', apiV1Routes);
app.use('/api/performance', performanceRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/workload', workloadRoutes);
app.use('/api/approvals', approvalRoutes);
app.use('/api/contractors', contractorRoutes);
app.use('/api/work-orders', workOrderRoutes);
app.use('/api/work-order-templates', woTemplateRoutes);
app.use('/api/kpis', kpiRoutes);
app.use('/api/permissions', permissionRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/branding', brandingRoutes);
app.use('/api/checklists', checklistRoutes);
app.use('/api/inventory-counts', inventoryCountRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/maintenance', maintenanceRoutes);
app.use('/api/purchase-orders', purchaseOrderRoutes);
app.use('/api/rca', rcaRoutes);
app.use('/api/dev', devRoutes);
app.use('/api/users', userRoutes);
app.use('/api/zones', zoneRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/requesters', requesterRoutes);
app.use('/api/roster', rosterRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/system', systemRoutes);
app.use('/api/security', securityRoutes);
app.use('/api/version', versionRoutes);
app.use('/api/updater', updaterRoutes);
app.use('/api/notes', notesRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/ai', aiRoutes);

// Ruta de API inexistente (o id mal formado, ver uuidParams): JSON 404 en lugar de la página
// HTML de Express, para que la app muestre «no encontrado» y no un error genérico.
app.use('/api', (req: Request, res: Response) => {
  res.status(404).json({ error: 'Recurso no encontrado' });
});

/** Errores de multer (tamaño / tipo) → 400 JSON legible */
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (!err) {
    next();
    return;
  }
  const msg = err instanceof Error ? err.message : String(err);
  const code =
    typeof err === 'object' && err && 'code' in err ? String((err as { code?: string }).code) : '';
  if (code === 'LIMIT_FILE_SIZE' || /file size|File too large/i.test(msg)) {
    res.status(400).json({ error: 'Archivo demasiado grande (máx. 12 MB para fotos de OT/portal).' });
    return;
  }
  if (/Solo se permiten imágenes|Solo se permiten imágenes o PDF|Tipo de archivo/i.test(msg) || code === 'LIMIT_UNEXPECTED_FILE') {
    res.status(400).json({ error: msg || 'Archivo no permitido' });
    return;
  }
  next(err);
});

/** Errores no capturados → JSON (respeta status 404 de express.static fallthrough:false). */
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    captureRequestException(err, req);
    next(err);
    return;
  }
  const status =
    typeof err === 'object' && err && 'status' in err
      ? Number((err as { status?: number }).status)
      : 0;
  if (status === 404) {
    res.status(404).json({ error: 'Archivo no encontrado' });
    return;
  }
  console.error('[GTZ] Unhandled error:', err);
  captureRequestException(err, req);
  res.status(500).json({ error: 'Error interno del servidor' });
});

process.on('unhandledRejection', (reason) => {
  console.error('[GTZ] unhandledRejection:', reason);
  captureProcessError('unhandled_rejection', reason);
});
process.on('uncaughtException', (error) => {
  console.error('[GTZ] uncaughtException:', error);
  captureProcessError('uncaught_exception', error);
});

// Producción: Express sirve el frontend ya compilado (frontend/dist) en el mismo
// puerto que la API, para no depender de un segundo proceso Vite en :5173.
// Se coloca DESPUÉS de las rutas /api para no interferir con ellas ni con /uploads.
const frontendDistPath = path.join(__dirname, '../../frontend/dist');
if (fs.existsSync(frontendDistPath)) {
  // index.html / sw.js sin cache largo: si no, el SW o el browser pueden
  // servir el shell viejo tras ./update.sh y el banner de versión no avanza.
  app.use(
    express.static(frontendDistPath, {
      setHeaders(res, filePath) {
        const base = path.basename(filePath);
        if (
          base === 'index.html' ||
          base === 'sw.js' ||
          base === 'registerSW.js' ||
          base === 'manifest.webmanifest' ||
          /^workbox-.+\.js$/i.test(base)
        ) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          res.setHeader('Pragma', 'no-cache');
        } else if (/\.[a-f0-9]{8,}\.(js|css)$/i.test(base)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    })
  );
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' || req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.sendFile(path.join(frontendDistPath, 'index.html'));
  });
  console.log('[GTZ] Sirviendo frontend/dist en este mismo puerto (modo producción de un solo proceso).');
} else {
  console.log('[GTZ] frontend/dist no encontrado; solo se sirve la API (usa "cd frontend && npm run dev" para la UI en desarrollo).');
}

// Initialize Cron Jobs
initCronJobs();

// Claves de Google Drive editables desde Opciones de Desarrollador (BD).
void loadDriveDbSettings();

// Roles configurables: asegura los 4 roles base y enlaza a los usuarios sin rol.
void ensureSystemRoles().catch((error) => console.error('[Roles] No se pudieron preparar los roles base:', error));

server.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});

// Actualización desde la app: al arrancar la versión nueva, pasa a la bitácora el resultado
// del intento (el agente del servidor no escribe en la base de datos).
setTimeout(() => void syncUpdateAudit(), 15_000).unref();

