import express, { Request, Response } from 'express';
import prisma from '../config/prisma';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import os from 'os';
import bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { runBackup, listBackups, runRestore, BACKUP_DIR, getBackupProgress, SAFE_BACKUP_FILE, verifyLatestBackup, getBackupHealth, getPrimaryDir, getMirrorDir, findBackupFile, getBackupSettings, saveBackupSettings } from '../utils/backupService';
import { normalizeBackupSettings, BackupSettingsError, scheduleToCron, describeSchedule, expectedGapHours, backupsKept, ALLOWED_EVERY_HOURS, type BackupSettings } from '../utils/backupSettings';
import { listBackupDrives, requiredMountFor, checkDestination, readMounts } from '../utils/backupDrives';
import { readBackupStatus } from '../utils/backupStatus';
import { scheduleAutomaticBackup, getNextBackupRun } from '../utils/backupMonitor';
import { CHECKLIST_TZ } from '../utils/checklistReminder';
import {
  previewOrphanUploads,
  cleanupOrphanUploads,
  emptyUploadsDirectory,
} from '../utils/uploadsCleanup';
import { authenticate, type AuthRequest } from '../middlewares/authMiddleware';
import { verifyDevPassword } from '../middlewares/devPassword';
import { processCsvImportFiles, CsvImportError } from '../utils/runCsvImport';
import { importInventoryTransactionsFile } from '../utils/inventoryCsvImport';
import { buildAnnualFileData } from '../utils/annualFile';
import { buildDataQualityReport, fixStockToLedger, fixItemPrice } from '../utils/dataQuality';
import { logImportAudit } from '../utils/importAuditLog';
import {
  fetchAllImportTabs,
  recordsToCsv,
  GoogleSheetsError,
} from '../utils/googleSheetsClient';
import {
  getDriveApiKey,
  getDriveItemsFolderId,
  getDriveWoFolderId,
  getDriveVendorsFolderId,
  setDriveDbSettings,
} from '../utils/googleDriveImport';
import { getImportProgress, setImportProgress, resetImportProgress, markImportCancelling } from '../utils/importProgress';
import {
  resolveImportTimeoutMs,
  startImportGuard,
  endImportGuard,
  requestImportCancel,
  isImportCancelled,
  throwIfCancelled,
  ImportCancelledError,
} from '../utils/importCancel';
import {
  enterMaintenance,
  exitMaintenance,
  tryStartImportJob,
  endImportJob,
  isImportJobActive,
} from '../utils/maintenance';
import { guardUuidParams } from '../middlewares/uuidParams';
const router = express.Router();
guardUuidParams(router);

// Sesión JWT obligatoria: la contraseña maestra NO usa 401 (el interceptor del front cerraría sesión).
router.use(authenticate);

/** Límite del zip de fotos (~171 MB típico; deja margen). CSV son pequeños. */
export const IMPORT_MAX_FILE_BYTES = 500 * 1024 * 1024;

/** Límite para restauración desde archivo: los tar de fotos reales pueden pasar de 1 GB. */
export const RESTORE_MAX_FILE_BYTES = 10 * 1024 * 1024 * 1024;

const importTmpDir = path.join(os.tmpdir(), 'fiix-csv-import');

const importStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      fs.mkdirSync(importTmpDir, { recursive: true });
      cb(null, importTmpDir);
    } catch (err) {
      cb(err as Error, importTmpDir);
    }
  },
  filename: (_req, file, cb) => {
    const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}-${safe}`);
  },
});

const uploadImport = multer({
  storage: importStorage,
  limits: { fileSize: IMPORT_MAX_FILE_BYTES, files: 25 },
});

function uploadImportFields(req: Request, res: Response, next: express.NextFunction): void {
  // .any() evita "Unexpected field" si el cliente envía zips nuevos (p. ej. workOrderImagesZip)
  // y el proceso aún no listaba ese nombre en .fields().
  uploadImport.any()(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          message: `El archivo es demasiado grande (máximo ${Math.round(IMPORT_MAX_FILE_BYTES / (1024 * 1024))} MB para el zip de fotos).`,
        });
        return;
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        res.status(400).json({
          message:
            'El servidor rechazó un archivo inesperado. Actualiza a v1.30.5+ (git pull / update.sh) e inténtalo de nuevo.',
        });
        return;
      }
      res.status(400).json({ message: `Error al subir archivos: ${err.message}` });
      return;
    }
    if (err) {
      const message = err instanceof Error ? err.message : 'Error al subir archivos.';
      res.status(400).json({ message });
      return;
    }

    const list = (Array.isArray(req.files) ? req.files : []) as Express.Multer.File[];
    const byField: { [fieldname: string]: Express.Multer.File[] } = {};
    for (const file of list) {
      if (!byField[file.fieldname]) byField[file.fieldname] = [];
      byField[file.fieldname].push(file);
    }
    req.files = byField;
    next();
  });
}

// Subida de respaldos para restaurar (fiix_*.sql.gz + uploads_*.tar.gz):
// límite propio de 10 GB porque los tar de fotos de producción superan 500 MB.
const restoreUpload = multer({
  storage: importStorage,
  limits: { fileSize: RESTORE_MAX_FILE_BYTES, files: 2 },
});

function uploadRestoreFields(req: Request, res: Response, next: express.NextFunction): void {
  restoreUpload.any()(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          success: false,
          message: `El archivo es demasiado grande (máximo ${Math.round(RESTORE_MAX_FILE_BYTES / (1024 * 1024 * 1024))} GB por archivo para restaurar). Si tu tar de fotos pesa más, restaura la base de datos por aquí y copia el tar a mano en la carpeta de respaldos del servidor.`,
        });
        return;
      }
      res.status(400).json({ success: false, message: `Error al subir archivos: ${err.message}` });
      return;
    }
    if (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : 'Error al subir archivos.',
      });
      return;
    }
    const list = (Array.isArray(req.files) ? req.files : []) as Express.Multer.File[];
    const byField: { [fieldname: string]: Express.Multer.File[] } = {};
    for (const file of list) {
      if (!byField[file.fieldname]) byField[file.fieldname] = [];
      byField[file.fieldname].push(file);
    }
    req.files = byField;
    next();
  });
}


function unlinkUploadedSafe(file?: Express.Multer.File): void {
  if (!file?.path) return;
  try {
    fs.unlinkSync(file.path);
  } catch {
    /* ignore */
  }
}


router.post('/verify', verifyDevPassword, (req: Request, res: Response) => {
  res.json({ success: true, message: 'Password is valid.' });
});

router.get('/settings', verifyDevPassword, async (req: Request, res: Response): Promise<void> => {
  try {
    let settings = await prisma.systemSettings.findFirst();
    if (!settings) {
      settings = await prisma.systemSettings.create({
        data: {
          email_enabled: false,
        },
      });
    }
    res.json({
      google_drive_api_key: settings.google_drive_api_key || '',
      google_drive_items_folder: settings.google_drive_items_folder || '',
      google_drive_vendors_folder: settings.google_drive_vendors_folder || '',
      google_drive_wo_folder: settings.google_drive_wo_folder || ''
    });
  } catch (error) {
    console.error('Error fetching dev settings:', error);
    res.status(500).json({ message: 'Error fetching settings' });
  }
});

router.post('/settings', verifyDevPassword, async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      google_drive_api_key,
      google_drive_items_folder,
      google_drive_vendors_folder,
      google_drive_wo_folder,
    } = req.body;
    let settings = await prisma.systemSettings.findFirst();

    const data = {
      google_drive_api_key: typeof google_drive_api_key === 'string' ? google_drive_api_key.trim() : undefined,
      google_drive_items_folder: typeof google_drive_items_folder === 'string' ? google_drive_items_folder.trim() : undefined,
      google_drive_vendors_folder: typeof google_drive_vendors_folder === 'string' ? google_drive_vendors_folder.trim() : undefined,
      google_drive_wo_folder: typeof google_drive_wo_folder === 'string' ? google_drive_wo_folder.trim() : undefined,
    };

    if (!settings) {
      settings = await prisma.systemSettings.create({
        data: {
          google_drive_api_key: data.google_drive_api_key,
          google_drive_items_folder: data.google_drive_items_folder,
          google_drive_vendors_folder: data.google_drive_vendors_folder,
          google_drive_wo_folder: data.google_drive_wo_folder,
        },
      });
    } else {
      settings = await prisma.systemSettings.update({
        where: { id: settings.id },
        data,
      });
    }

    // Refrescar el caché en memoria que usan las importaciones (sin reiniciar).
    setDriveDbSettings({
      apiKey: settings.google_drive_api_key ?? null,
      itemsFolder: settings.google_drive_items_folder ?? null,
      vendorsFolder: settings.google_drive_vendors_folder ?? null,
      woFolder: settings.google_drive_wo_folder ?? null,
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Error updating dev settings:', error);
    res.status(500).json({ message: 'Error updating settings' });
  }
});

// Cambia la contraseña maestra de Opciones de Desarrollador. Protegida por la
// contraseña ACTUAL (header x-dev-password, validada por verifyDevPassword);
// el body solo confirma cuál es esa contraseña actual para el registro/UX.
router.post('/change-password', verifyDevPassword, async (req: Request, res: Response): Promise<void> => {
  try {
    const { newPassword } = req.body as { currentPassword?: string; newPassword?: string };

    if (!newPassword || typeof newPassword !== 'string' || newPassword.trim().length < 6) {
      res.status(400).json({ message: 'La nueva contraseña debe tener al menos 6 caracteres.' });
      return;
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    let settings = await prisma.systemSettings.findFirst();

    if (!settings) {
      settings = await prisma.systemSettings.create({
        data: {
          email_enabled: false,
          dev_menu_password_hash: newHash,
        },
      });
    } else {
      settings = await prisma.systemSettings.update({
        where: { id: settings.id },
        data: { dev_menu_password_hash: newHash },
      });
    }

    // Best-effort: refleja también en backend/.env para servidores que aún lean DEV_MENU_PASSWORD.
    // La BD (hash) es la fuente de verdad; si esto falla no se interrumpe la operación.
    try {
      const envPath = path.join(__dirname, '../../.env');
      if (fs.existsSync(envPath)) {
        let content = fs.readFileSync(envPath, 'utf-8');
        const escaped = newPassword.replace(/"/g, '\\"');
        if (/^DEV_MENU_PASSWORD=.*$/m.test(content)) {
          content = content.replace(/^DEV_MENU_PASSWORD=.*$/m, `DEV_MENU_PASSWORD="${escaped}"`);
        } else {
          content += `${content.endsWith('\n') ? '' : '\n'}DEV_MENU_PASSWORD="${escaped}"\n`;
        }
        fs.writeFileSync(envPath, content, 'utf-8');
      }
    } catch (envError) {
      console.warn('[DEV] No se pudo actualizar backend/.env con la nueva contraseña (no crítico):', envError);
    }

    res.json({ success: true, message: 'Contraseña maestra actualizada con éxito.' });
  } catch (error: any) {
    console.error('Error changing dev password:', error);
    res.status(500).json({ message: 'Error al cambiar la contraseña.', error: error.message });
  }
});

// Respaldo manual (BD + uploads) disparado desde Opciones de Desarrollador.
router.post('/backup', verifyDevPassword, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await runBackup();
    res.json({ ...result, backupDir: getPrimaryDir(), progress: getBackupProgress() });
  } catch (error: any) {
    console.error('Error running manual backup:', error);
    res.status(500).json({ success: false, message: 'Error al generar el respaldo.', error: error.message });
  }
});

// Prueba de restauración a demanda: restaura el respaldo indicado (o el más reciente) en una
// base temporal, comprueba sus datos y la borra. No toca la base en uso.
router.post('/backups/verify', verifyDevPassword, async (req: Request, res: Response): Promise<void> => {
  try {
    const file = typeof req.body?.file === 'string' && req.body.file ? String(req.body.file) : undefined;
    if (file && !SAFE_BACKUP_FILE.test(file)) {
      res.status(400).json({ success: false, message: 'Nombre de respaldo inválido.' });
      return;
    }
    const result = await verifyLatestBackup(file);
    res.json({ ...result, health: getBackupHealth() });
  } catch (error: any) {
    console.error('Error verifying backup:', error);
    res.status(500).json({ success: false, message: error?.message || 'Error al probar la restauración.' });
  }
});

// Estado de respaldos (último, copia espejo, prueba de restauración).
router.get('/backups/health', verifyDevPassword, (_req: Request, res: Response): void => {
  res.json({ ...getBackupHealth(), backupDir: getPrimaryDir(), mirrorDir: getMirrorDir() || null });
});

// ---------------------------------------------------------------------------
// Configurar respaldos: frecuencia, disco/carpeta del respaldo automático y de la copia de seguridad.
// ---------------------------------------------------------------------------
function backupSettingsPayload(settings: BackupSettings = getBackupSettings()) {
  const status = readBackupStatus(BACKUP_DIR);
  const lastBytes = status.last_success_backup?.total_bytes ?? null;
  const next = getNextBackupRun();
  return {
    settings,
    home_dir: BACKUP_DIR,
    primary_dir: settings.primary.dir || BACKUP_DIR,
    mirror_dir: settings.mirror.enabled ? settings.mirror.dir : null,
    cron: scheduleToCron(settings.schedule),
    schedule_label: describeSchedule(settings.schedule),
    expected_gap_hours: expectedGapHours(settings.schedule),
    next_run: next ? next.toISOString() : null,
    timezone: CHECKLIST_TZ,
    allowed_every_hours: ALLOWED_EVERY_HOURS,
    last_backup_bytes: lastBytes,
    primary_kept: backupsKept(settings.schedule, settings.primary.keep_days),
    mirror_kept: backupsKept(settings.schedule, settings.mirror.keep_days),
    drives: listBackupDrives(BACKUP_DIR),
    /** En Docker, los discos externos del servidor se ven aquí (docker-compose monta /media y /mnt). */
    host_mounts_visible: fs.existsSync('/host/media') || fs.existsSync('/host/mnt'),
    in_docker: fs.existsSync('/.dockerenv'),
  };
}

router.get('/backups/settings', verifyDevPassword, (_req: Request, res: Response): void => {
  try {
    res.json(backupSettingsPayload());
  } catch (error: any) {
    console.error('Error reading backup settings:', error);
    res.status(500).json({ message: error?.message || 'No se pudo leer la configuración de respaldos.' });
  }
});

/** Prueba una carpeta antes de guardarla: disco montado, permisos de escritura y espacio libre. */
router.post('/backups/test-destination', verifyDevPassword, (req: Request, res: Response): void => {
  const dir = typeof req.body?.dir === 'string' ? req.body.dir.trim() : '';
  if (!dir || !path.isAbsolute(dir)) {
    res.status(400).json({ ok: false, message: 'Indica una carpeta con ruta completa (p. ej. /host/media/respaldo/gtz-respaldos).' });
    return;
  }
  const mounts = readMounts();
  const resolved = path.resolve(dir);
  const result = checkDestination(resolved, { homeDir: BACKUP_DIR, mountPoint: requiredMountFor(resolved, BACKUP_DIR, mounts), mounts });
  res.json({ ...result, required_mount: requiredMountFor(resolved, BACKUP_DIR, mounts) });
});

router.put('/backups/settings', verifyDevPassword, (req: Request, res: Response): void => {
  try {
    const current = getBackupSettings();
    const next = normalizeBackupSettings(req.body?.settings ?? req.body, current);
    const mounts = readMounts();
    const drives = listBackupDrives(BACKUP_DIR, mounts);
    const labelFor = (mp: string | null) => (mp ? drives.find((d) => d.mount_point === mp)?.label ?? mp : null);

    // Disco del que depende cada carpeta (se exige montado antes de cada respaldo) y prueba de escritura.
    const primaryDir = next.primary.dir || BACKUP_DIR;
    next.primary.mount_point = next.primary.dir ? requiredMountFor(primaryDir, BACKUP_DIR, mounts) : null;
    next.primary.label = labelFor(next.primary.mount_point);
    const primaryCheck = checkDestination(primaryDir, { homeDir: BACKUP_DIR, mountPoint: next.primary.mount_point, label: next.primary.label, mounts });
    if (!primaryCheck.ok) {
      res.status(400).json({ message: `Respaldo automático: ${primaryCheck.message}` });
      return;
    }
    if (next.mirror.enabled && next.mirror.dir) {
      if (path.resolve(next.mirror.dir) === path.resolve(primaryDir)) {
        res.status(400).json({ message: 'La copia de seguridad no puede ir en la misma carpeta que el respaldo automático.' });
        return;
      }
      next.mirror.mount_point = requiredMountFor(next.mirror.dir, BACKUP_DIR, mounts);
      next.mirror.label = labelFor(next.mirror.mount_point);
      const mirrorCheck = checkDestination(next.mirror.dir, { homeDir: BACKUP_DIR, mountPoint: next.mirror.mount_point, label: next.mirror.label, mounts });
      if (!mirrorCheck.ok) {
        res.status(400).json({ message: `Copia de seguridad: ${mirrorCheck.message}` });
        return;
      }
    }
    next.updated_at = new Date().toISOString();
    next.updated_by = (req as AuthRequest).user?.userId ?? null;
    saveBackupSettings(next);
    const scheduled = scheduleAutomaticBackup();
    console.log(`[Backup] Configuración guardada: ${scheduled.label}; respaldo en ${primaryDir}; copia ${next.mirror.enabled ? next.mirror.dir : 'desactivada'}`);
    res.json({ ...backupSettingsPayload(next), message: 'Configuración de respaldos guardada.' });
  } catch (error: any) {
    if (error instanceof BackupSettingsError) {
      res.status(400).json({ message: error.message });
      return;
    }
    console.error('Error saving backup settings:', error);
    res.status(500).json({ message: error?.message || 'No se pudo guardar la configuración de respaldos.' });
  }
});

// Progreso del respaldo en curso (para barra en Opciones de Desarrollador).
router.get('/backup/progress', verifyDevPassword, (_req: Request, res: Response): void => {
  res.json(getBackupProgress());
});

// Lista respaldos recientes en BACKUP_DIR (fiix_*.sql.gz).
router.get('/backups', verifyDevPassword, async (_req: Request, res: Response): Promise<void> => {
  try {
    const backups = listBackups();
    // Siempre devolver la ruta real (configurada en «Configurar respaldos» o BACKUP_DIR).
    res.json({ backups, backupDir: getPrimaryDir() });
  } catch (error: any) {
    console.error('Error listing backups:', error);
    res.status(500).json({ message: 'Error al listar respaldos.', error: error.message });
  }
});

// Restaura un fiix_*.sql.gz (+ uploads opcional). Destructivo: requiere confirmación en el cliente.
router.post('/restore', verifyDevPassword, async (req: Request, res: Response): Promise<void> => {
  try {
    const { file, restoreUploads = true, confirm } = req.body || {};
    if (!file || typeof file !== 'string') {
      res.status(400).json({ success: false, message: 'Indica el archivo a restaurar (file: fiix_….sql.gz).' });
      return;
    }
    if (confirm !== 'RESTAURAR' && confirm !== true) {
      res.status(400).json({
        success: false,
        message: 'Confirmación requerida. Envía confirm: "RESTAURAR" (esto borra los datos actuales).',
      });
      return;
    }
    // La BD se vacía/recrea durante unos segundos: modo mantenimiento evita
    // errores en los demás usuarios y les muestra el banner «Restaurando…».
    if (isImportJobActive()) {
      res.status(409).json({ message: 'Hay una importación en curso. Espera a que termine antes de restaurar.' });
      return;
    }
    enterMaintenance('Restaurando respaldo. Modo solo lectura.');
    let result;
    try {
      result = await runRestore(file, Boolean(restoreUploads));
    } finally {
      exitMaintenance();
    }
    if (!result.success) {
      res.status(500).json(result);
      return;
    }
    res.json(result);
  } catch (error: any) {
    console.error('Error restoring backup:', error);
    res.status(500).json({ success: false, message: 'Error al restaurar el respaldo.', error: error.message });
  }
});

// Descarga un archivo de respaldo (fiix_*.sql.gz o uploads_*.tar.gz) desde BACKUP_DIR.
// Vía contraseña maestra en header (para clientes HTTP que puedan enviar x-dev-password).
router.get('/backups/download/:file', verifyDevPassword, (req: Request, res: Response): void => {
  const base = path.basename(String(req.params.file || ''));
  if (!SAFE_BACKUP_FILE.test(base)) {
    res.status(400).json({ message: 'Nombre de archivo inválido.' });
    return;
  }
  const filePath = findBackupFile(base);
  if (!filePath) {
    res.status(404).json({ message: 'No se encontró el archivo en la carpeta de respaldos.' });
    return;
  }
  res.setHeader('Content-Type', 'application/gzip');
  res.setHeader('Content-Disposition', `attachment; filename="${base}"`);
  res.sendFile(filePath, (err) => {
    if (err) {
      console.error('Error enviando respaldo para descarga:', err);
    }
  });
});

// Tokens de descarga de un solo uso (para descargas nativas del navegador,
// que no pueden enviar el header x-dev-password). Vida corta y ligados a un archivo.
const downloadTokens = new Map<string, { file: string; expires: number }>();
const DOWNLOAD_TOKEN_TTL_MS = 5 * 60 * 1000;

/** Emite un token de descarga de un solo uso para un archivo de respaldo. */
router.post('/backups/download-token', verifyDevPassword, (req: Request, res: Response): void => {
  const base = path.basename(String(req.body?.file || ''));
  if (!SAFE_BACKUP_FILE.test(base)) {
    res.status(400).json({ message: 'Nombre de archivo inválido.' });
    return;
  }
  const filePath = findBackupFile(base);
  if (!filePath) {
    res.status(404).json({ message: 'No se encontró el archivo en la carpeta de respaldos.' });
    return;
  }
  const token = randomUUID();
  downloadTokens.set(token, { file: base, expires: Date.now() + DOWNLOAD_TOKEN_TTL_MS });
  // Limpieza oportunista de tokens vencidos.
  for (const [k, v] of downloadTokens) {
    if (Date.now() > v.expires) downloadTokens.delete(k);
  }
  res.json({ token, expiresInSec: Math.round(DOWNLOAD_TOKEN_TTL_MS / 1000) });
});

/**
 * Descarga nativa (stream) con token de un solo uso + sesión JWT por query.
 * El navegador gestiona el progreso y escribe a disco (archivos de GB sin abortar).
 */
router.get('/backups/download-native/:file', async (req: Request, res: Response): Promise<void> => {
  const base = path.basename(String(req.params.file || ''));
  const token = String(req.query.token || '');
  if (!SAFE_BACKUP_FILE.test(base)) {
    res.status(400).json({ message: 'Nombre de archivo inválido.' });
    return;
  }
  const entry = downloadTokens.get(token);
  if (!entry || entry.file !== base || Date.now() > entry.expires) {
    res.status(403).json({ message: 'Token de descarga inválido o vencido. Vuelve a solicitarlo.' });
    return;
  }
  downloadTokens.delete(token); // un solo uso
  const filePath = findBackupFile(base);
  if (!filePath) {
    res.status(404).json({ message: 'No se encontró el archivo en la carpeta de respaldos.' });
    return;
  }
  res.setHeader('Content-Type', 'application/gzip');
  res.setHeader('Content-Disposition', `attachment; filename="${base}"`);
  res.sendFile(filePath, (err) => {
    if (err) {
      console.error('Error enviando respaldo (descarga nativa):', err);
    }
  });
});

// Restaura desde un archivo subido (fiix_*.sql.gz + opcional uploads_*.tar.gz).
// Destructivo: requiere confirmación explícita. Para migrar entre entornos.
router.post(
  '/restore-upload',
  verifyDevPassword,
  uploadRestoreFields,
  async (req: Request, res: Response): Promise<void> => {
    const filesMap = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
    const sqlFile = filesMap?.backupFile?.[0];
    const uploadsFile = filesMap?.uploadsFile?.[0];
    const cleanupTemps = () => {
      unlinkUploadedSafe(sqlFile);
      unlinkUploadedSafe(uploadsFile);
    };
    try {
      const confirm = String((req.body as any)?.confirm || '');
      if (confirm !== 'RESTAURAR') {
        res.status(400).json({
          success: false,
          message: 'Confirmación requerida. Envía confirm: "RESTAURAR" (esto borra los datos actuales).',
        });
        return;
      }
      if (!sqlFile) {
        res.status(400).json({
          success: false,
          message: 'Selecciona el archivo de respaldo fiix_….sql.gz para restaurar.',
        });
        return;
      }

      let base = path.basename(sqlFile.originalname || '');
      base = base.replace(/[^a-zA-Z0-9._-]/g, '_');
      if (!/^fiix_\d{8}_\d{4}\.sql\.gz$/.test(base)) {
        res.status(400).json({
          success: false,
          message: 'El respaldo debe llamarse fiix_AAAAMMDD_HHMM.sql.gz (como lo genera la app).',
        });
        return;
      }

      const stamp = base.replace(/^fiix_/, '').replace(/\.sql\.gz$/, '');
      fs.mkdirSync(BACKUP_DIR, { recursive: true });
      fs.copyFileSync(sqlFile.path, path.join(BACKUP_DIR, base));
      let uploadsStaged = false;
      if (uploadsFile) {
        const uploadsBase = `uploads_${stamp}.tar.gz`;
        fs.copyFileSync(uploadsFile.path, path.join(BACKUP_DIR, uploadsBase));
        uploadsStaged = true;
      }

      // Mismo tratamiento que /restore: mantenimiento durante el vaciado/recreado de la BD.
      if (isImportJobActive()) {
      res.status(409).json({ message: 'Hay una importación en curso. Espera a que termine antes de restaurar.' });
      return;
    }
    enterMaintenance('Restaurando respaldo. Modo solo lectura.');
      let result;
      try {
        result = await runRestore(base, uploadsStaged);
      } finally {
        exitMaintenance();
      }
      if (!result.success) {
        res.status(500).json(result);
        return;
      }
      res.json(result);
    } catch (error: any) {
      console.error('Error restoring uploaded backup:', error);
      res.status(500).json({
        success: false,
        message: 'Error al restaurar el respaldo subido.',
        error: error.message,
      });
    } finally {
      cleanupTemps();
    }
  }
);

router.post('/delete', verifyDevPassword, async (req: Request, res: Response) => {
  try {
    // Por defecto true (UI envía deleteUploads: true). false solo si se pide explícitamente.
    const deleteUploads = req.body?.deleteUploads !== false;

    const tablenames = await prisma.$queryRaw<Array<{ tablename: string }>>`SELECT tablename FROM pg_tables WHERE schemaname='public'`;
    
    // Explicitly delete checklist records just in case
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE "DailyChecklist" CASCADE;`);
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE "DailyChecklistRow" CASCADE;`);

    for (const { tablename } of tablenames) {
      if (tablename !== '_prisma_migrations' && tablename !== 'ChecklistActivity') {
        await prisma.$executeRawUnsafe(`TRUNCATE TABLE "${tablename}" CASCADE;`);
      }
    }

    // Inyectar usuario administrador por defecto para evitar perder acceso
    // Credenciales alineadas con seed y hint de Login.tsx
    const defaultPassword = await bcrypt.hash('password123', 10);
    await prisma.user.create({
      data: {
        name: 'Administrador',
        email: 'admin@fiix.com',
        password_hash: defaultPassword,
        role: 'ADMINISTRADOR',
        is_active: true,
        must_change_password: true,
      }
    });

    let uploadsResult: { deletedCount: number; freedBytes: number; errors?: string[] } | undefined;
    if (deleteUploads) {
      uploadsResult = await emptyUploadsDirectory();
    }

    res.json({
      success: true,
      message: deleteUploads
        ? 'Base de datos vaciada y carpeta uploads limpiada.'
        : 'Database data has been deleted completely.',
      deleteUploads,
      uploads: uploadsResult,
    });
  } catch (error: any) {
    res.status(500).json({ message: 'Failed to delete database data.', error: error.message });
  }
});

// Vista previa de fotos/archivos en uploads/ no referenciados por la BD.
router.post('/orphan-uploads/preview', verifyDevPassword, async (_req: Request, res: Response): Promise<void> => {
  try {
    const preview = await previewOrphanUploads(prisma);
    res.json(preview);
  } catch (error: any) {
    console.error('Error previewing orphan uploads:', error);
    res.status(500).json({ message: 'Error al escanear fotos huérfanas.', error: error.message });
  }
});

// Elimina archivos en uploads/ que no están referenciados en la BD. Requiere confirm: "LIMPIAR".
router.post('/orphan-uploads/cleanup', verifyDevPassword, async (req: Request, res: Response): Promise<void> => {
  try {
    const { confirm } = req.body || {};
    if (confirm !== 'LIMPIAR') {
      res.status(400).json({
        message: 'Confirmación requerida. Envía confirm: "LIMPIAR".',
      });
      return;
    }
    const result = await cleanupOrphanUploads(prisma);
    res.json(result);
  } catch (error: any) {
    console.error('Error cleaning orphan uploads:', error);
    res.status(500).json({ message: 'Error al limpiar fotos huérfanas.', error: error.message });
  }
});

router.post(
  '/import-csv',
  verifyDevPassword,
  uploadImportFields,
  async (req: Request, res: Response): Promise<void> => {
  const filesMap = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
  const csvFieldFiles = filesMap?.csvFiles || [];
  // Zips pueden venir en csvFiles (compat) o en campos dedicados.
  const files = csvFieldFiles.filter((f) => !/\.zip$/i.test(f.originalname || ''));
  const zipFile = filesMap?.itemImagesZip?.[0];
  const vendorZipFile =
    filesMap?.vendorImagesZip?.[0] ||
    csvFieldFiles.find((f) => {
      const n = f.originalname || '';
      return /\.zip$/i.test(n) && /vendors?_?images/i.test(n);
    });
  const woZipFile =
    filesMap?.workOrderImagesZip?.[0] ||
    csvFieldFiles.find((f) => {
      const n = f.originalname || '';
      if (!/\.zip$/i.test(n)) return false;
      if (/items?_?images/i.test(n)) return false;
      if (/vendors?_?images/i.test(n)) return false;
      return true;
    });
  const uploadedTemps = [
    ...csvFieldFiles,
    ...(zipFile ? [zipFile] : []),
    ...(filesMap?.vendorImagesZip || []),
    ...(filesMap?.workOrderImagesZip || []),
  ];

  if (!await tryStartImportJob('Importación de datos en curso. Modo solo lectura.')) {
    res.status(409).json({
      message: 'Ya hay una importación en curso. Espera a que termine e inténtalo de nuevo.',
    });
    for (const f of uploadedTemps) unlinkUploadedSafe(f);
    return;
  }

  try {
    const signal = startImportGuard(await resolveImportTimeoutMs());
    const useGoogleDrive =
      String((req.body as any)?.useGoogleDrive || '').toLowerCase() === 'true' ||
      String((req.body as any)?.useGoogleDrive || '') === '1';
    const skipAssets =
      String((req.body as any)?.skipAssets || '').toLowerCase() === 'true' ||
      String((req.body as any)?.skipAssets || '') === '1';
    const authReq = req as AuthRequest;
    const results = await processCsvImportFiles(files, {
      zipFile,
      vendorZipFile,
      woZipFile,
      useGoogleDrive,
      skipAssets,
      signal,
    });
    await logImportAudit({
      source: 'csv',
      userId: authReq.user?.userId,
      results,
      useGoogleDrive,
      scopeHint: woZipFile || files.some((f) => /Solicitudes/i.test(f.originalname || ''))
        ? 'orders_or_mixed'
        : 'inventory',
    });
    res.json({ success: true, message: 'Archivos CSV importados con éxito.', results });
  } catch (error: any) {
    const authReq = req as AuthRequest;
    // Cancelación pedida desde la UI: no es un fallo, se responde 200 para que el
    // cliente muestre "cancelada" sin un error rojo.
    if (isImportCancelled(error)) {
      await logImportAudit({
        source: 'csv',
        userId: authReq.user?.userId,
        errorMessage: error.message,
        useGoogleDrive:
          String((req.body as any)?.useGoogleDrive || '').toLowerCase() === 'true' ||
          String((req.body as any)?.useGoogleDrive || '') === '1',
      });
      res.json({
        success: false,
        cancelled: true,
        message:
          error.reason === 'timeout'
            ? error.message
            : 'Importación cancelada. Los datos ya confirmados se conservan y puedes reimportar cuando quieras.',
      });
      return;
    }
    await logImportAudit({
      source: 'csv',
      userId: authReq.user?.userId,
      errorMessage: error?.message || String(error),
      useGoogleDrive:
        String((req.body as any)?.useGoogleDrive || '').toLowerCase() === 'true' ||
        String((req.body as any)?.useGoogleDrive || '') === '1',
    });
    if (error instanceof CsvImportError) {
      res.status(error.status).json({ message: error.message });
      return;
    }
    console.error('CSV Import error:', error);
    res.status(500).json({ message: 'Error procesando archivos CSV.', error: error.message });
  } finally {
    await endImportJob();
    endImportGuard();
    // El flujo CSV no usa el sondeo de progreso; se limpia para no dejar
    // "Cancelando importación…" colgado si el usuario canceló.
    resetImportProgress();
    for (const f of uploadedTemps) {
      unlinkUploadedSafe(f);
    }
  }
});

/** Vista previa SIN aplicar: qué haría el import del CSV de movimientos (crea/omite/ignora). */
router.post(
  '/import-csv-preview',
  verifyDevPassword,
  uploadImportFields,
  async (req: Request, res: Response): Promise<void> => {
    const filesMap = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
    const csvFiles = (filesMap?.csvFiles || []).filter((f) => !/\.zip$/i.test(f.originalname || ''));
    const uploadedTemps = csvFiles.slice();

    try {
      const invFile = csvFiles.find((f) => (f.originalname || '').includes('Inventory'));
      if (!invFile) {
        res.status(400).json({
          message:
            'Para la vista previa selecciona el CSV de movimientos (Items - Inventory.csv). No se aplicó nada.',
        });
        return;
      }
      const details = await importInventoryTransactionsFile(invFile, { dryRun: true });
      res.json({
        success: true,
        dryRun: true,
        filename: invFile.originalname,
        inventory: details,
        note:
          'Vista previa de MOVIMIENTOS únicamente (no se aplicó nada). Los demás CSV usan upsert y no borran historial.',
      });
    } catch (error: any) {
      console.error('CSV import preview error:', error);
      res.status(400).json({ message: error?.message || 'No se pudo calcular la vista previa.' });
    } finally {
      for (const f of uploadedTemps) {
        unlinkUploadedSafe(f);
      }
    }
  }
);

/** Expediente anual (solo lectura): órdenes + consumos + fotos del año en hora de planta. */
router.get('/annual-file', verifyDevPassword, async (req: Request, res: Response): Promise<void> => {
  try {
    const rawYear = Number(req.query.year);
    const year = Number.isInteger(rawYear) && rawYear >= 2000 && rawYear <= 2100 ? rawYear : new Date().getFullYear();
    const data = await buildAnnualFileData(year);
    res.json({ success: true, data });
  } catch (error: any) {
    console.error('Error generando expediente anual:', error);
    res.status(500).json({ message: error?.message || 'No se pudo generar el expediente anual.' });
  }
});

/** Corrección del centro de calidad: alinear stock con el saldo de movimientos (auditado). */
router.post('/data-quality/fix-stock', verifyDevPassword, async (req: Request, res: Response): Promise<void> => {
  try {
    const itemId = String((req.body as any)?.item_id || '');
    const reason = (req.body as any)?.reason ?? null;
    if (!itemId) {
      res.status(400).json({ message: 'Falta item_id' });
      return;
    }
    const actor = (req as AuthRequest).user;
    const result = await fixStockToLedger(itemId, {
      reason,
      actorId: actor?.userId ?? null,
    });
    res.json({ success: true, result });
  } catch (error: any) {
    console.error('Error corrigiendo stock:', error);
    res.status(error?.message === 'ITEM_NOT_FOUND' ? 404 : 400).json({
      message: error?.message || 'No se pudo corregir el stock.',
    });
  }
});

/** Corrección del centro de calidad: asignar precio a un repuesto (auditado). */
router.post('/data-quality/fix-price', verifyDevPassword, async (req: Request, res: Response): Promise<void> => {
  try {
    const itemId = String((req.body as any)?.item_id || '');
    const price = Number((req.body as any)?.purchase_cost);
    const reason = (req.body as any)?.reason ?? null;
    if (!itemId) {
      res.status(400).json({ message: 'Falta item_id' });
      return;
    }
    const actor = (req as AuthRequest).user;
    const result = await fixItemPrice(itemId, price, {
      reason,
      actorId: actor?.userId ?? null,
    });
    res.json({ success: true, result });
  } catch (error: any) {
    console.error('Error corrigiendo precio:', error);
    res.status(error?.message === 'ITEM_NOT_FOUND' ? 404 : 400).json({
      message: error?.message || 'No se pudo corregir el precio.',
    });
  }
});

/** Centro de calidad de datos (solo lectura): inventario, precios, fotos y tiempos. */
router.get('/data-quality', verifyDevPassword, async (_req: Request, res: Response): Promise<void> => {
  try {
    const report = await buildDataQualityReport();
    res.json({ success: true, report });
  } catch (error: any) {
    console.error('Error generando reporte de calidad:', error);
    res.status(500).json({ message: error?.message || 'No se pudo generar el reporte de calidad.' });
  }
});

/** Importa las 7 pestañas mapeadas desde Google Sheets (mismo motor que CSV). */
/**
 * Ejecuta la importación de Google Sheets (+ Drive) en SEGUNDO PLANO.
 * El POST responde de inmediato y el cliente sondea GET /import-progress,
 * para no chocar con el timeout de 100 s de Cloudflare (524) en importaciones largas.
 */
async function runSheetsImportJob(opts: {
  userId: string | null;
  useGoogleDrive: boolean;
  skipAssets: boolean;
  signal: AbortSignal;
}): Promise<void> {
  const tempPaths: string[] = [];
  try {
    resetImportProgress();
    setImportProgress('sheets', 5, 'Leyendo pestañas de Google Sheets…');
    throwIfCancelled(opts.signal);
    fs.mkdirSync(importTmpDir, { recursive: true });
    const tabs = await fetchAllImportTabs();
    throwIfCancelled(opts.signal);
    const nonEmpty = tabs.filter((t) => t.records.length > 0);
    if (nonEmpty.length === 0) {
      setImportProgress('error', 0, 'Hojas vacías o sin filas', { active: false, finishedAt: new Date().toISOString() });
      await logImportAudit({
        source: 'sheets',
        userId: opts.userId,
        errorMessage: 'Hojas vacías o sin filas',
        useGoogleDrive: opts.useGoogleDrive,
      });
      return;
    }
    setImportProgress('sheets', 15, `Sheets leídos (${nonEmpty.length} pestañas). Preparando import…`);
    const files = nonEmpty.map((tab) => {
      const csv = recordsToCsv(tab.records);
      const originalname = `Items - ${tab.filenameToken}.csv`;
      const tempPath = path.join(
        importTmpDir,
        `sheets-${Date.now()}-${Math.round(Math.random() * 1e9)}-${tab.filenameToken.replace(/\s+/g, '_')}.csv`
      );
      fs.writeFileSync(tempPath, csv, 'utf8');
      tempPaths.push(tempPath);
      return { originalname, path: tempPath };
    });

    const results = await processCsvImportFiles(files, {
      includeLocalPhotoFolders: true,
      useGoogleDrive: opts.useGoogleDrive,
      skipAssets: opts.skipAssets,
      signal: opts.signal,
    });

    const sheetsMeta = tabs.map((t) => ({
      sheetTitle: t.sheetTitle,
      rows: t.records.length,
    }));
    await logImportAudit({
      source: 'sheets',
      userId: opts.userId,
      results,
      useGoogleDrive: opts.useGoogleDrive,
      sheets: sheetsMeta,
    });

    setImportProgress('done', 100, 'Importación terminada', {
      active: false,
      result: results,
      finishedAt: new Date().toISOString(),
    });
  } catch (error: any) {
    const cancelled = isImportCancelled(error);
    const msg = String(error?.message || error);
    setImportProgress('error', 0, msg || 'Error en importación', {
      active: false,
      finishedAt: new Date().toISOString(),
    });
    await logImportAudit({
      source: 'sheets',
      userId: opts.userId,
      errorMessage: msg,
      useGoogleDrive: opts.useGoogleDrive,
    });
    if (cancelled) {
      console.log(`[Import] Sheets detenida (${(error as ImportCancelledError).reason}): ${msg}`);
    } else {
      console.error('Sheets import error:', error);
    }
  } finally {
    await endImportJob();
    endImportGuard();
    for (const p of tempPaths) {
      try {
        fs.unlinkSync(p);
      } catch {
        /* ignore */
      }
    }
  }
}

router.post('/import-sheets', verifyDevPassword, async (req: Request, res: Response): Promise<void> => {
  if (!(await tryStartImportJob('Importación de datos en curso. Modo solo lectura.'))) {
    res.status(409).json({ message: 'Ya hay una importación en curso. Espera a que termine e inténtalo de nuevo.' });
    return;
  }
  const authReq = req as AuthRequest;
  const useGoogleDrive =
    String((req.body as any)?.useGoogleDrive || '').toLowerCase() === 'true' ||
    String((req.body as any)?.useGoogleDrive || '') === '1' ||
    ((req.body as any)?.useGoogleDrive === undefined && Boolean(getDriveApiKey()));
  const skipAssets =
    String((req.body as any)?.skipAssets || '').toLowerCase() === 'true' ||
    String((req.body as any)?.skipAssets || '') === '1';

  // Trabajo en segundo plano: el cliente sondea GET /import-progress hasta done/error.
  const signal = startImportGuard(await resolveImportTimeoutMs());
  void runSheetsImportJob({ userId: authReq.user?.userId ?? null, useGoogleDrive, skipAssets, signal });
  res.json({ started: true, message: 'Importación iniciada en segundo plano.' });
});

/** Progreso de import CSV/Sheets/Drive (poll mientras corre el POST). */
router.get('/import-progress', verifyDevPassword, async (_req: Request, res: Response): Promise<void> => {
  const timeout = await resolveImportTimeoutMs();
  res.json({ ...getImportProgress(), timeout_ms: timeout });
});

/**
 * Cancela la importación en curso (CSV o Sheets/Drive).
 * El motor se detiene en el siguiente punto seguro: entre archivos o entre etapas.
 * La transacción de datos se revierte completa, así que no quedan datos a medias.
 */
router.post('/import-cancel', verifyDevPassword, (_req: Request, res: Response): void => {
  if (!isImportJobActive()) {
    res.status(409).json({ message: 'No hay ninguna importación en curso.' });
    return;
  }
  if (!requestImportCancel()) {
    res.status(409).json({ message: 'La importación ya se está cancelando.' });
    return;
  }
  markImportCancelling();
  res.status(202).json({
    cancelling: true,
    message: 'Cancelación solicitada. La importación se detendrá en el siguiente punto seguro.',
  });
});

/** Estado de Google Drive (nunca expone la API key). */
router.get('/google-drive-status', (_req: AuthRequest, res: Response) => {
  res.json({
    configured: Boolean(getDriveApiKey()),
    itemsFolderConfigured: Boolean(getDriveItemsFolderId()),
    vendorsFolderConfigured: Boolean(getDriveVendorsFolderId()),
    woFolderConfigured: Boolean(getDriveWoFolderId()),
  });
});

export default router;