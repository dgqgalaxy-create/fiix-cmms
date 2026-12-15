import http from 'http';
import https from 'https';
import fs from 'fs';
import path from 'path';
import { Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import prisma from '../config/prisma';
import { customFieldWhere, withCustomField } from '../utils/customFieldFilter';
import { missingRequiredField } from '../utils/fieldConfig';
import { generateInventoryCode } from '../utils/codeGenerator';
import { imageSearch } from '@mudbill/duckduckgo-images-api';
import axios from 'axios';
import { emitRefresh } from '../utils/socket';
import { writeAuditLog } from '../utils/auditLog';
import { parseQty } from '../utils/qtyMode';
import { tryConsumeStock, addStock } from '../utils/stockMutation';
import {
  assertSafeRemoteUrl, pinnedLookup,
  isImageContentType,
  IMAGE_PROXY_LIMITS,
} from '../utils/imageProxySafety';
import { diffRequestedChanges } from '../utils/auditChanges';

// ==========================================
// ITEM CATEGORY
// ==========================================
export const getCategories = async (req: Request, res: Response): Promise<void> => {
  try {
    const categories = await prisma.itemCategory.findMany();
    res.json(categories);
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener categorías' });
  }
};

export const createCategory = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, is_active } = req.body;
    const internal_id = await generateInventoryCode('ItemCategory', 'CAT-', 3);
    const category = await prisma.itemCategory.create({
      data: { internal_id, name, is_active }
    });
    emitRefresh('refresh_inventory');
    res.status(201).json(category);
  } catch (error) {
    res.status(500).json({ error: 'Error al crear categoría' });
  }
};

export const updateCategory = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const { name, is_active } = req.body;
    const category = await prisma.itemCategory.update({
      where: { id },
      data: { name, is_active }
    });
    emitRefresh('refresh_inventory');
    res.json(category);
  } catch (error) {
    res.status(500).json({ error: 'Error al actualizar categoría' });
  }
};

export const deleteCategory = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const itemsCount = await prisma.item.count({ where: { category_id: id } });
    if (itemsCount > 0) {
      res.status(400).json({ error: `No puedes eliminar esta categoría porque tiene ${itemsCount} repuesto(s) asociado(s). Reasígnalos primero.` });
      return;
    }
    await prisma.itemCategory.delete({ where: { id } });
    emitRefresh('refresh_inventory');
    res.status(204).send();
  } catch (error) {
    res.status(500).json({ error: 'Error al eliminar categoría' });
  }
};

// ==========================================
// ITEM LOCATION
// ==========================================
export const getLocations = async (req: Request, res: Response): Promise<void> => {
  try {
    const locations = await prisma.itemLocation.findMany();
    res.json(locations);
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener ubicaciones' });
  }
};

export const createLocation = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, is_active } = req.body;
    const internal_id = await generateInventoryCode('ItemLocation', 'LOC-', 3);
    const location = await prisma.itemLocation.create({
      data: { internal_id, name, is_active }
    });
    emitRefresh('refresh_inventory');
    res.status(201).json(location);
  } catch (error) {
    res.status(500).json({ error: 'Error al crear ubicación' });
  }
};

export const updateLocation = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const { name, is_active } = req.body;
    const location = await prisma.itemLocation.update({
      where: { id },
      data: { name, is_active }
    });
    emitRefresh('refresh_inventory');
    res.json(location);
  } catch (error) {
    res.status(500).json({ error: 'Error al actualizar ubicación' });
  }
};

export const deleteLocation = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const itemsCount = await prisma.item.count({ where: { location_id: id } });
    if (itemsCount > 0) {
      res.status(400).json({ error: `No puedes eliminar esta ubicación porque tiene ${itemsCount} repuesto(s) asociado(s). Reasígnalos primero.` });
      return;
    }
    await prisma.itemLocation.delete({ where: { id } });
    emitRefresh('refresh_inventory');
    res.status(204).send();
  } catch (error) {
    res.status(500).json({ error: 'Error al eliminar ubicación' });
  }
};

// ==========================================
// VENDOR
// ==========================================
export const getVendors = async (req: Request, res: Response): Promise<void> => {
  try {
    const vendors = await prisma.vendor.findMany({
      orderBy: { name: 'asc' },
    });
    res.json(vendors);
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener proveedores' });
  }
};

export const createVendor = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, website_url, phone, email, address, is_active, logo_url } = req.body;
    const internal_id = await generateInventoryCode('Vendor', 'PROV-', 3);
    const data: {
      internal_id: string;
      name: string;
      website_url?: string | null;
      phone?: string | null;
      email?: string | null;
      address?: string | null;
      is_active: boolean;
      logo_url?: string | null;
    } = {
      internal_id,
      name,
      website_url: website_url || null,
      phone: phone || null,
      email: email || null,
      address: address || null,
      is_active:
        is_active === undefined || is_active === ''
          ? true
          : is_active === true || is_active === 'true',
    };
    if (typeof logo_url === 'string' && logo_url.trim()) {
      data.logo_url = logo_url.trim();
    }
    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
    if (files?.['logo']?.[0]) {
      data.logo_url = `/uploads/vendors/${files['logo'][0].filename}`;
    }
    const vendor = await prisma.vendor.create({ data });
    emitRefresh('refresh_inventory');
    res.status(201).json(vendor);
  } catch (error) {
    res.status(500).json({ error: 'Error al crear proveedor' });
  }
};

export const updateVendor = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const { name, website_url, phone, email, address, is_active, logo_url } = req.body;
    const data: {
      name?: string;
      website_url?: string | null;
      phone?: string | null;
      email?: string | null;
      address?: string | null;
      is_active?: boolean;
      logo_url?: string | null;
    } = {};
    if (name !== undefined) data.name = name;
    if (website_url !== undefined) data.website_url = website_url || null;
    if (phone !== undefined) data.phone = phone || null;
    if (email !== undefined) data.email = email || null;
    if (address !== undefined) data.address = address || null;
    if (is_active !== undefined && is_active !== '') {
      data.is_active = is_active === true || is_active === 'true';
    }
    if (typeof logo_url === 'string') {
      data.logo_url = logo_url.trim() || null;
    }
    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
    if (files?.['logo']?.[0]) {
      data.logo_url = `/uploads/vendors/${files['logo'][0].filename}`;
    }
    const vendor = await prisma.vendor.update({
      where: { id },
      data,
    });
    emitRefresh('refresh_inventory');
    res.json(vendor);
  } catch (error) {
    res.status(500).json({ error: 'Error al actualizar proveedor' });
  }
};

