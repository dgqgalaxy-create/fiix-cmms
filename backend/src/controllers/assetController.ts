import { Request, Response } from 'express';
import { AssetKind, Prisma } from '@prisma/client';
import prisma from '../config/prisma';
import { customFieldWhere, withCustomField } from '../utils/customFieldFilter';
import { missingRequiredField } from '../utils/fieldConfig';
import { computeDepreciation } from '../utils/depreciation';
import { emitRefresh } from '../utils/socket';
import { resolveAssetZoneSection } from '../utils/assetSection';
import {
  generateAssetInternalCode,
  normalizeAssetKind,
  normalizeEquipmentName,
} from '../utils/assetCodeGenerator';
import { resolvePartsUnitCost } from '../utils/resolvePartsUnitCost';
import { parseParentInput, validateParentChange } from '../utils/assetHierarchy';
import { writeAuditLog } from '../utils/auditLog';
import { ASSET_AUDIT_LABELS, diffRecords } from '../utils/auditChanges';
import type { AuthRequest } from '../middlewares/authMiddleware';

const assetInclude = {
  zone: { include: { sections: { orderBy: { name: 'asc' as const } } } },
  zone_section: true,
  vendor: true,
  category: true,
  parts: { include: { item: true } },
  parent: { select: { id: true, name: true, internal_code: true } },
  _count: { select: { children: true } },
};

/** Valida el equipo padre propuesto contra la jerarquía actual. */
async function checkParent(assetId: string | null, parentId: string | null): Promise<string | null> {
  if (!parentId) return null;
  const nodes = await prisma.asset.findMany({ select: { id: true, parent_id: true } });
  const result = validateParentChange(assetId, parentId, nodes);
  return result.ok ? null : result.error;
}

const OPEN_WO_STATUSES = ['PENDIENTE', 'EN_PROCESO', 'EN_ESPERA'] as const;

/** Estadísticas por activo para las columnas opcionales de la tabla de Activos. */
async function attachAssetStats(assets: { id: string }[]) {
  const empty = () => ({
    totalWos: 0,
    openWos: 0,
    stoppages: 0,
    lastWoAt: null as Date | null,
    activePms: 0,
    nextPmDue: null as Date | null,
  });
  const map = new Map<string, ReturnType<typeof empty>>();
  for (const a of assets) map.set(a.id, empty());
  const ids = assets.map((a) => a.id);
  if (ids.length === 0) return map;

  const [woAgg, openAgg, paroAgg, pmAgg] = await Promise.all([
    prisma.workOrder.groupBy({
      by: ['asset_id'],
      where: { asset_id: { in: ids }, status: { not: 'ANULADO' } },
      _count: { id: true },
      _max: { created_at: true, completed_at: true },
    }),
    prisma.workOrder.groupBy({
      by: ['asset_id'],
      where: { asset_id: { in: ids }, status: { in: [...OPEN_WO_STATUSES] } },
      _count: { id: true },
    }),
    prisma.workOrder.groupBy({
      by: ['asset_id'],
      where: { asset_id: { in: ids }, machine_stopped: true, status: { not: 'ANULADO' } },
      _count: { id: true },
    }),
    prisma.maintenancePlan.groupBy({
      by: ['asset_id'],
      where: { asset_id: { in: ids }, is_active: true },
      _count: { id: true },
      _min: { next_due_date: true },
    }),
  ]);

  for (const g of woAgg) {
    const s = map.get(g.asset_id);
    if (!s) continue;
    s.totalWos = g._count.id;
    s.lastWoAt = g._max.completed_at ?? g._max.created_at;
  }
  for (const g of openAgg) {
    const s = map.get(g.asset_id);
    if (s) s.openWos = g._count.id;
  }
  for (const g of paroAgg) {
    const s = map.get(g.asset_id);
    if (s) s.stoppages = g._count.id;
  }
  for (const g of pmAgg) {
    const s = map.get(g.asset_id);
    if (!s) continue;
    s.activePms = g._count.id;
    s.nextPmDue = g._min.next_due_date;
  }
  return map;
}

/** Parsea el campo `parts` (JSON string o array) → lista {item_id, quantity}. */
function parseParts(raw: unknown): { item_id: string; quantity: number }[] | null {
  if (raw == null || raw === '') return null;
  let arr: unknown[] = [];
  if (typeof raw === 'string') {
    try {
      arr = JSON.parse(raw);
    } catch {
      return null;
    }
  } else if (Array.isArray(raw)) {
    arr = raw;
  } else {
    return null;
  }
  const out: { item_id: string; quantity: number }[] = [];
  for (const p of arr) {
    if (!p || typeof p !== 'object') continue;
    const item_id = (p as any).item_id;
    const qty = Number((p as any).quantity);
    if (item_id && Number.isFinite(qty) && qty > 0) {
      out.push({ item_id: String(item_id), quantity: qty });
    }
  }
  return out;
}

