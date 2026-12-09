import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import prisma from '../config/prisma';
import { authenticate, requirePermission } from '../middlewares/authMiddleware';
import { createRateLimiter } from '../middlewares/rateLimit';

/**
 * Marca de la EMPRESA que usa esta instalación (nombre + logo). Manvik es la marca del producto;
 * el logo de la empresa se muestra en el inicio de sesión, el menú, reportes y etiquetas QR.
 *
 * - GET  /api/branding        público (el inicio de sesión lo necesita antes de entrar)
 * - GET  /api/branding/logo   público: la imagen del logo
 * - PUT  /api/branding        Administrador: nombre de la empresa
 * - POST /api/branding/logo   Administrador: subir logo (PNG, JPG o WebP; máx. 2 MB)
 * - DELETE /api/branding/logo Administrador: quitar logo
 */
const router = Router();

export const BRANDING_DIR = path.join(__dirname, '../../uploads/branding');
const LOGO_MIME: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
export const MAX_COMPANY_NAME = 80;
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

const publicLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 240,
  message: 'Demasiadas consultas. Espera un momento.',
});

const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_LOGO_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (LOGO_MIME[file.mimetype.toLowerCase()]) cb(null, true);
    else cb(new Error('El logo debe ser una imagen PNG, JPG o WebP.'));
  },
});

async function readBranding() {
  const s = await prisma.systemSettings.findFirst({
    select: { id: true, company_name: true, company_logo_file: true, updated_at: true },
  });
  const file = s?.company_logo_file ? path.basename(s.company_logo_file) : null;
  const exists = file ? fs.existsSync(path.join(BRANDING_DIR, file)) : false;
  return { settingsId: s?.id ?? null, name: s?.company_name?.trim() || null, file: exists ? file : null };
}

async function ensureSettingsId(): Promise<string> {
  const s = await prisma.systemSettings.findFirst({ select: { id: true } });
  if (s) return s.id;
  return (await prisma.systemSettings.create({ data: {}, select: { id: true } })).id;
}

function publicPayload(b: { name: string | null; file: string | null }) {
  return {
    company_name: b.name,
    // El nombre del archivo cambia con cada logo nuevo: sirve como marca de versión para la caché.
    logo_url: b.file ? `/api/branding/logo?v=${encodeURIComponent(b.file)}` : null,
  };
}

router.get('/', publicLimiter, async (_req: Request, res: Response) => {
  try {
    res.set('Cache-Control', 'no-cache');
    res.json(publicPayload(await readBranding()));
  } catch (error) {
    console.error('Error leyendo la marca de la empresa:', error);
    res.status(500).json({ message: 'No se pudo leer la marca de la empresa.' });
  }
});

router.get('/logo', publicLimiter, async (_req: Request, res: Response) => {
  try {
    const b = await readBranding();
    if (!b.file) {
      res.status(404).json({ message: 'Sin logo de empresa.' });
      return;
    }
    res.set('Cache-Control', 'public, max-age=86400');
    res.set('X-Content-Type-Options', 'nosniff');
    res.sendFile(path.join(BRANDING_DIR, b.file));
  } catch (error) {
    console.error('Error sirviendo el logo de la empresa:', error);
    res.status(500).json({ message: 'No se pudo leer el logo.' });
  }
});

router.put('/', authenticate, requirePermission('MANAGE_SETTINGS'), async (req: Request, res: Response) => {
  try {
    const raw = typeof req.body?.company_name === 'string' ? req.body.company_name : '';
    const name = raw.replace(/\s+/g, ' ').trim();
    if (name.length > MAX_COMPANY_NAME) {
      res.status(400).json({ message: `El nombre de la empresa admite hasta ${MAX_COMPANY_NAME} caracteres.` });
      return;
    }
    const id = await ensureSettingsId();
    await prisma.systemSettings.update({ where: { id }, data: { company_name: name || null } });
    res.json(publicPayload(await readBranding()));
  } catch (error) {
    console.error('Error guardando el nombre de la empresa:', error);
    res.status(500).json({ message: 'No se pudo guardar el nombre de la empresa.' });
  }
});

router.post(
  '/logo',
  authenticate,
  requirePermission('MANAGE_SETTINGS'),
  (req: Request, res: Response, next) => {
    logoUpload.single('logo')(req, res, (err: unknown) => {
      if (!err) return next();
      const msg =
        err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE'
          ? 'El logo no puede pasar de 2 MB.'
          : err instanceof Error
            ? err.message
            : 'No se pudo recibir el logo.';
      res.status(400).json({ message: msg });
    });
  },
  async (req: Request, res: Response) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ message: 'Elige una imagen para el logo.' });
        return;
      }
      const ext = LOGO_MIME[file.mimetype.toLowerCase()];
      fs.mkdirSync(BRANDING_DIR, { recursive: true });
      const name = `logo-${Date.now()}${ext}`;
      fs.writeFileSync(path.join(BRANDING_DIR, name), file.buffer);
      const before = await readBranding();
      const id = await ensureSettingsId();
      await prisma.systemSettings.update({ where: { id }, data: { company_logo_file: name } });
      if (before.file && before.file !== name) fs.rmSync(path.join(BRANDING_DIR, before.file), { force: true });
      res.json(publicPayload(await readBranding()));
    } catch (error) {
      console.error('Error guardando el logo de la empresa:', error);
      res.status(500).json({ message: 'No se pudo guardar el logo.' });
    }
  }
);

router.delete('/logo', authenticate, requirePermission('MANAGE_SETTINGS'), async (_req: Request, res: Response) => {
  try {
    const before = await readBranding();
    const id = await ensureSettingsId();
    await prisma.systemSettings.update({ where: { id }, data: { company_logo_file: null } });
    if (before.file) fs.rmSync(path.join(BRANDING_DIR, before.file), { force: true });
    res.json(publicPayload(await readBranding()));
  } catch (error) {
    console.error('Error quitando el logo de la empresa:', error);
    res.status(500).json({ message: 'No se pudo quitar el logo.' });
  }
});

export default router;