export const deleteVendor = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const itemsCount = await prisma.item.count({ where: { vendor_id: id } });
    if (itemsCount > 0) {
      res.status(400).json({ error: `No puedes eliminar este proveedor porque tiene ${itemsCount} repuesto(s) asociado(s). Reasígnalos primero.` });
      return;
    }
    await prisma.vendor.delete({ where: { id } });
    emitRefresh('refresh_inventory');
    res.status(204).send();
  } catch (error) {
    res.status(500).json({ error: 'Error al eliminar proveedor' });
  }
};

// ==========================================
// ITEM (REPUESTOS)
// ==========================================
export const getItems = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit, q, categoryId, locationId, vendorId, critical, criticalAsset, discontinued, noVendor, status } = req.query;
    const and: Record<string, unknown>[] = [];
    if (categoryId) and.push({ category_id: String(categoryId) });
    if (locationId) and.push({ location_id: String(locationId) });
    if (vendorId) and.push({ vendor_id: String(vendorId) });
    if (noVendor === '1' || noVendor === 'true') and.push({ vendor_id: null });
    // Refacciones "críticas": asignadas a al menos un equipo marcado como crítico.
    if (criticalAsset === '1' || criticalAsset === 'true') {
      and.push({ asset_parts: { some: { asset: { is_critical: true } } } });
    }
    // Estado: status=active (solo activos) | discontinued (solo descontinuados) | all (sin filtro).
    // Sin status se devuelven todos (compatibilidad: fichas, historial, escáner y selectores los necesitan).
    const statusFilter =
      discontinued === '1' || discontinued === 'true' || status === 'discontinued'
        ? 'discontinued'
        : status === 'active'
          ? 'active'
          : 'all';
    if (statusFilter === 'discontinued') and.push({ is_active: false });
    if (statusFilter === 'active') and.push({ is_active: true });
    if (critical === '1' || critical === 'true') {
      and.push({
        is_active: true,
        stock: { lte: prisma.item.fields.minimum_inventory },
      });
    }
    if (q) {
      const term = String(q).trim();
      if (term) {
        const or: Record<string, unknown>[] = [
          { name: { contains: term, mode: 'insensitive' } },
          { internal_code: { contains: term, mode: 'insensitive' } },
          { description: { contains: term, mode: 'insensitive' } },
          { category: { name: { contains: term, mode: 'insensitive' } } },
          { location: { name: { contains: term, mode: 'insensitive' } } },
        ];
        // Deep-link desde Ctrl+K usa UUID; equals por id (solo si parece UUID válido).
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(term)) {
          or.unshift({ id: term });
        }
        and.push({ OR: or });
      }
    }
    // Filtro por campo personalizado (M-8): ?cf=<clave>&cfv=<valor>.
    const cfWhere = await customFieldWhere(req.query, 'ITEM');
    if (cfWhere) and.push(cfWhere);
    const where = and.length ? { AND: and } : {};
    const include = { category: true, vendor: true, location: true };
    const wantsPage = page != null || limit != null;

    if (wantsPage) {
      const pageNum = Math.max(1, parseInt(String(page || '1'), 10) || 1);
      const limitNum = Math.min(200, Math.max(1, parseInt(String(limit || '20'), 10) || 20));
      // Al buscar solo activos, cuántos descontinuados coinciden y quedaron ocultos (aviso «Verlos»).
      const hiddenWhere =
        statusFilter === 'active' && q && String(q).trim()
          ? { AND: [...and.filter((c) => !('is_active' in c)), { is_active: false }] }
          : null;
      const [total, items, hiddenDiscontinued] = await Promise.all([
        prisma.item.count({ where }),
        prisma.item.findMany({
          where,
          include,
          orderBy: { name: 'asc' },
          skip: (pageNum - 1) * limitNum,
          take: limitNum,
        }),
        hiddenWhere ? prisma.item.count({ where: hiddenWhere }) : Promise.resolve(0),
      ]);
      res.json({
        data: items,
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.max(1, Math.ceil(total / limitNum)),
        hiddenDiscontinued,
      });
      return;
    }

    const items = await prisma.item.findMany({ where, include });
    res.json(items);
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener repuestos' });
  }
};

export const getItemById = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const item = await prisma.item.findUnique({
      where: { id },
      include: { category: true, vendor: true, location: true },
    });
    if (!item) {
      res.status(404).json({ error: 'Repuesto no encontrado' });
      return;
    }
    res.json(item);
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener el repuesto' });
  }
};

const INITIAL_STOCK_REASON = 'Levantamiento de inventario (stock inicial)';

/* -------------------------------------------------------------------------- */
/* Biblioteca de archivos (fichas, manuales, documentos sueltos)              */
/* -------------------------------------------------------------------------- */

const documentInclude = { uploaded_by: { select: { id: true, name: true } } } as const;