async function loadZoneForSection(zoneId: string) {
  return prisma.zone.findUnique({
    where: { id: zoneId },
    include: { sections: { orderBy: { name: 'asc' } } },
  });
}

/** «AAAA-MM-DD» → fecha (medianoche UTC, columna DATE). Vacío → null; inválido → undefined (se ignora). */
function parseWarrantyDate(raw: unknown): Date | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw));
  if (!match) return undefined;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export const getAssetMetrics = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    
    const asset = await prisma.asset.findUnique({ where: { id } });
    if (!asset) {
      res.status(404).json({ error: 'Activo no encontrado' });
      return;
    }

    const workOrders = await prisma.workOrder.findMany({
      where: { asset_id: id, status: 'FINALIZADO' },
      orderBy: { created_at: 'asc' },
      include: {
        assigned_technicians: {
          select: { name: true }
        },
        failure_problem: { select: { id: true, name: true } },
        failure_cause: { select: { id: true, name: true } },
        failure_remedy: { select: { id: true, name: true } },
      }
    });

    const correctiveOrders = workOrders.filter(wo => wo.maintenance_type === 'CORRECTIVO');
    
    let totalRepairTimeMs = 0;
    let repairCount = 0;

    correctiveOrders.forEach(wo => {
      const end = wo.completed_at ? new Date(wo.completed_at).getTime() : 0;
      const start = wo.started_at ? new Date(wo.started_at).getTime() : new Date(wo.created_at).getTime();
      let repairTimeMs = Number(wo.accumulated_time_ms);
      if (!repairTimeMs || repairTimeMs <= 0) {
        if (end && end > start) {
          repairTimeMs = end - start;
        } else {
          repairTimeMs = 0;
        }
      }
      
      if (repairTimeMs > 0) {
        totalRepairTimeMs += repairTimeMs;
        repairCount++;
      }
    });

    const mttr_hours = repairCount > 0 ? (totalRepairTimeMs / repairCount) / (1000 * 60 * 60) : 0;

    let totalTimeBetweenFailuresMs = 0;
    let failureCountForMtbf = 0;
    
    if (correctiveOrders.length >= 2) {
       for (let i = 1; i < correctiveOrders.length; i++) {
          const prev = correctiveOrders[i-1];
          const curr = correctiveOrders[i];
          const prevEnd = prev.completed_at ? new Date(prev.completed_at).getTime() : new Date(prev.created_at).getTime();
          const currStart = new Date(curr.created_at).getTime();
          if (currStart > prevEnd) {
             totalTimeBetweenFailuresMs += (currStart - prevEnd);
             failureCountForMtbf++;
          }
       }
    }
    const mtbf_hours = failureCountForMtbf > 0 ? (totalTimeBetweenFailuresMs / failureCountForMtbf) / (1000 * 60 * 60) : 0;

    const monthly_stats: any[] = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
       const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
       monthly_stats.push({
          month: d.getMonth(),
          year: d.getFullYear(),
          label: d.toLocaleString('es-ES', { month: 'short' }).toUpperCase(),
          failures: 0,
          downtime: 0
       });
    }

    correctiveOrders.forEach(wo => {
       const woDate = new Date(wo.created_at);
       const stat = monthly_stats.find(m => m.month === woDate.getMonth() && m.year === woDate.getFullYear());
       if (stat) {
          stat.failures++;
          const end = wo.completed_at ? new Date(wo.completed_at).getTime() : 0;
          const start = wo.started_at ? new Date(wo.started_at).getTime() : woDate.getTime();
          if (end > start) {
              stat.downtime += (end - start) / (1000 * 60 * 60);
          }
       }
    });

    // Fallas RCA más frecuentes
    const rcaCounts = new Map<string, { problem: string; cause: string | null; count: number }>();
    for (const wo of correctiveOrders) {
      if (!wo.failure_problem) continue;
      const key = `${wo.failure_problem.id}|${wo.failure_cause?.id || ''}`;
      const existing = rcaCounts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        rcaCounts.set(key, {
          problem: wo.failure_problem.name,
          cause: wo.failure_cause?.name || null,
          count: 1,
        });
      }
    }
    const top_failures = Array.from(rcaCounts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    // PMs próximos (próximos 60 días o vencidos)
    const horizon = new Date();
    horizon.setDate(horizon.getDate() + 60);
    const upcoming_pms = await prisma.maintenancePlan.findMany({
      where: {
        asset_id: id,
        is_active: true,
        next_due_date: { lte: horizon },
      },
      orderBy: { next_due_date: 'asc' },
      take: 8,
      select: {
        id: true,
        title: true,
        next_due_date: true,
        frequency_type: true,
        frequency_value: true,
      },
    });

    // Stock crítico de repuestos ligados a planes de este activo
    const planItems = await prisma.planItem.findMany({
      where: { maintenance_plan: { asset_id: id } },
      include: {
        item: {
          select: {
            id: true,
            name: true,
            internal_code: true,
            stock: true,
            minimum_inventory: true,
            uom: true,
          },
        },
      },
    });
    const criticalMap = new Map<string, typeof planItems[0]['item']>();
    for (const pi of planItems) {
      if (pi.item.stock <= pi.item.minimum_inventory) {
        criticalMap.set(pi.item.id, pi.item);
      }
    }
    const critical_stock = Array.from(criticalMap.values()).slice(0, 10);

    // Costo acumulado de refacciones consumidas en OTs de este activo
    const partTx = await prisma.inventoryTransaction.findMany({
      where: {
        amount: { lt: 0 },
        work_order: { asset_id: id },
      },
      include: {
        item: { select: { purchase_cost: true } },
      },
    });
    const parts_cost_total = partTx.reduce((sum, tx) => {
      const qty = Math.abs(tx.amount);
      return sum + qty * resolvePartsUnitCost(tx);
    }, 0);

    // Últimas OT (cualquier estado) para vista rápida
    const recent_orders = await prisma.workOrder.findMany({
      where: { asset_id: id },
      orderBy: { created_at: 'desc' },
      take: 8,
      select: {
        id: true,
        folio: true,
        title: true,
        status: true,
        maintenance_type: true,
        priority: true,
        created_at: true,
        completed_at: true,
      },
    });

    res.json({
      mttr_hours: parseFloat(mttr_hours.toFixed(2)),
      mtbf_hours: parseFloat(mtbf_hours.toFixed(2)),
      monthly_stats,
      history: workOrders.slice(-10).reverse(),
      overview: {
        recent_orders,
        top_failures,
        upcoming_pms,
        critical_stock,
        parts_cost_total: parseFloat(parts_cost_total.toFixed(2)),
        asset_price: asset.price ?? 0,
        total_cost: parseFloat(((asset.price ?? 0) + parts_cost_total).toFixed(2)),
      },
    });
  } catch (error) {
    console.error('Error fetching asset metrics', error);
    res.status(500).json({ error: 'Error al obtener métricas del activo' });
  }
};
export const getAssets = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit, q, zoneId, zoneSectionId, status, critical, includeObsolete, categoryId, parentId, rootOnly } = req.query;
    const and: Record<string, unknown>[] = [];
    if (parentId) and.push({ parent_id: String(parentId) });
    if (rootOnly === 'true' || rootOnly === '1') and.push({ parent_id: null });
    if (zoneId) and.push({ zone_id: String(zoneId) });
    if (zoneSectionId) and.push({ zone_section_id: String(zoneSectionId) });
    if (categoryId) and.push({ category_id: String(categoryId) });
    if (status) and.push({ status: String(status) });
    if (critical === 'true' || critical === '1') and.push({ is_critical: true });
    else if (critical === 'false' || critical === '0') and.push({ is_critical: false });
    // Obsoletos ocultos por defecto (solo se muestran si se pide explícitamente).
    if (includeObsolete !== 'true' && includeObsolete !== '1') and.push({ is_obsolete: false });
    if (q) {
      const term = String(q).trim();
      if (term) {
        and.push({
          OR: [
            { name: { contains: term, mode: 'insensitive' } },
            { internal_code: { contains: term, mode: 'insensitive' } },
            { brand: { contains: term, mode: 'insensitive' } },
            { model: { contains: term, mode: 'insensitive' } },
          ],
        });
      }
    }
    // Filtro por campo personalizado (M-8): ?cf=<clave>&cfv=<valor>.
    const cfWhere = await customFieldWhere(req.query, 'ASSET');
    if (cfWhere) and.push(cfWhere);
    const where = and.length ? { AND: and } : {};
    const wantsPage = page != null || limit != null;

    if (wantsPage) {
      const pageNum = Math.max(1, parseInt(String(page || '1'), 10) || 1);
      const limitNum = Math.min(200, Math.max(1, parseInt(String(limit || '20'), 10) || 20));
      const [total, assets] = await Promise.all([
        prisma.asset.count({ where }),
        prisma.asset.findMany({
          where,
          include: assetInclude,
          orderBy: { name: 'asc' },
          skip: (pageNum - 1) * limitNum,
          take: limitNum,
        }),
      ]);
      const stats = await attachAssetStats(assets);
      res.json({
        data: assets.map((a) => ({ ...a, stats: stats.get(a.id) })),
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.max(1, Math.ceil(total / limitNum)),
      });
      return;
    }

    const assets = await prisma.asset.findMany({
      where,
      include: assetInclude,
      orderBy: { name: 'asc' },
    });
    const stats = await attachAssetStats(assets);
    res.json(assets.map((a) => ({ ...a, stats: stats.get(a.id) })));
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener activos' });
  }
};

