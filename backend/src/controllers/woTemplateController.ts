import { Response } from 'express';
import prisma from '../config/prisma';
import { AuthRequest } from '../middlewares/authMiddleware';
import { isUuid } from '../middlewares/uuidParams';
import { emitRefresh } from '../utils/socket';

const PRIORITIES = ['URGENTE', 'NORMAL', 'BAJO'] as const;
const MAINTENANCE_TYPES = ['CORRECTIVO', 'PREVENTIVO', 'SERVICIO'] as const;

/** Pasos: texto por renglón, sin vacíos, máx. 50 de 300 caracteres. */
export function cleanTaskList(raw: unknown): string[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = raw.trim().startsWith('[') ? JSON.parse(raw) : [raw];
    } catch {
      list = [raw];
    }
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => String(item ?? '').trim().slice(0, 300))
    .filter(Boolean)
    .slice(0, 50);
}

/** GET /api/work-order-templates */
export const listWorkOrderTemplates = async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const templates = await prisma.workOrderTemplate.findMany({ orderBy: { name: 'asc' } });
    res.json(templates);
  } catch (error) {
    console.error('Error listando plantillas de orden', error);
    res.status(500).json({ error: 'No se pudieron cargar las plantillas' });
  }
};

/** POST /api/work-order-templates */
export const createWorkOrderTemplate = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const body = req.body ?? {};
    const name = String(body.name ?? '').trim().slice(0, 80);
    const title = String(body.title ?? '').trim().slice(0, 200);
    if (!name) {
      res.status(400).json({ error: 'Escribe un nombre para la plantilla.' });
      return;
    }
    if (!title) {
      res.status(400).json({ error: 'La plantilla necesita un título de orden.' });
      return;
    }
    const duplicate = await prisma.workOrderTemplate.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    });
    if (duplicate) {
      res.status(409).json({ error: 'Ya existe una plantilla con ese nombre.' });
      return;
    }
    const priority = PRIORITIES.includes(body.priority) ? body.priority : 'NORMAL';
    const maintenanceType = MAINTENANCE_TYPES.includes(body.maintenance_type) ? body.maintenance_type : 'CORRECTIVO';
    const hours = body.estimated_hours === undefined || body.estimated_hours === null || body.estimated_hours === ''
      ? null
      : Number(String(body.estimated_hours).replace(',', '.'));
    const user = req.user?.userId
      ? await prisma.user.findUnique({ where: { id: req.user.userId }, select: { id: true, name: true } })
      : null;

    const template = await prisma.workOrderTemplate.create({
      data: {
        name,
        title,
        description: body.description ? String(body.description).slice(0, 4000) : null,
        priority,
        maintenance_type: maintenanceType,
        category_id: isUuid(body.category_id) ? String(body.category_id) : null,
        zone_id: isUuid(body.zone_id) ? String(body.zone_id) : null,
        asset_id: isUuid(body.asset_id) ? String(body.asset_id) : null,
        estimated_hours: hours !== null && Number.isFinite(hours) && hours > 0 && hours <= 1000 ? hours : null,
        tasks: cleanTaskList(body.tasks),
        created_by_id: user?.id ?? null,
        created_by_name: user?.name ?? null,
      },
    });
    emitRefresh('refresh_wo_templates');
    res.status(201).json(template);
  } catch (error) {
    console.error('Error creando plantilla de orden', error);
    res.status(500).json({ error: 'No se pudo guardar la plantilla' });
  }
};

/** DELETE /api/work-order-templates/:id — quien la creó, Administrador o Gestionador. */
export const deleteWorkOrderTemplate = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const template = await prisma.workOrderTemplate.findUnique({ where: { id }, select: { id: true, created_by_id: true } });
    if (!template) {
      res.status(404).json({ error: 'La plantilla no existe.' });
      return;
    }
    const role = req.user?.role;
    const isOwner = template.created_by_id && template.created_by_id === req.user?.userId;
    if (!isOwner && role !== 'ADMINISTRADOR' && role !== 'GESTIONADOR') {
      res.status(403).json({ error: 'Solo quien creó la plantilla, un Administrador o un Gestionador puede borrarla.' });
      return;
    }
    await prisma.workOrderTemplate.delete({ where: { id } });
    emitRefresh('refresh_wo_templates');
    res.json({ ok: true });
  } catch (error) {
    console.error('Error borrando plantilla de orden', error);
    res.status(500).json({ error: 'No se pudo borrar la plantilla' });
  }
};