/** GET /api/documents?folder=&search=&itemId= */
export const getDocuments = async (req: Request, res: Response): Promise<void> => {
  try {
    const folder = typeof req.query.folder === 'string' && req.query.folder ? req.query.folder : undefined;
    const itemId = typeof req.query.itemId === 'string' && req.query.itemId ? req.query.itemId : undefined;
    const workOrderId = typeof req.query.workOrderId === 'string' && req.query.workOrderId ? req.query.workOrderId : undefined;
    const assetId = typeof req.query.assetId === 'string' && req.query.assetId ? req.query.assetId : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const docs = await prisma.document.findMany({
      where: {
        ...(folder ? { folder } : {}),
        ...(itemId ? { item_id: itemId } : {}),
        ...(workOrderId ? { work_order_id: workOrderId } : {}),
        ...(assetId ? { asset_id: assetId } : {}),
        ...(search
          ? {
              OR: [
                { file_name: { contains: search, mode: 'insensitive' } },
                { title: { contains: search, mode: 'insensitive' } },
                { folder: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        ...documentInclude,
        item: { select: { id: true, name: true, internal_code: true } },
        work_order: { select: { id: true, folio: true, title: true } },
        asset: { select: { id: true, name: true, internal_code: true } },
      },
      orderBy: { created_at: 'desc' },
      take: 500,
    });
    res.json(docs);
  } catch (error) {
    console.error('Error listando documentos:', error);
    res.status(500).json({ error: 'Error al obtener los documentos' });
  }
};

/**
 * GET /api/documents/folders — carpetas con su conteo. Incluye las carpetas
 * creadas explícitamente (aunque estén vacías) y las que solo existen porque
 * algún documento las usa. La primera entrada es el total (folder vacío).
 */
export const getDocumentFolders = async (_req: Request, res: Response): Promise<void> => {
  try {
    const [stored, used] = await Promise.all([
      prisma.documentFolder.findMany({ orderBy: { name: 'asc' } }),
      prisma.document.groupBy({
        by: ['folder'],
        _count: { _all: true },
        orderBy: { folder: 'asc' },
      }),
    ]);

    const counts = new Map(used.map((row) => [row.folder, row._count._all]));
    const names = new Set<string>([...stored.map((row) => row.name), ...counts.keys()]);
    const storedByName = new Map(stored.map((row) => [row.name, row]));

    const folders = [...names]
      .sort((a, b) => a.localeCompare(b, 'es'))
      .map((name) => ({
        id: storedByName.get(name)?.id ?? null,
        folder: name,
        name,
        count: counts.get(name) ?? 0,
        is_custom: storedByName.has(name),
      }));

    const total = folders.reduce((sum, row) => sum + row.count, 0);
    res.json([
      { id: null, folder: '', name: 'Todos', count: total, is_custom: false },
      ...folders,
    ]);
  } catch (error) {
    console.error('Error listando carpetas:', error);
    res.status(500).json({ error: 'Error al obtener las carpetas' });
  }
};

/** POST /api/documents/folders — crear carpeta (admin). */
export const createDocumentFolder = async (req: Request, res: Response): Promise<void> => {
  try {
    const name = String(req.body?.name ?? '').trim().slice(0, 60);
    if (!name) {
      res.status(400).json({ error: 'Escribe el nombre de la carpeta.' });
      return;
    }
    const exists = await prisma.documentFolder.findUnique({ where: { name } });
    const used = await prisma.document.count({ where: { folder: name } });
    if (exists || used > 0) {
      res.status(409).json({ error: 'Ya existe una carpeta con ese nombre.' });
      return;
    }
    const created = await prisma.documentFolder.create({ data: { name } });
    res.status(201).json({ id: created.id, folder: created.name, name: created.name, count: 0, is_custom: true });
  } catch (error) {
    console.error('Error creando carpeta:', error);
    res.status(500).json({ error: 'No se pudo crear la carpeta' });
  }
};

/** PUT /api/documents/folders/:id — renombrar (admin). */
export const renameDocumentFolder = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const name = String(req.body?.name ?? '').trim().slice(0, 60);
    if (!name) {
      res.status(400).json({ error: 'Escribe el nombre de la carpeta.' });
      return;
    }
    const folder = await prisma.documentFolder.findUnique({ where: { id } });
    if (!folder) {
      res.status(404).json({ error: 'Carpeta no encontrada' });
      return;
    }
    const duplicate = await prisma.documentFolder.findUnique({ where: { name } });
    if (duplicate && duplicate.id !== id) {
      res.status(409).json({ error: 'Ya existe una carpeta con ese nombre.' });
      return;
    }

    await prisma.$transaction([
      prisma.documentFolder.update({ where: { id }, data: { name } }),
      prisma.document.updateMany({ where: { folder: folder.name }, data: { folder: name } }),
    ]);

    res.json({ id, folder: name, name, count: 0, is_custom: true });
  } catch (error) {
    console.error('Error renombrando carpeta:', error);
    res.status(500).json({ error: 'No se pudo renombrar la carpeta' });
  }
};

/** DELETE /api/documents/folders/:id — eliminar (admin, solo si está vacía). */
export const deleteDocumentFolder = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const folder = await prisma.documentFolder.findUnique({ where: { id } });
    if (!folder) {
      res.status(404).json({ error: 'Carpeta no encontrada' });
      return;
    }
    const used = await prisma.document.count({ where: { folder: folder.name } });
    if (used > 0) {
      res.status(409).json({
        error: `La carpeta tiene ${used} archivo(s). Muévelos o elimínalos antes de borrarla.`,
      });
      return;
    }
    await prisma.documentFolder.delete({ where: { id } });
    res.json({ success: true });
  } catch (error) {
    console.error('Error eliminando carpeta:', error);
    res.status(500).json({ error: 'No se pudo eliminar la carpeta' });
  }
};

/** POST /api/documents (multipart: file, title?, folder?, item_id?) */
export const uploadDocument = async (req: Request, res: Response): Promise<void> => {
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Adjunta un archivo.' });
      return;
    }
    const folder = String(req.body?.folder || 'General').trim().slice(0, 60) || 'General';
    const title = String(req.body?.title || '').trim().slice(0, 160) || null;
    const itemId = String(req.body?.item_id || '').trim() || null;
    const workOrderId = String(req.body?.work_order_id || '').trim() || null;
    const assetId = String(req.body?.asset_id || '').trim() || null;

    if (itemId) {
      const item = await prisma.item.findUnique({ where: { id: itemId }, select: { id: true } });
      if (!item) {
        res.status(404).json({ error: 'El repuesto indicado no existe' });
        return;
      }
    }
    if (workOrderId) {
      const wo = await prisma.workOrder.findUnique({ where: { id: workOrderId }, select: { id: true } });
      if (!wo) {
        res.status(404).json({ error: 'La orden de trabajo indicada no existe' });
        return;
      }
    }
    if (assetId) {
      const asset = await prisma.asset.findUnique({ where: { id: assetId }, select: { id: true } });
      if (!asset) {
        res.status(404).json({ error: 'El activo indicado no existe' });
        return;
      }
    }

    const created = await prisma.document.create({
      data: {
        file_url: `/uploads/documents/${file.filename}`,
        file_name: file.originalname || file.filename,
        title,
        mime_type: file.mimetype || null,
        size: file.size ?? null,
        folder,
        item_id: itemId,
        work_order_id: workOrderId,
        asset_id: assetId,
        uploaded_by_id: (req as any).user?.userId ?? null,
      },
      include: documentInclude,
    });
    res.status(201).json(created);
  } catch (error) {
    console.error('Error subiendo documento:', error);
    res.status(500).json({ error: 'No se pudo subir el documento' });
  }
};

/** DELETE /api/documents/:id */
export const deleteDocument = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const existing = await prisma.document.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Archivo no encontrado' });
      return;
    }
    await prisma.document.delete({ where: { id } });
    try {
      const relative = existing.file_url.replace(/^\/uploads\//, '');
      const diskPath = path.join(__dirname, '../../uploads', relative);
      if (fs.existsSync(diskPath)) fs.unlinkSync(diskPath);
    } catch (diskError) {
      console.error('No se pudo borrar el archivo del disco:', diskError);
    }
    res.json({ success: true });
  } catch (error) {
    console.error('Error eliminando documento:', error);
    res.status(500).json({ error: 'No se pudo eliminar el documento' });
  }
};

/** GET /api/inventory/items/:id/files */
export const getItemFiles = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const files = await prisma.document.findMany({
      where: { item_id: id },
      include: { uploaded_by: { select: { id: true, name: true } } },
      orderBy: { created_at: 'desc' },
    });
    res.json(files);
  } catch (error) {
    console.error('Error listando archivos del repuesto:', error);
    res.status(500).json({ error: 'Error al obtener los archivos del repuesto' });
  }
};