export const getAssetById = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const asset = await prisma.asset.findUnique({
      where: { id },
      include: assetInclude,
    });
    if (!asset) {
      res.status(404).json({ error: 'Activo no encontrado' });
      return;
    }
    res.json({ ...asset, depreciation: computeDepreciation(asset) });
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener activo' });
  }
};

const MAX_CODE_RETRIES = 5;

export const createAsset = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      zone_id,
      vendor_id,
      price,
      name,
      brand,
      model,
      serial_number,
      description,
      status,
      section,
      zone_section_id,
      asset_kind,
      category_id,
      is_critical,
       acquisition_date,
       useful_life_years,
       residual_value,
       warranty_until,
       warranty_notes,
       plan_x,
       plan_y,
      is_obsolete,
      parts,
    } = req.body;
    const parentId = parseParentInput(req.body.parent_id) ?? null;
    const missingField = await missingRequiredField('ASSET', req.body, (req as any).files);
    if (missingField) {
      res.status(400).json({ error: missingField });
      return;
    }

    if (!name || !String(name).trim()) {
      res.status(400).json({ error: 'El nombre del equipo es obligatorio' });
      return;
    }

    if (!zone_id) {
      res.status(400).json({ error: 'La zona (zone_id) es obligatoria' });
      return;
    }

    const kind = normalizeAssetKind(asset_kind);
    if (kind === undefined || kind === null) {
      res.status(400).json({ error: 'Debes indicar si es Activo fijo o Controlable' });
      return;
    }

    const zone = await loadZoneForSection(zone_id);
    if (!zone) {
      res.status(400).json({ error: 'La zona indicada no existe' });
      return;
    }

    const parentError = await checkParent(null, parentId);
    if (parentError) {
      res.status(400).json({ error: parentError });
      return;
    }

    const sectionResult = resolveAssetZoneSection({
      zone,
      zoneSectionIdInput: zone_section_id,
      sectionInput: section,
    });
    if ('error' in sectionResult) {
      res.status(400).json({ error: sectionResult.error });
      return;
    }

    const files = req.files as { [fieldname: string]: Express.Multer.File[] };
    const image_url = files?.['image']
      ? `/uploads/assets/${files['image'][0].filename}`
      : undefined;
    const document_url = files?.['document']
      ? `/uploads/assets/${files['document'][0].filename}`
      : undefined;

    let newAsset = null;
    let lastError: unknown = null;

    for (let attempt = 0; attempt < MAX_CODE_RETRIES; attempt++) {
      try {
        newAsset = await prisma.$transaction(
          async (tx) => {
            const internal_code = await generateAssetInternalCode({
              name: String(name),
              zoneId: zone_id,
              section: sectionResult.section,
              assetKind: kind,
              tx,
            });

            const assetData: Prisma.AssetCreateInput = {
              internal_code,
              name: String(name).trim(),
              brand,
              model,
              serial_number: serial_number || null,
              description: description || null,
              status,
              price: price ? parseFloat(price) : null,
              acquisition_date: acquisition_date ? new Date(acquisition_date) : null,
              useful_life_years: useful_life_years ? parseInt(String(useful_life_years), 10) : null,
              residual_value: residual_value === undefined || residual_value === null || residual_value === '' ? null : parseFloat(String(residual_value)),
              warranty_until: parseWarrantyDate(warranty_until) ?? null,
              warranty_notes: warranty_notes ? String(warranty_notes).trim().slice(0, 500) || null : null,
              plan_x: plan_x === undefined || plan_x === null || plan_x === '' ? null : parseFloat(String(plan_x)),
              plan_y: plan_y === undefined || plan_y === null || plan_y === '' ? null : parseFloat(String(plan_y)),
              section: sectionResult.section,
              asset_kind: kind,
              ...(category_id ? { category: { connect: { id: String(category_id) } } } : {}),
              is_critical: is_critical === 'true' || is_critical === '1' || is_critical === true,
              is_obsolete: is_obsolete === 'true' || is_obsolete === '1' || is_obsolete === true,
              zone: { connect: { id: zone_id } },
              ...(parentId ? { parent: { connect: { id: parentId } } } : {}),
            };

            if (sectionResult.zone_section_id) {
              assetData.zone_section = { connect: { id: sectionResult.zone_section_id } };
            }
            if (vendor_id) {
              assetData.vendor = { connect: { id: vendor_id } };
            }
            if (image_url) assetData.image_url = image_url;
            if (document_url) assetData.document_url = document_url;

            return tx.asset.create({
              data: assetData,
              include: assetInclude,
            });
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
        );
        break;
      } catch (err: any) {
        lastError = err;
        if (err?.code === 'P2002') continue;
        throw err;
      }
    }

    if (!newAsset) {
      console.error('Create Asset Error (code collision):', lastError);
      res.status(400).json({ error: 'El código interno ya existe; reintenta' });
      return;
    }

    await writeAuditLog({
      userId: (req as AuthRequest).user?.userId,
      action: 'ASSET_CREATE',
      entity: 'Asset',
      entityId: newAsset.id,
      summary: `Equipo ${newAsset.internal_code} · ${newAsset.name} creado`,
    });

    // Refacciones del activo
    const partsList = parseParts(parts);
    if (partsList) {
      await prisma.assetPart.createMany({
        data: partsList.map((p) => ({ asset_id: newAsset.id, item_id: p.item_id, quantity: p.quantity })),
      });
    }

    emitRefresh('refresh_assets');
    res.status(201).json(newAsset);
  } catch (error: any) {
    console.error('Create Asset Error:', error);
    if (error.code === 'P2002') {
      res.status(400).json({ error: 'El internal_code ya existe' });
      return;
    }
    res.status(500).json({ error: 'Error al crear activo' });
  }
};