/** POST /api/inventory/items/:id/files (multipart, campo `file`) */
export const uploadItemFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Adjunta un archivo.' });
      return;
    }
    const item = await prisma.item.findUnique({ where: { id }, select: { id: true } });
    if (!item) {
      res.status(404).json({ error: 'Repuesto no encontrado' });
      return;
    }
    const created = await prisma.document.create({
      data: {
        item_id: id,
        folder: 'Repuestos',
        file_url: `/uploads/documents/${file.filename}`,
        file_name: file.originalname || file.filename,
        mime_type: file.mimetype || null,
        size: file.size ?? null,
        uploaded_by_id: (req as any).user?.userId ?? null,
      },
      include: { uploaded_by: { select: { id: true, name: true } } },
    });
    res.status(201).json(created);
  } catch (error) {
    console.error('Error subiendo archivo del repuesto:', error);
    res.status(500).json({ error: 'No se pudo subir el archivo' });
  }
};

/** DELETE /api/inventory/items/:id/files/:fileId */
export const deleteItemFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const fileId = req.params.fileId as string;
    const existing = await prisma.document.findFirst({ where: { id: fileId, item_id: id } });
    if (!existing) {
      res.status(404).json({ error: 'Archivo no encontrado' });
      return;
    }
    await prisma.document.delete({ where: { id: fileId } });

    // Borra el binario del disco sin tumbar la operación si ya no existe.
    try {
      const relative = existing.file_url.replace(/^\/uploads\//, '');
      const diskPath = path.join(__dirname, '../../uploads', relative);
      if (fs.existsSync(diskPath)) fs.unlinkSync(diskPath);
    } catch (diskError) {
      console.error('No se pudo borrar el archivo del disco:', diskError);
    }

    res.json({ success: true });
  } catch (error) {
    console.error('Error eliminando archivo del repuesto:', error);
    res.status(500).json({ error: 'No se pudo eliminar el archivo' });
  }
};

/** GET /api/inventory/items/:id/assets — equipos que tienen asignado este repuesto. */
export const getItemAssets = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const rows = await prisma.assetPart.findMany({
      where: { item_id: id },
      include: {
        asset: {
          select: {
            id: true,
            name: true,
            internal_code: true,
            status: true,
            is_critical: true,
            zone: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { created_at: 'asc' },
    });
    res.json(
      rows.map((row) => ({
        id: row.id,
        quantity: row.quantity,
        asset: row.asset,
      }))
    );
  } catch (error) {
    console.error('Error obteniendo equipos del repuesto:', error);
    res.status(500).json({ error: 'Error al obtener los equipos del repuesto' });
  }
};

export const createItem = async (req: Request, res: Response): Promise<void> => {
  try {
    const { 
      name, description, category_id, vendor_id, location_id,
      purchase_cost, stock, minimum_inventory, is_active, uom, qty_mode
    } = req.body;
    const user_id = (req as any).user?.userId as string | undefined;

    const missingField = await missingRequiredField('ITEM', req.body);
    if (missingField) {
      res.status(400).json({ error: missingField });
      return;
    }

    const mode = qty_mode === 'DECIMAL' ? 'DECIMAL' : 'INTEGER';
    const stockParsed = parseQty(stock !== undefined && stock !== '' ? stock : 0, mode, {
      allowZero: true,
      fieldLabel: 'El stock inicial',
    });
    if (!stockParsed.ok) {
      res.status(400).json({ error: stockParsed.error });
      return;
    }
    const initialStock = stockParsed.value;
    if (initialStock > 0 && !user_id) {
      res.status(401).json({ error: 'Sesión requerida para registrar stock inicial' });
      return;
    }

    const minParsed = parseQty(
      minimum_inventory !== undefined && minimum_inventory !== '' ? minimum_inventory : 0,
      mode,
      { allowZero: true, fieldLabel: 'El stock mínimo' }
    );
    if (!minParsed.ok) {
      res.status(400).json({ error: minParsed.error });
      return;
    }

    const internal_code = await generateInventoryCode('Item', 'MTTO-', 4);

    const itemData: any = {
      internal_code,
      name,
      description,
      purchase_cost: purchase_cost ? parseFloat(purchase_cost) : null,
      // El stock solo se aplica vía movimiento (levantamiento); nunca se escribe a ciegas.
      stock: 0,
      minimum_inventory: minParsed.value,
      is_active: is_active === undefined ? true : (is_active === 'true' || is_active === true),
      uom: uom || 'PIEZAS',
      qty_mode: mode,
    };

    if (category_id) itemData.category = { connect: { id: category_id } };
    if (vendor_id) itemData.vendor = { connect: { id: vendor_id } };
    
    let finalLocationId = location_id;
    if (!finalLocationId) {
      let unassignedLoc = await prisma.itemLocation.findFirst({ where: { name: 'Sin Asignación' } });
      if (!unassignedLoc) {
        unassignedLoc = await prisma.itemLocation.create({
          data: { name: 'Sin Asignación', internal_id: await generateInventoryCode('ItemLocation', 'LOC-', 3) }
        });
      }
      finalLocationId = unassignedLoc.id;
    }
    itemData.location = { connect: { id: finalLocationId } };

    const files = req.files as { [fieldname: string]: Express.Multer.File[] };
    if (files?.['image']) {
      itemData.image_url = `/uploads/inventory/${files['image'][0].filename}`;
    }

    const newItem = await prisma.$transaction(async (tx) => {
      const created = await tx.item.create({ data: itemData });

      if (initialStock > 0 && user_id) {
        await tx.inventoryTransaction.create({
          data: {
            item_id: created.id,
            user_id,
            amount: initialStock,
            reason: INITIAL_STOCK_REASON,
          },
        });
        return tx.item.update({
          where: { id: created.id },
          data: { stock: initialStock },
        });
      }

      return created;
    });

    await writeAuditLog({
      userId: user_id ?? null,
      action: 'ITEM_CREATE',
      entity: 'inventory',
      entityId: newItem.id,
      summary: `Repuesto ${newItem.internal_code} · ${newItem.name} creado`,
    });

    if (initialStock > 0 && user_id) {
      const actor = await prisma.user.findUnique({ where: { id: user_id }, select: { name: true } });
      await writeAuditLog({
        userId: user_id,
        userName: actor?.name,
        action: 'INVENTORY_IN',
        entity: 'inventory',
        entityId: newItem.id,
        summary: `Entrada ${initialStock} · ${newItem.name || newItem.id}: ${INITIAL_STOCK_REASON}`,
        meta: { amount: initialStock, reason: INITIAL_STOCK_REASON },
      });
    }

    emitRefresh('refresh_inventory');
    res.status(201).json(newItem);
  } catch (error: any) {
    if (error.code === 'P2002') {
      res.status(400).json({ error: 'El internal_code ya existe' });
      return;
    }
    console.error('Error al crear repuesto:', error);
    res.status(500).json({ error: 'Error al crear repuesto' });
  }
};

export const updateItem = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const { 
      name, description, category_id, vendor_id, location_id,
      purchase_cost, minimum_inventory, is_active, uom, qty_mode
    } = req.body;

    const existing = await prisma.item.findUnique({
      where: { id },
      select: {
        qty_mode: true,
        name: true,
        description: true,
        purchase_cost: true,
        minimum_inventory: true,
        is_active: true,
        uom: true,
        category_id: true,
        vendor_id: true,
        location_id: true,
        image_url: true,
      },
    });
    if (!existing) {
      res.status(404).json({ error: 'Artículo no encontrado' });
      return;
    }
    const before = {
      name: existing.name,
      description: existing.description,
      purchase_cost: existing.purchase_cost,
      minimum_inventory: existing.minimum_inventory,
      is_active: existing.is_active,
      uom: existing.uom,
      qty_mode: existing.qty_mode,
      category_id: existing.category_id,
      vendor_id: existing.vendor_id,
      location_id: existing.location_id,
      image_url: existing.image_url,
    };
    const mode =
      qty_mode === 'DECIMAL' || qty_mode === 'INTEGER' ? qty_mode : existing.qty_mode;

    const itemData: any = {};
    if (name) itemData.name = name;
    if (description !== undefined) itemData.description = description || null;
    if (purchase_cost !== undefined) itemData.purchase_cost = purchase_cost ? parseFloat(purchase_cost) : null;
    if (minimum_inventory !== undefined) {
      const minParsed = parseQty(minimum_inventory, mode, {
        allowZero: true,
        fieldLabel: 'El stock mínimo',
      });
      if (!minParsed.ok) {
        res.status(400).json({ error: minParsed.error });
        return;
      }
      itemData.minimum_inventory = minParsed.value;
    }
    if (is_active !== undefined) itemData.is_active = is_active === 'true' || is_active === true;
    if (uom) itemData.uom = uom;
    if (qty_mode === 'DECIMAL' || qty_mode === 'INTEGER') itemData.qty_mode = qty_mode;

    if (category_id !== undefined) itemData.category = category_id ? { connect: { id: category_id } } : { disconnect: true };
    if (vendor_id !== undefined) itemData.vendor = vendor_id ? { connect: { id: vendor_id } } : { disconnect: true };
    
    // Ubicación efectiva tras resolver "vacío = Sin Asignación" (para auditar el valor real).
    let resolvedLocationId: string | null = null;
    if (location_id !== undefined) {
      let finalLocationId = location_id;
      if (!finalLocationId) {
        let unassignedLoc = await prisma.itemLocation.findFirst({ where: { name: 'Sin Asignación' } });
        if (!unassignedLoc) {
          unassignedLoc = await prisma.itemLocation.create({
            data: { name: 'Sin Asignación', internal_id: await generateInventoryCode('ItemLocation', 'LOC-', 3) }
          });
        }
        finalLocationId = unassignedLoc.id;
      }
      resolvedLocationId = finalLocationId;
      itemData.location = { connect: { id: finalLocationId } };
    }

    const files = req.files as { [fieldname: string]: Express.Multer.File[] };
    if (files?.['image']) {
      itemData.image_url = `/uploads/inventory/${files['image'][0].filename}`;
    }

    const updatedItem = await prisma.item.update({
      where: { id },
      data: itemData
    });

    // Bitácora con qué cambió (valores anteriores → nuevos).
    const requested: Record<string, unknown> = {};
    const labels: Record<string, string> = {
      name: 'nombre',
      description: 'descripción',
      purchase_cost: 'precio',
      minimum_inventory: 'stock mínimo',
      is_active: 'activo',
      uom: 'unidad',
      qty_mode: 'modo de cantidad',
      category_id: 'categoría',
      vendor_id: 'proveedor',
      location_id: 'ubicación',
      image_url: 'foto',
    };
    if (name) requested.name = name;
    if (description !== undefined) requested.description = description || null;
    if (purchase_cost !== undefined) requested.purchase_cost = purchase_cost ? parseFloat(purchase_cost) : null;
    if (minimum_inventory !== undefined) {
      const minParsedForLog = parseQty(minimum_inventory, mode, { allowZero: true, fieldLabel: 'El stock mínimo' });
      if (minParsedForLog.ok) requested.minimum_inventory = minParsedForLog.value;
    }
    if (is_active !== undefined) requested.is_active = is_active === 'true' || is_active === true;
    if (uom) requested.uom = uom;
    if (qty_mode === 'DECIMAL' || qty_mode === 'INTEGER') requested.qty_mode = qty_mode;
    if (category_id !== undefined) requested.category_id = category_id || null;
    if (vendor_id !== undefined) requested.vendor_id = vendor_id || null;
    if (location_id !== undefined) requested.location_id = resolvedLocationId ?? null;
    if (files?.['image']) requested.image_url = `/uploads/inventory/${files['image'][0].filename}`;

    const changes = diffRequestedChanges(before, requested, labels);
    if (changes.length > 0) {
      const actorU = (req as any).user?.userId as string | undefined;
      const actorN = actorU
        ? (await prisma.user.findUnique({ where: { id: actorU }, select: { name: true } }))?.name
        : null;
      await writeAuditLog({
        userId: actorU ?? null,
        userName: actorN,
        action: 'ITEM_UPDATE',
        entity: 'inventory',
        entityId: id,
        summary: `Repuesto ${updatedItem.internal_code} actualizado (${changes.length} campo${changes.length === 1 ? '' : 's'})`,
        meta: { item_id: id, changes: changes as unknown as Prisma.InputJsonValue },
      });
    }

    emitRefresh('refresh_inventory');
    res.json(updatedItem);
  } catch (error) {
    res.status(500).json({ error: 'Error al actualizar repuesto' });
  }
};