export const updateAsset = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const {
      zone_id,
      vendor_id,
      price,
      name,
      brand,
      model,
      serial_number,
      description,
      status,
      section,
      zone_section_id,
      asset_kind,
      category_id,
      is_critical,
       acquisition_date,
       useful_life_years,
       residual_value,
       warranty_until,
       warranty_notes,
       plan_x,
       plan_y,
      is_obsolete,
      parts,
    } = req.body;

    const existing = await prisma.asset.findUnique({
      where: { id },
      include: { zone: true, parent: { select: { id: true, name: true, internal_code: true } } },
    });
    if (!existing) {
      res.status(404).json({ error: 'Activo no encontrado' });
      return;
    }

    // Jerarquía: undefined = sin cambio; null = pasa a equipo principal.
    const parentInput = parseParentInput(req.body.parent_id);
    const parentChanged = parentInput !== undefined && parentInput !== existing.parent_id;
    let newParent: { id: string; name: string; internal_code: string } | null = null;
    if (parentChanged && parentInput) {
      const parentError = await checkParent(id, parentInput);
      if (parentError) {
        res.status(400).json({ error: parentError });
        return;
      }
      newParent = await prisma.asset.findUnique({ where: { id: parentInput }, select: { id: true, name: true, internal_code: true } });
    }
    const moveNote = typeof req.body.move_note === 'string' ? req.body.move_note.trim().slice(0, 300) : '';

    let nextZoneId = existing.zone_id;
    if (zone_id) {
      const zoneCheck = await prisma.zone.findUnique({ where: { id: zone_id } });
      if (!zoneCheck) {
        res.status(400).json({ error: 'La zona indicada no existe' });
        return;
      }
      nextZoneId = zoneCheck.id;
    }

    if (!nextZoneId) {
      res.status(400).json({ error: 'La zona (zone_id) es obligatoria' });
      return;
    }

    const zone = await loadZoneForSection(nextZoneId);
    if (!zone) {
      res.status(400).json({ error: 'La zona indicada no existe' });
      return;
    }

    const sectionResult = resolveAssetZoneSection({
      zone,
      zoneSectionIdInput: zone_section_id,
      sectionInput: section,
      existingZoneSectionId: existing.zone_section_id,
      existingSection: existing.section,
      isUpdate: true,
    });
    if ('error' in sectionResult) {
      res.status(400).json({ error: sectionResult.error });
      return;
    }

    let nextKind: AssetKind = existing.asset_kind;
    if (asset_kind !== undefined) {
      const kind = normalizeAssetKind(asset_kind);
      if (kind === null || kind === undefined) {
        res.status(400).json({ error: 'Debes indicar si es Activo fijo o Controlable' });
        return;
      }
      nextKind = kind;
    }

    const nextName = name !== undefined ? String(name).trim() : existing.name;
    if (!nextName) {
      res.status(400).json({ error: 'El nombre del equipo es obligatorio' });
      return;
    }

    const nameChanged =
      normalizeEquipmentName(nextName) !== normalizeEquipmentName(existing.name);
    const zoneChanged = nextZoneId !== existing.zone_id;
    const sectionChanged =
      sectionResult.section !== existing.section ||
      sectionResult.zone_section_id !== existing.zone_section_id;
    const kindChanged = nextKind !== existing.asset_kind;
    const shouldRegenerateCode =
      nameChanged || zoneChanged || sectionChanged || kindChanged;

    const files = req.files as { [fieldname: string]: Express.Multer.File[] };

    let updatedAsset = null;
    let lastError: unknown = null;
    const attempts = shouldRegenerateCode ? MAX_CODE_RETRIES : 1;

    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        updatedAsset = await prisma.$transaction(
          async (tx) => {
            const assetData: Prisma.AssetUpdateInput = {
              section: sectionResult.section,
              asset_kind: nextKind,
              name: nextName,
              zone_section: sectionResult.zone_section_id
                ? { connect: { id: sectionResult.zone_section_id } }
                : { disconnect: true },
            };
            if (acquisition_date !== undefined) assetData.acquisition_date = acquisition_date ? new Date(acquisition_date) : null;
            if (category_id !== undefined) {
              assetData.category = category_id ? { connect: { id: String(category_id) } } : { disconnect: true };
            }
            if (useful_life_years !== undefined) assetData.useful_life_years = useful_life_years ? parseInt(String(useful_life_years), 10) : null;
            if (residual_value !== undefined) assetData.residual_value = residual_value === null || residual_value === '' ? null : parseFloat(String(residual_value));
            if (warranty_until !== undefined) {
              const nextWarranty = parseWarrantyDate(warranty_until) ?? null;
              assetData.warranty_until = nextWarranty;
              // Fecha nueva: se vuelve a avisar 30 días antes.
              if ((nextWarranty?.getTime() ?? null) !== (existing.warranty_until?.getTime() ?? null)) assetData.warranty_notified_at = null;
            }
            if (warranty_notes !== undefined) assetData.warranty_notes = warranty_notes ? String(warranty_notes).trim().slice(0, 500) || null : null;
            if (plan_x !== undefined) assetData.plan_x = plan_x === null || plan_x === '' ? null : parseFloat(String(plan_x));
            if (plan_y !== undefined) assetData.plan_y = plan_y === null || plan_y === '' ? null : parseFloat(String(plan_y));
            if (brand) assetData.brand = brand;
            if (model) assetData.model = model;
            if (serial_number !== undefined) assetData.serial_number = serial_number || null;
            if (description !== undefined) assetData.description = description || null;
            if (status) assetData.status = status;
            if (is_critical !== undefined) {
              assetData.is_critical = is_critical === 'true' || is_critical === '1' || is_critical === true;
            }
            if (is_obsolete !== undefined) {
              assetData.is_obsolete = is_obsolete === 'true' || is_obsolete === '1' || is_obsolete === true;
            }
            if (price !== undefined) assetData.price = price ? parseFloat(price) : null;
            if (zone_id) assetData.zone = { connect: { id: zone_id } };
            if (vendor_id !== undefined) {
              assetData.vendor = vendor_id
                ? { connect: { id: vendor_id } }
                : { disconnect: true };
            }
            if (files?.['image']) {
              assetData.image_url = `/uploads/assets/${files['image'][0].filename}`;
            }
            if (files?.['document']) {
              assetData.document_url = `/uploads/assets/${files['document'][0].filename}`;
            }
            if (parentChanged) {
              assetData.parent = newParent ? { connect: { id: newParent.id } } : { disconnect: true };
              await tx.assetMove.create({
                data: {
                  asset_id: id,
                  from_parent_id: existing.parent?.id ?? null,
                  from_parent_name: existing.parent ? `${existing.parent.internal_code} · ${existing.parent.name}` : null,
                  to_parent_id: newParent?.id ?? null,
                  to_parent_name: newParent ? `${newParent.internal_code} · ${newParent.name}` : null,
                  note: moveNote || null,
                  moved_by_id: req.user?.userId ?? null,
                },
              });
            }

            if (shouldRegenerateCode) {
              assetData.internal_code = await generateAssetInternalCode({
                name: nextName,
                zoneId: nextZoneId!,
                section: sectionResult.section,
                assetKind: nextKind,
                excludeAssetId: id,
                previousCode: existing.internal_code,
                previousName: existing.name,
                previousZoneId: existing.zone_id,
                tx,
              });
            }

            return tx.asset.update({
              where: { id },
              data: assetData,
              include: assetInclude,
            });
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
        );
        break;
      } catch (err: any) {
        lastError = err;
        if (shouldRegenerateCode && err?.code === 'P2002') continue;
        throw err;
      }
    }

    if (!updatedAsset) {
      console.error('Update Asset Error (code collision):', lastError);
      res.status(400).json({ error: 'El código interno ya existe; reintenta' });
      return;
    }

    if (parentChanged) {
      const from = existing.parent ? existing.parent.name : 'equipo principal';
      const to = newParent ? newParent.name : 'equipo principal';
      await writeAuditLog({
        userId: req.user?.userId,
        action: 'ASSET_PARENT_CHANGED',
        entity: 'Asset',
        entityId: id,
        summary: `${existing.internal_code} · ${existing.name}: ${from} → ${to}${moveNote ? ` (${moveNote})` : ''}`,
      });
    }

    // Historial del activo: qué campos cambiaron (antes → después).
    const assetChanges = diffRecords(
      existing as unknown as Record<string, unknown>,
      updatedAsset as unknown as Record<string, unknown>,
      ASSET_AUDIT_LABELS
    );
    if (assetChanges.length > 0) {
      await writeAuditLog({
        userId: req.user?.userId,
        action: 'ASSET_UPDATE',
        entity: 'Asset',
        entityId: id,
        summary: `Equipo ${updatedAsset.internal_code} actualizado (${assetChanges.length} campo${assetChanges.length === 1 ? '' : 's'})`,
        meta: { changes: assetChanges as unknown as Prisma.InputJsonValue },
      });
    }

    // Refacciones del activo (reemplaza la lista)
    const partsList = parseParts(parts);
    if (partsList) {
      await prisma.assetPart.deleteMany({ where: { asset_id: id } });
      await prisma.assetPart.createMany({
        data: partsList.map((p) => ({ asset_id: id, item_id: p.item_id, quantity: p.quantity })),
      });
    }

    emitRefresh('refresh_assets');
    res.json(updatedAsset);
  } catch (error) {
    console.error('Update Asset Error:', error);
    res.status(500).json({ error: 'Error al actualizar activo' });
  }
};