export const deleteItem = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const deleteMovements =
      req.query.deleteMovements === '1' || req.query.deleteMovements === 'true';
    const item = await prisma.item.findUnique({ where: { id } });
    if (!item) {
      res.status(404).json({ error: 'Repuesto no encontrado' });
      return;
    }

    // asset_parts tiene onDelete: Cascade (se limpia solo).
    const [txCount, planCount, poCount] = await Promise.all([
      prisma.inventoryTransaction.count({ where: { item_id: id } }),
      prisma.planItem.count({ where: { item_id: id } }),
      prisma.purchaseOrderItem.count({ where: { item_id: id } }),
    ]);

    // Planes y órdenes de compra siguen bloqueando (historial de negocio).
    if (planCount > 0 || poCount > 0) {
      const refs: string[] = [];
      if (planCount > 0) refs.push(`${planCount} plan(es) de mantenimiento`);
      if (poCount > 0) refs.push(`${poCount} orden(es) de compra`);
      if (txCount > 0) refs.push(`${txCount} movimiento(s) de inventario`);
      res.status(400).json({
        error: `No puedes eliminar «${item.name}» porque tiene ${refs.join(', ')} asociado(s). Desmárcalo o reasígnalo antes de eliminarlo.`,
        code: 'HAS_BUSINESS_REFS',
      });
      return;
    }

    // Solo movimientos: el cliente debe confirmar que también se eliminen.
    if (txCount > 0 && !deleteMovements) {
      res.status(409).json({
        error: `«${item.name}» tiene ${txCount} movimiento(s) de inventario. Confirma si también quieres eliminarlos.`,
        code: 'HAS_MOVEMENTS',
        movementsCount: txCount,
      });
      return;
    }

    await prisma.$transaction(async (tx) => {
      if (txCount > 0) {
        await tx.inventoryTransaction.deleteMany({ where: { item_id: id } });
      }
      await tx.item.delete({ where: { id } });
    });

    emitRefresh('refresh_inventory');
    res.status(204).send();
  } catch (error) {
    console.error('Error al eliminar repuesto:', error);
    res.status(500).json({ error: 'Error al eliminar repuesto' });
  }
};

// ==========================================
// SUMMARY
// ==========================================
export const getInventorySummary = async (req: Request, res: Response): Promise<void> => {
  try {
    const items = await prisma.item.findMany({
      select: {
        id: true,
        stock: true,
        minimum_inventory: true,
        purchase_cost: true
      }
    });
    
    const lowStockCount = items.filter(item => item.stock <= item.minimum_inventory).length;
    const totalValue = items.reduce((sum, item) => sum + (item.stock * (item.purchase_cost ?? 0)), 0);
    
    res.json({
      total_items: items.length,
      low_stock_count: lowStockCount,
      total_value: Math.round(totalValue * 100) / 100
    });
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener resumen de inventario' });
  }
};

// ==========================================
// INVENTORY TRANSACTIONS
// ==========================================
export const getTransactions = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit, itemId, movement, q, startDate, endDate } = req.query;
    const and: Record<string, unknown>[] = [];

    if (itemId) and.push({ item_id: String(itemId) });
    if (movement === 'IN') and.push({ amount: { gt: 0 } });
    if (movement === 'OUT') and.push({ amount: { lt: 0 } });
    if (startDate || endDate) {
      and.push({
        created_at: {
          ...(startDate ? { gte: new Date(String(startDate).length <= 10 ? `${startDate}T00:00:00.000` : String(startDate)) } : {}),
          ...(endDate ? { lte: new Date(String(endDate).length <= 10 ? `${endDate}T23:59:59.999` : String(endDate)) } : {}),
        },
      });
    }
    if (q) {
      const term = String(q).trim();
      if (term) {
        and.push({
          OR: [
            { reason: { contains: term, mode: 'insensitive' } },
            { item: { name: { contains: term, mode: 'insensitive' } } },
            { user: { name: { contains: term, mode: 'insensitive' } } },
          ],
        });
      }
    }

    const where = and.length ? { AND: and } : {};
    const include = {
      item: true,
      user: { select: { id: true, name: true, email: true } },
    };
    const orderBy = { created_at: 'desc' as const };
    const wantsPage = page != null || limit != null;

    if (wantsPage) {
      const pageNum = Math.max(1, parseInt(String(page || '1'), 10) || 1);
      const limitNum = Math.min(200, Math.max(1, parseInt(String(limit || '20'), 10) || 20));
      const [total, transactions] = await Promise.all([
        prisma.inventoryTransaction.count({ where }),
        prisma.inventoryTransaction.findMany({
          where,
          include,
          orderBy,
          skip: (pageNum - 1) * limitNum,
          take: limitNum,
        }),
      ]);
      res.json({
        data: transactions,
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.max(1, Math.ceil(total / limitNum)),
      });
      return;
    }

    // Sin page/limit: lista filtrada (p. ej. historial de un ítem).
    const transactions = await prisma.inventoryTransaction.findMany({
      where,
      include,
      orderBy,
    });
    res.json(transactions);
  } catch (error) {
    console.error('Error al obtener transacciones:', error);
    res.status(500).json({ error: 'Error al obtener transacciones' });
  }
};

/** Flujo de costos: total entrado y total salido (en dinero) según los filtros. */
export const getTransactionsSummary = async (req: Request, res: Response): Promise<void> => {
  try {
    const { itemId, movement, q, startDate, endDate } = req.query;
    const and: Record<string, unknown>[] = [];

    if (itemId) and.push({ item_id: String(itemId) });
    if (movement === 'IN') and.push({ amount: { gt: 0 } });
    if (movement === 'OUT') and.push({ amount: { lt: 0 } });
    if (startDate || endDate) {
      and.push({
        created_at: {
          ...(startDate ? { gte: new Date(String(startDate).length <= 10 ? `${startDate}T00:00:00.000` : String(startDate)) } : {}),
          ...(endDate ? { lte: new Date(String(endDate).length <= 10 ? `${endDate}T23:59:59.999` : String(endDate)) } : {}),
        },
      });
    }
    if (q) {
      const term = String(q).trim();
      if (term) {
        and.push({
          OR: [
            { reason: { contains: term, mode: 'insensitive' } },
            { item: { name: { contains: term, mode: 'insensitive' } } },
            { user: { name: { contains: term, mode: 'insensitive' } } },
          ],
        });
      }
    }

    const where = and.length ? { AND: and } : {};
    const transactions = await prisma.inventoryTransaction.findMany({
      where,
      select: { amount: true, unit_cost: true },
    });

    let totalIn = 0;
    let totalOut = 0;
    let countIn = 0;
    let countOut = 0;
    for (const tx of transactions) {
      const value = Math.abs(tx.amount) * (tx.unit_cost ?? 0);
      if (tx.amount > 0) {
        totalIn += value;
        countIn += 1;
      } else if (tx.amount < 0) {
        totalOut += value;
        countOut += 1;
      }
    }

    res.json({
      totalIn: Math.round(totalIn * 100) / 100,
      totalOut: Math.round(totalOut * 100) / 100,
      countIn,
      countOut,
    });
  } catch (error) {
    console.error('Error al obtener resumen de transacciones:', error);
    res.status(500).json({ error: 'Error al obtener resumen de transacciones' });
  }
};

export const createTransaction = async (req: Request, res: Response): Promise<void> => {
  try {
    const { item_id, amount, reason, client_request_id, work_order_id } = req.body;
    const user_id = (req as any).user.userId; // Tomamos el ID del usuario autenticado

    const requestId =
      typeof client_request_id === 'string' && client_request_id.trim()
        ? client_request_id.trim().slice(0, 64)
        : null;

    if (!item_id || amount === undefined || amount === '' || !reason) {
      res.status(400).json({ error: 'Faltan campos requeridos (item_id, amount, reason)' });
      return;
    }

    // Idempotencia offline: si ya se aplicó esta salida, devolver la misma tx.
    if (requestId) {
      const existing = await prisma.inventoryTransaction.findUnique({
        where: { client_request_id: requestId },
      });
      if (existing) {
        const item = await prisma.item.findUnique({ where: { id: existing.item_id } });
        res.status(200).json({
          transaction: existing,
          stock_actual: item?.stock ?? 0,
          idempotent: true,
        });
        return;
      }
    }

    // La orden es opcional: si viene, el movimiento queda ligado al costo de la OT.
    const workOrderId = typeof work_order_id === 'string' && work_order_id.trim() ? work_order_id.trim() : null;
    if (workOrderId) {
      const wo = await prisma.workOrder.findUnique({ where: { id: workOrderId }, select: { id: true } });
      if (!wo) {
        res.status(404).json({ error: 'La orden de trabajo no existe' });
        return;
      }
    }

    // Usamos una transacción de Prisma para asegurar que el stock se descuente o sume de manera segura
    const [transaction, item] = await prisma.$transaction(async (tx) => {
      // Validar si es una salida que excede el stock
      const currentItem = await tx.item.findUnique({ where: { id: item_id } });
      if (!currentItem) {
        throw new Error('ITEM_NOT_FOUND');
      }

      const signedRaw = parseFloat(amount);
      if (!Number.isFinite(signedRaw) || signedRaw === 0) {
        throw new Error('La cantidad debe ser distinta de 0');
      }
      const absParsed = parseQty(Math.abs(signedRaw), currentItem.qty_mode, {
        fieldLabel: 'La cantidad',
      });
      if (!absParsed.ok) {
        throw new Error(absParsed.error);
      }
      const transactionAmount = signedRaw < 0 ? -absParsed.value : absParsed.value;

      // Snapshot del costo de catálogo al momento del movimiento (histórico congelado).
      const snappedCost = currentItem.purchase_cost ?? 0;

      // 1. Crear el registro en el historial
      const newTx = await tx.inventoryTransaction.create({
        data: {
          item_id,
          user_id,
          amount: transactionAmount,
          reason,
          unit_cost: snappedCost,
          ...(workOrderId ? { work_order_id: workOrderId } : {}),
          ...(requestId ? { client_request_id: requestId } : {}),
        }
      });

      // 2. Actualizar el stock con primitivo atómico:
      //    - Salidas: UPDATE condicional (stock >= cantidad). Dos salidas simultáneas
      //      nunca dejan el stock negativo (no depende de leer y luego escribir).
      //    - Entradas: incremento simple.
      // Si la salida no alcanza, la transacción revierte y no queda ni historial.
      if (transactionAmount < 0) {
        const consumed = await tryConsumeStock(tx, item_id, Math.abs(transactionAmount));
        if (!consumed.ok) {
          throw new Error('INSUFFICIENT_STOCK');
        }
      } else {
        await addStock(tx, item_id, transactionAmount);
      }

      const updatedItem = await tx.item.findUnique({
        where: { id: item_id },
        select: { id: true, stock: true, name: true },
      });
      if (!updatedItem) {
        throw new Error('ITEM_NOT_FOUND');
      }
      return [newTx, updatedItem];
    });

    emitRefresh('refresh_inventory');
    const actor = await prisma.user.findUnique({ where: { id: user_id }, select: { name: true } });
    const loggedAmount = transaction.amount;
    await writeAuditLog({
      userId: user_id,
      userName: actor?.name,
      action: loggedAmount >= 0 ? 'INVENTORY_IN' : 'INVENTORY_OUT',
      entity: 'inventory',
      entityId: item_id,
      summary: `${loggedAmount >= 0 ? 'Entrada' : 'Salida'} ${Math.abs(loggedAmount)} · ${item.name || item_id}: ${reason}`,
      meta: { amount: loggedAmount, reason, client_request_id: requestId },
    });
    res.status(201).json({ transaction, stock_actual: item.stock });
  } catch (error: any) {
    if (error.message === 'INSUFFICIENT_STOCK') {
      res.status(400).json({ error: 'Inventario insuficiente. No es posible retirar una cantidad mayor a las existencias actuales.' });
      return;
    }
    if (error.message === 'ITEM_NOT_FOUND') {
      res.status(404).json({ error: 'Artículo no encontrado' });
      return;
    }
    if (typeof error.message === 'string' && error.message.includes('enteros')) {
      res.status(400).json({ error: error.message });
      return;
    }
    if (typeof error.message === 'string' && error.message.includes('cantidad')) {
      res.status(400).json({ error: error.message });
      return;
    }
    // Carrera: dos syncs con el mismo client_request_id
    if (error?.code === 'P2002' && error?.meta?.target?.includes?.('client_request_id')) {
      const requestId =
        typeof req.body?.client_request_id === 'string' ? req.body.client_request_id.trim() : null;
      if (requestId) {
        const existing = await prisma.inventoryTransaction.findUnique({
          where: { client_request_id: requestId },
        });
        if (existing) {
          const item = await prisma.item.findUnique({ where: { id: existing.item_id } });
          res.status(200).json({
            transaction: existing,
            stock_actual: item?.stock ?? 0,
            idempotent: true,
          });
          return;
        }
      }
    }
    res.status(500).json({ error: 'Error al registrar transacción de inventario' });
  }
};