export const deleteAsset = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    // Los componentes quedan como equipos principales; se deja constancia en su historial.
    await prisma.$transaction(async (tx) => {
      const parent = await tx.asset.findUnique({ where: { id }, select: { name: true, internal_code: true } });
      const kids = await tx.asset.findMany({ where: { parent_id: id }, select: { id: true } });
      if (parent && kids.length) {
        await tx.assetMove.createMany({
          data: kids.map((kid) => ({
            asset_id: kid.id,
            from_parent_id: id,
            from_parent_name: `${parent.internal_code} · ${parent.name}`,
            to_parent_id: null,
            to_parent_name: null,
            note: 'El equipo padre se eliminó',
          })),
        });
      }
      await tx.asset.delete({ where: { id } });
    });
    emitRefresh('refresh_assets');
    res.json({ message: 'Activo eliminado correctamente' });
  } catch (error) {
    res.status(500).json({ error: 'Error al eliminar activo' });
  }
};

// ===== Costos por línea / sección (Explorador de Líneas y Costos) =====

function parseYmdLocal(raw: unknown, endOfDay: boolean): Date | null {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) return null;
  const [y, m, d] = raw.trim().split('-').map(Number);
  if (!y || !m || !d) return null;
  return endOfDay
    ? new Date(y, m - 1, d, 23, 59, 59, 999)
    : new Date(y, m - 1, d, 0, 0, 0, 0);
}