export const deleteTransaction = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const motivoRaw = (req.body as { reason?: unknown })?.reason;
    const motivo =
      typeof motivoRaw === 'string' && motivoRaw.trim()
        ? motivoRaw.trim().slice(0, 300)
        : null;
    const tx = await prisma.inventoryTransaction.findUnique({ where: { id } });
    if (!tx) {
      res.status(404).json({ error: 'Movimiento no encontrado' });
      return;
    }

    // No se puede borrar un consumo ligado a una orden de trabajo: rompería la
    // trazabilidad del cierre. La corrección es una reversión con motivo.
    if (tx.work_order_id) {
      res.status(400).json({
        error:
          'No se puede eliminar un consumo ligado a una orden de trabajo. Para corregirlo registra una entrada de ajuste con su motivo (reversión).',
      });
      return;
    }

    await prisma.$transaction(async (t) => {
      if (tx.amount > 0) {
        // Borrar una ENTRADA equivale a restar su cantidad del saldo. Se permite solo si:
        // (a) en NINGÚN punto posterior el saldo reconstruido sin esa entrada hubiera sido
        //     negativo (si una salida posterior dependió de su monto, la entrada ya fue
        //     consumida → bloquear y recomendar asiento de ajuste), y
        // (b) el stock final no quedaría negativo (UPDATE condicional y atómico).
        const rows = await t.inventoryTransaction.findMany({
          where: { item_id: tx.item_id },
          select: { id: true, amount: true },
          orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
        });
        const idx = rows.findIndex((r) => r.id === id);
        if (idx !== -1) {
          let cum = 0;
          for (let i = 0; i < rows.length; i++) {
            cum += rows[i].amount;
            if (i >= idx && cum - tx.amount < -0.000001) {
              throw Object.assign(new Error('CONSUMED_ENTRY'), { code: 'CONSUMED_ENTRY' });
            }
          }
        }
        const removed = await t.item.updateMany({
          where: { id: tx.item_id, stock: { gte: tx.amount } },
          data: { stock: { decrement: tx.amount } },
        });
        if (removed.count === 0) {
          throw Object.assign(new Error('CONSUMED_ENTRY'), { code: 'CONSUMED_ENTRY' });
        }
      } else {
        // Borrar una SALIDA revierte su efecto: el stock vuelve a subir.
        await addStock(t, tx.item_id, Math.abs(tx.amount));
      }
      await t.inventoryTransaction.delete({ where: { id } });
    });

    // Bitácora: qué movimiento se corrigió, con qué efecto sobre el stock y (si lo dio
    // el usuario) el motivo de la corrección.
    const actorU = (req as any).user?.userId as string | undefined;
    const actorN = actorU
      ? (await prisma.user.findUnique({ where: { id: actorU }, select: { name: true } }))?.name
      : null;
    await writeAuditLog({
      userId: actorU ?? null,
      userName: actorN,
      action: 'INVENTORY_TX_DELETE',
      entity: 'inventory',
      entityId: tx.item_id,
      summary: `Movimiento ${tx.amount > 0 ? 'entrada' : 'salida'} ${Math.abs(tx.amount)} corregido (efecto sobre stock revertido)${motivo ? ` · ${motivo}` : ''}`,
      meta: {
        deleted_transaction_id: id,
        item_id: tx.item_id,
        amount: tx.amount,
        motivo,
      },
    });

    emitRefresh('refresh_inventory');
    res.status(204).send();
  } catch (error: any) {
    if (error?.code === 'CONSUMED_ENTRY') {
      res.status(400).json({
        error:
          'No se puede eliminar esta entrada: su cantidad ya fue consumida y el stock quedaría negativo. Regístrala como reversión (entrada/salida de ajuste) con su motivo para conservar el historial.',
      });
      return;
    }
    console.error('Error al eliminar movimiento:', error);
    res.status(500).json({ error: 'Error al eliminar movimiento' });
  }
};
// ==========================================
// IMAGE SEARCH (WEB)
// ==========================================
export const searchImages = async (req: Request, res: Response): Promise<void> => {
  try {
    const { q } = req.query;
    if (!q || typeof q !== 'string') {
      res.status(400).json({ error: 'Falta el parámetro de búsqueda "q"' });
      return;
    }

    const images = await imageSearch({ query: q, safeSearch: 'Off' } as any);
    // Filter and return only top 10 URLs
    const topImages = images.slice(0, 10).map((img: any) => ({
      url: img.image,
      width: img.width,
      height: img.height,
      title: img.title
    }));

    res.json(topImages);
  } catch (error) {
    console.error('Error al buscar imágenes:', error);
    res.status(500).json({ error: 'Error al buscar imágenes en la web' });
  }
};

export const proxyImage = async (req: Request, res: Response): Promise<void> => {
  const rawUrl = req.query.url;
  try {
    if (!rawUrl || typeof rawUrl !== 'string') {
      res.status(400).json({ error: 'Falta el parámetro "url"' });
      return;
    }

    // Anti-SSRF: protocolo, host y TODAS las IPs resueltas deben ser públicas; las
    // redirecciones se validan una por una (máx. IMAGE_PROXY_LIMITS.maxRedirects).
    let target = rawUrl;
    let response: any = null;
    for (let hop = 0; hop <= IMAGE_PROXY_LIMITS.maxRedirects; hop++) {
      const check = await assertSafeRemoteUrl(target);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      response = await axios({
        url: check.url.toString(),
        proxy: false,
        httpAgent: new http.Agent({ lookup: pinnedLookup(check.addresses) }),
        httpsAgent: new https.Agent({ lookup: pinnedLookup(check.addresses) }),
        method: 'GET',
        responseType: 'stream',
        maxRedirects: 0,
        timeout: IMAGE_PROXY_LIMITS.timeoutMs,
        maxContentLength: IMAGE_PROXY_LIMITS.maxBytes,
        maxBodyLength: IMAGE_PROXY_LIMITS.maxBytes,
        validateStatus: (code: number) => code >= 200 && code < 400,
        headers: {
          // Send generic user agent to prevent 403 blocks from CDNs
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
        },
      });
      const status = Number(response?.status || 0);
      const location = response?.headers?.location;
      if (status >= 300 && status < 400 && location) {
        target = new URL(String(location), check.url).toString();
        response.data?.destroy?.();
        response = null;
        continue;
      }
      break;
    }

    if (!response) {
      res.status(502).json({ error: 'Demasiadas redirecciones al descargar la imagen' });
      return;
    }
    if (!isImageContentType(response.headers['content-type'])) {
      response.data?.destroy?.();
      res.status(415).json({ error: 'La URL no devolvió una imagen' });
      return;
    }

    // Límite duro de bytes aunque el servidor no declare Content-Length.
    let sentBytes = 0;
    let aborted = false;
    response.data.on('data', (chunk: Buffer) => {
      sentBytes += chunk.length;
      if (sentBytes > IMAGE_PROXY_LIMITS.maxBytes && !aborted) {
        aborted = true;
        try {
          response.data.destroy();
        } catch {
          /* ignore */
        }
        try {
          res.destroy();
        } catch {
          /* ignore */
        }
      }
    });
    response.data.on('error', () => {
      try {
        res.destroy();
      } catch {
        /* ignore */
      }
    });

    res.set('Content-Type', String(response.headers['content-type']));
    res.set('Cache-Control', 'public, max-age=31557600'); // Cache for 1 year
    response.data.pipe(res);
  } catch (error: any) {
    const timedOut =
      error?.code === 'ECONNABORTED' || /timeout/i.test(String(error?.message || ''));
    console.error('Error proxying image:', rawUrl, error?.code || error?.message || '');
    if (res.headersSent) {
      try {
        res.destroy();
      } catch {
        /* ignore */
      }
      return;
    }
    if (timedOut) {
      res.status(504).json({ error: 'La descarga de la imagen tardó demasiado' });
      return;
    }
    res.status(502).json({ error: 'No se pudo descargar la imagen original' });
  }
};