const ymd = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Árbol Zona → Sección → Activo con el gasto (repuestos consumidos en OTs)
 * dentro del rango de fechas. Sin paginación: pensado para el explorador visual.
 */
export const getLineCosts = async (req: Request, res: Response): Promise<void> => {
  try {
    const now = new Date();
    const defaultStart = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
    const defaultEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    const start = parseYmdLocal(req.query.startDate, false) || defaultStart;
    const end = parseYmdLocal(req.query.endDate, true) || defaultEnd;
    const includeObsolete = req.query.includeObsolete === 'true' || req.query.includeObsolete === '1';

    const [zones, assets, transactions, settings] = await Promise.all([
      prisma.zone.findMany({
        include: { sections: { orderBy: { name: 'asc' } } },
        orderBy: { name: 'asc' },
      }),
      prisma.asset.findMany({
        where: includeObsolete ? {} : { is_obsolete: false },
        select: {
          id: true,
          internal_code: true,
          name: true,
          brand: true,
          model: true,
          serial_number: true,
          status: true,
          section: true,
          asset_kind: true,
          is_obsolete: true,
          is_critical: true,
          zone_id: true,
          zone_section_id: true,
          price: true,
          image_url: true,
          vendor: { select: { name: true } },
          parts: {
            select: {
              id: true,
              quantity: true,
              item: { select: { id: true, name: true, internal_code: true, stock: true, purchase_cost: true, uom: true } },
            },
          },
        },
        orderBy: [{ is_critical: 'desc' }, { name: 'asc' }],
      }),
      prisma.inventoryTransaction.findMany({
        where: {
          created_at: { gte: start, lte: end },
          amount: { lt: 0 },
          work_order_id: { not: null },
        },
        select: {
          amount: true,
          unit_cost: true,
          work_order_id: true,
          work_order: { select: { asset_id: true } },
          item: { select: { purchase_cost: true } },
        },
      }),
      prisma.systemSettings.findFirst({
        select: { line_costs_visible_zones: true },
      }),
    ]);

    // Configuración global de líneas visibles (editada solo por Admin).
    const visibleZoneIds = Array.isArray(settings?.line_costs_visible_zones)
      ? (settings.line_costs_visible_zones as string[])
      : null;

    // Gasto por activo: costo = |cantidad| × costo unitario (snapshot congelado).
    const perAsset = new Map<string, { cost: number; wos: Set<string> }>();
    for (const tx of transactions) {
      const assetId = tx.work_order?.asset_id;
      if (!assetId) continue;
      const cost = Math.abs(tx.amount) * resolvePartsUnitCost(tx);
      let agg = perAsset.get(assetId);
      if (!agg) {
        agg = { cost: 0, wos: new Set() };
        perAsset.set(assetId, agg);
      }
      agg.cost += cost;
      if (tx.work_order_id) agg.wos.add(tx.work_order_id);
    }

    const tree = zones.map((zone) => {
      const sections = zone.sections.map((s) => ({
        id: s.id,
        name: s.name,
        cost: 0,
        assetValue: 0,
        woCount: 0,
        assetCount: 0,
        assets: [] as any[],
      }));
      const sectionById = new Map(sections.map((s) => [s.id, s]));
      const noneSection = {
        id: '__none__',
        name: 'Sin sección',
        cost: 0,
        assetValue: 0,
        woCount: 0,
        assetCount: 0,
        assets: [] as any[],
      };

      let zoneCost = 0;
      let zoneAssetValue = 0;
      let zoneAssetCount = 0;
      const zoneWos = new Set<string>();

      for (const a of assets) {
        if (a.zone_id !== zone.id) continue;
        const agg = perAsset.get(a.id);
        const cost = agg ? round2(agg.cost) : 0;
        const woCount = agg ? agg.wos.size : 0;
        const assetValue = a.price ?? 0;
        const node = { ...a, cost, woCount, assetValue };

        zoneAssetCount += 1;
        zoneCost += cost;
        zoneAssetValue += assetValue;
        if (agg) agg.wos.forEach((w) => zoneWos.add(w));

        const sec = a.zone_section_id ? sectionById.get(a.zone_section_id) : undefined;
        if (sec) {
          sec.assets.push(node);
          sec.cost += cost;
          sec.assetValue += assetValue;
          sec.woCount += woCount;
          sec.assetCount += 1;
        } else {
          noneSection.assets.push(node);
          noneSection.cost += cost;
          noneSection.assetValue += assetValue;
          noneSection.woCount += woCount;
          noneSection.assetCount += 1;
        }
      }

      const finalSections = sections
        .filter((s) => s.assetCount > 0)
        .map((s) => ({ ...s, cost: round2(s.cost), assetValue: round2(s.assetValue) }));
      if (noneSection.assetCount > 0) {
        finalSections.push({ ...noneSection, cost: round2(noneSection.cost), assetValue: round2(noneSection.assetValue) });
      }

      return {
        id: zone.id,
        name: zone.name,
        has_sections: zone.has_sections,
        assetCount: zoneAssetCount,
        woCount: zoneWos.size,
        cost: round2(zoneCost),
        assetValue: round2(zoneAssetValue),
        sections: finalSections,
      };
    });

    res.json({ startDate: ymd(start), endDate: ymd(end), visibleZoneIds, zones: tree });
  } catch (error) {
    console.error('Error fetching line costs', error);
    res.status(500).json({ error: 'Error al obtener costos por línea' });
  }
};

/** Guarda la configuración global de líneas visibles (solo Admin). */
export const updateLineCostsVisibleZones = async (req: Request, res: Response): Promise<void> => {
  try {
    const zoneIds = req.body?.zoneIds;
    if (!Array.isArray(zoneIds)) {
      res.status(400).json({ error: 'zoneIds debe ser un arreglo de ids' });
      return;
    }
    const clean = zoneIds.filter((z): z is string => typeof z === 'string');

    let settings = await prisma.systemSettings.findFirst();
    if (!settings) {
      settings = await prisma.systemSettings.create({ data: { line_costs_visible_zones: clean } });
    } else {
      settings = await prisma.systemSettings.update({
        where: { id: settings.id },
        data: { line_costs_visible_zones: clean },
      });
    }

    res.json({ success: true, visibleZoneIds: clean });
  } catch (error) {
    console.error('Error updating line costs visible zones', error);
    res.status(500).json({ error: 'Error al guardar la configuración de líneas visibles' });
  }
};
/** GET /api/assets/depreciation/summary — valor del parque por zona. */
export const getDepreciationSummary = async (_req: Request, res: Response): Promise<void> => {
  try {
    const assets = await prisma.asset.findMany({
      where: { is_obsolete: false },
      select: {
        id: true,
        price: true,
        acquisition_date: true,
        useful_life_years: true,
        residual_value: true,
        zone: { select: { id: true, name: true } },
      },
    });

    const totals = { cost: 0, book_value: 0, accumulated: 0, monthly: 0, assets: assets.length, configured: 0 };
    const byZone = new Map<string, { zone: string; cost: number; book_value: number; accumulated: number; assets: number }>();

    for (const asset of assets) {
      const dep = computeDepreciation(asset);
      if (!dep.configured) continue;
      totals.cost += dep.cost ?? 0;
      totals.book_value += dep.book_value ?? 0;
      totals.accumulated += dep.accumulated;
      totals.monthly += dep.monthly;
      totals.configured += 1;

      const key = asset.zone?.id ?? 'none';
      const current = byZone.get(key) ?? {
        zone: asset.zone?.name ?? 'Sin zona',
        cost: 0,
        book_value: 0,
        accumulated: 0,
        assets: 0,
      };
      current.cost += dep.cost ?? 0;
      current.book_value += dep.book_value ?? 0;
      current.accumulated += dep.accumulated;
      current.assets += 1;
      byZone.set(key, current);
    }

    res.json({
      totals,
      zones: [...byZone.values()].sort((a, b) => b.book_value - a.book_value),
    });
  } catch (error) {
    console.error('Error calculando depreciación:', error);
    res.status(500).json({ error: 'No se pudo calcular la depreciación' });
  }
};