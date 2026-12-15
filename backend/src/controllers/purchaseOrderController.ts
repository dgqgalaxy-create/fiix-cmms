import { randomUUID } from 'crypto';
import { parseQty } from '../utils/qtyMode';
import { Response } from 'express';
import fs from 'fs';
import path from 'path';
import { AuthRequest } from '../middlewares/authMiddleware';
import prisma from '../config/prisma';
import { emitRefresh } from '../utils/socket';
import { writeAuditLog } from '../utils/auditLog';
import { parseDateInput } from '../utils/parseDateInput';
import { buildLowStockDraftPlan } from '../utils/lowStockDraftPlan';
import { isUuid } from '../middlewares/uuidParams';
import {
  OPEN_PURCHASE_STATUSES,
  getOnOrderByItem,
  notifyPurchaseReceivedForWorkOrder,
  plantTodayStart,
} from '../utils/purchaseInsights';

/**
 * Valida la orden de trabajo a ligar con la compra. `undefined` = no se envió;
 * `null` = quitar la liga. Lanza 400 si no existe o está anulada.
 */
async function resolveWorkOrderLink(raw: unknown): Promise<{ id: string; folio: number } | null | undefined> {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  if (!isUuid(raw)) throw Object.assign(new Error('Orden de trabajo inválida'), { status: 400 });
  const wo = await prisma.workOrder.findUnique({ where: { id: String(raw) }, select: { id: true, folio: true, status: true } });
  if (!wo) throw Object.assign(new Error('La orden de trabajo no existe'), { status: 400 });
  if (wo.status === 'ANULADO') throw Object.assign(new Error('No se puede ligar una compra a una orden anulada'), { status: 400 });
  return { id: wo.id, folio: wo.folio };
}

/** Anota en la bitácora de la orden que se le ligó una compra. */
async function logWorkOrderLink(workOrderId: string, poFolio: number, actor: { id?: string; name?: string | null }) {
  await prisma.auditLog.create({
    data: {
      user_id: actor.id ?? null,
      user_name: actor.name ?? null,
      action: 'WO_PURCHASE_LINKED',
      entity: 'work_order',
      entity_id: workOrderId,
      summary: `Compra PO-${poFolio} ligada a la orden`,
    },
  });
}

const poDetailInclude = {
  vendor: true,
  created_by: {
    select: { id: true, name: true, email: true, role: true },
  },
  items: {
    include: {
      item: true,
    },
  },
  documents: {
    orderBy: { created_at: 'desc' as const },
    include: { uploaded_by: { select: { id: true, name: true } } },
  },
  work_order: { select: { id: true, folio: true, title: true, status: true } },
};

export const getPurchaseOrders = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { page, limit, status, q, late, work_order_id } = req.query;
    const and: Record<string, unknown>[] = [];

    if (status && status !== 'TODOS') and.push({ status: String(status) });
    // Atrasadas: abiertas con fecha esperada anterior a hoy (día de planta).
    if (late === '1') {
      and.push({ status: { in: [...OPEN_PURCHASE_STATUSES] } });
      and.push({ expected_date: { not: null, lt: plantTodayStart() } });
    }
    if (isUuid(work_order_id)) and.push({ work_order_id: String(work_order_id) });
    if (q) {
      const term = String(q).trim();
      if (term) {
        const woMatch = /^(?:fol|wo)-?(\d+)$/i.exec(term);
        const folioNum = woMatch ? NaN : Number(term.replace(/^po-?/i, ''));
        and.push({
          OR: [
            ...(Number.isFinite(folioNum) && folioNum > 0 ? [{ folio: folioNum }] : []),
            // «FOL-0055»: compras ligadas a esa orden de trabajo.
            ...(woMatch ? [{ work_order: { folio: Number(woMatch[1]) } }] : []),
            { vendor: { name: { contains: term, mode: 'insensitive' } } },
            { sap_sp_folio: { contains: term, mode: 'insensitive' } },
            { sap_oc_folio: { contains: term, mode: 'insensitive' } },
            {
              items: {
                some: {
                  item: {
                    OR: [
                      { name: { contains: term, mode: 'insensitive' } },
                      { internal_code: { contains: term, mode: 'insensitive' } },
                    ],
                  },
                },
              },
            },
          ],
        });
      }
    }

    const where = and.length ? { AND: and } : {};
    const include = poDetailInclude;
    const orderBy = { created_at: 'desc' as const };
    const wantsPage = page != null || limit != null;

    if (wantsPage) {
      const pageNum = Math.max(1, parseInt(String(page || '1'), 10) || 1);
      const limitNum = Math.min(100, Math.max(1, parseInt(String(limit || '20'), 10) || 20));
      const [total, orders] = await Promise.all([
        prisma.purchaseOrder.count({ where }),
        prisma.purchaseOrder.findMany({
          where,
          include,
          orderBy,
          skip: (pageNum - 1) * limitNum,
          take: limitNum,
        }),
      ]);
      res.json({
        data: orders,
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.max(1, Math.ceil(total / limitNum)),
      });
      return;
    }

    const orders = await prisma.purchaseOrder.findMany({
      where,
      include,
      orderBy,
    });
    res.json(orders);
  } catch (error) {
    console.error('Error fetching purchase orders:', error);
    res.status(500).json({ error: 'Error al obtener las órdenes de compra' });
  }
};

export const createPurchaseOrder = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { vendor_id, expected_date, items, iva_percent } = req.body;
    const user_id = req.user?.userId;
    const isAdmin = req.user?.role === 'ADMINISTRADOR';
    let workOrderLink: { id: string; folio: number } | null | undefined;
    try {
      workOrderLink = await resolveWorkOrderLink(req.body.work_order_id);
    } catch (linkError: any) {
      res.status(400).json({ error: linkError.message });
      return;
    }

    if (!user_id || !vendor_id || !items || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Faltan datos obligatorios (proveedor e ítems)' });
      return;
    }

    let ivaPercent = 0;
    if (iva_percent !== undefined && iva_percent !== null && iva_percent !== '') {
      const n = Number(iva_percent);
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        res.status(400).json({ error: 'El IVA debe ser un porcentaje entre 0 y 100' });
        return;
      }
      ivaPercent = Math.round(n * 100) / 100;
    }

    const itemIds = [...new Set(items.map((i: any) => String(i.item_id || '')).filter(Boolean))];
    if (itemIds.length !== items.length) {
      res.status(400).json({ error: 'Hay líneas sin ítem válido' });
      return;
    }

    const catalog = await prisma.item.findMany({
      where: { id: { in: itemIds } },
      select: { id: true, purchase_cost: true },
    });
    const byId = new Map(catalog.map((c) => [c.id, c]));
    if (catalog.length !== itemIds.length) {
      res.status(400).json({ error: 'Uno o más ítems no existen en inventario' });
      return;
    }

    const lineData: { item_id: string; quantity: number; unit_cost: number; syncCost?: number }[] = [];
    for (const raw of items) {
      const item_id = String(raw.item_id);
      const quantity = Number(raw.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        res.status(400).json({ error: 'La cantidad de cada línea debe ser mayor a 0' });
        return;
      }
      const catalogCost = byId.get(item_id)?.purchase_cost ?? 0;
      let unit_cost = catalogCost;
      if (isAdmin) {
        const clientCost = Number(raw.unit_cost);
        if (Number.isFinite(clientCost) && clientCost >= 0) {
          unit_cost = clientCost;
        }
      }
      lineData.push({
        item_id,
        quantity,
        unit_cost,
        syncCost: isAdmin && unit_cost !== catalogCost ? unit_cost : undefined,
      });
    }

    const order = await prisma.$transaction(async (tx) => {
      for (const line of lineData) {
        if (line.syncCost !== undefined) {
          await tx.item.update({
            where: { id: line.item_id },
            data: { purchase_cost: line.syncCost },
          });
        }
      }
      return tx.purchaseOrder.create({
        data: {
          vendor_id,
          created_by_id: user_id,
          // Admin crea ya aprobada (sin paso de aprobación). Gestionador queda en borrador.
          status: isAdmin ? 'APROBADA' : 'BORRADOR',
          expected_date: expected_date ? parseDateInput(expected_date) : null,
          iva_percent: ivaPercent,
          work_order_id: workOrderLink?.id ?? null,
          items: {
            create: lineData.map(({ item_id, quantity, unit_cost }) => ({
              item_id,
              quantity,
              unit_cost,
            })),
          },
        },
        include: poDetailInclude,
      });
    });

    if (workOrderLink) {
      const actor = await prisma.user.findUnique({ where: { id: user_id }, select: { name: true } });
      await logWorkOrderLink(workOrderLink.id, order.folio, { id: user_id, name: actor?.name });
      emitRefresh('refresh_work_orders');
    }
    emitRefresh('refresh_purchase_orders');
    emitRefresh('refresh_inventory');
    res.status(201).json(order);
  } catch (error) {
    console.error('Error creating purchase order:', error);
    res.status(500).json({ error: 'Error al crear la orden de compra' });
  }
};

/** Actualiza SP (SAP), OC (SAP), fecha estimada e IVA %. */
export const updatePurchaseOrder = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const { sap_sp_folio, sap_oc_folio, expected_date, iva_percent } = req.body ?? {};
    let workOrderLink: { id: string; folio: number } | null | undefined;
    try {
      workOrderLink = await resolveWorkOrderLink(req.body?.work_order_id);
    } catch (linkError: any) {
      res.status(400).json({ error: linkError.message });
      return;
    }

    const existing = await prisma.purchaseOrder.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Orden de compra no encontrada' });
      return;
    }

    const data: {
      sap_sp_folio?: string | null;
      sap_oc_folio?: string | null;
      expected_date?: Date | null;
      iva_percent?: number;
      work_order_id?: string | null;
    } = {};
    if (workOrderLink !== undefined) data.work_order_id = workOrderLink?.id ?? null;

    if (sap_sp_folio !== undefined) {
      const v = sap_sp_folio == null ? '' : String(sap_sp_folio).trim();
      data.sap_sp_folio = v || null;
    }
    if (sap_oc_folio !== undefined) {
      const v = sap_oc_folio == null ? '' : String(sap_oc_folio).trim();
      data.sap_oc_folio = v || null;
    }
    if (expected_date !== undefined) {
      if (expected_date === null || expected_date === '') {
        data.expected_date = null;
      } else {
        data.expected_date = parseDateInput(String(expected_date));
      }
    }
    if (iva_percent !== undefined) {
      const n = Number(iva_percent);
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        res.status(400).json({ error: 'El IVA debe ser un porcentaje entre 0 y 100' });
        return;
      }
      data.iva_percent = Math.round(n * 100) / 100;
    }

    if (Object.keys(data).length === 0) {
      res.status(400).json({ error: 'Indica sap_sp_folio, sap_oc_folio, expected_date, iva_percent o work_order_id' });
      return;
    }

    const updated = await prisma.purchaseOrder.update({
      where: { id },
      data,
      include: poDetailInclude,
    });

    if (workOrderLink && workOrderLink.id !== existing.work_order_id) {
      const actor = req.user?.userId ? await prisma.user.findUnique({ where: { id: req.user.userId }, select: { name: true } }) : null;
      await logWorkOrderLink(workOrderLink.id, existing.folio, { id: req.user?.userId, name: actor?.name });
    }
    if (workOrderLink !== undefined) emitRefresh('refresh_work_orders');
    emitRefresh('refresh_purchase_orders');
    res.json(updated);
  } catch (error) {
    console.error('Error updating purchase order:', error);
    res.status(500).json({ error: 'Error al actualizar la orden de compra' });
  }
};

export const uploadPurchaseOrderDocument = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const userId = req.user?.userId;
    const docTypeRaw = String(req.body?.doc_type || '').toUpperCase();
    const file = req.file;

    if (!['SP', 'OC', 'COTIZACION', 'OTRO'].includes(docTypeRaw)) {
      res.status(400).json({ error: 'doc_type debe ser SP, OC, COTIZACION u OTRO' });
      return;
    }
    if (!file) {
      res.status(400).json({ error: 'Adjunta un archivo (PDF o Word)' });
      return;
    }

    const existing = await prisma.purchaseOrder.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Orden de compra no encontrada' });
      return;
    }

    const doc = await prisma.purchaseOrderDocument.create({
      data: {
        purchase_order_id: id,
        doc_type: docTypeRaw as 'SP' | 'OC' | 'COTIZACION' | 'OTRO',
        file_url: `/uploads/purchase-orders/${file.filename}`,
        file_name: file.originalname || file.filename,
        uploaded_by_id: userId || null,
      },
      include: { uploaded_by: { select: { id: true, name: true } } },
    });

    emitRefresh('refresh_purchase_orders');
    res.status(201).json(doc);
  } catch (error) {
    console.error('Error uploading purchase order document:', error);
    res.status(500).json({ error: 'Error al subir el documento' });
  }
};

export const deletePurchaseOrderDocument = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const docId = req.params.docId as string;

    const doc = await prisma.purchaseOrderDocument.findUnique({ where: { id: docId } });
    if (!doc || doc.purchase_order_id !== id) {
      res.status(404).json({ error: 'Documento no encontrado' });
      return;
    }

    await prisma.purchaseOrderDocument.delete({ where: { id: docId } });

    if (doc.file_url?.includes('/uploads/')) {
      const abs = path.join(__dirname, '../..', doc.file_url.replace(/^\//, ''));
      try {
        if (fs.existsSync(abs)) fs.unlinkSync(abs);
      } catch (err) {
        console.warn('No se pudo borrar archivo de OC:', abs, err);
      }
    }

    emitRefresh('refresh_purchase_orders');
    res.json({ ok: true });
  } catch (error) {
    console.error('Error deleting purchase order document:', error);
    res.status(500).json({ error: 'Error al eliminar el documento' });
  }
};

/**
 * Actualiza costos unitarios de un borrador:
 * - sync_from_inventory: toma purchase_cost actual del catálogo (cualquier rol con compras).
 * - items[{id, unit_cost}]: solo Admin; además guarda el nuevo costo en el ítem de inventario.
 */
export const updatePurchaseOrderLineCosts = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const user_id = req.user?.userId;
    const isAdmin = req.user?.role === 'ADMINISTRADOR';
    const syncFromInventory = Boolean(req.body?.sync_from_inventory);
    const itemsPayload = Array.isArray(req.body?.items) ? req.body.items : null;

    if (!user_id) {
      res.status(401).json({ error: 'No autorizado' });
      return;
    }

    const order = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        items: { include: { item: { select: { id: true, purchase_cost: true } } } },
      },
    });

    if (!order) {
      res.status(404).json({ error: 'Orden de compra no encontrada' });
      return;
    }
    if (order.status !== 'BORRADOR') {
      res.status(400).json({
        error:
          order.status === 'RECIBIDA' || order.status === 'CANCELADA'
            ? 'Esta orden ya está cerrada: el precio de compra quedó congelado y no cambia aunque actualices el inventario'
            : 'Solo se pueden actualizar precios en órdenes en borrador. Aprobadas/enviadas mantienen el costo congelado de la compra',
      });
      return;
    }

    if (!syncFromInventory && !itemsPayload) {
      res.status(400).json({ error: 'Indica sync_from_inventory o items con unit_cost' });
      return;
    }

    if (itemsPayload && !isAdmin) {
      res.status(403).json({
        error: 'Solo un Administrador puede modificar el costo unitario de la compra',
      });
      return;
    }

    await prisma.$transaction(async (tx) => {
      if (syncFromInventory) {
        for (const line of order.items) {
          const cost = line.item?.purchase_cost ?? 0;
          await tx.purchaseOrderItem.update({
            where: { id: line.id },
            data: { unit_cost: cost },
          });
        }
        return;
      }

      for (const raw of itemsPayload as any[]) {
        const lineId = String(raw.id || '');
        const unit_cost = Number(raw.unit_cost);
        if (!lineId || !Number.isFinite(unit_cost) || unit_cost < 0) {
          throw Object.assign(new Error('Costo unitario inválido'), { status: 400 });
        }
        const line = order.items.find((i) => i.id === lineId);
        if (!line) {
          throw Object.assign(new Error('Línea no pertenece a esta orden'), { status: 400 });
        }
        await tx.purchaseOrderItem.update({
          where: { id: lineId },
          data: { unit_cost },
        });
        await tx.item.update({
          where: { id: line.item_id },
          data: { purchase_cost: unit_cost },
        });
      }
    });

    const updated = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: poDetailInclude,
    });

    emitRefresh('refresh_purchase_orders');
    emitRefresh('refresh_inventory');
    res.json(updated);
  } catch (error: any) {
    if (error?.status === 400) {
      res.status(400).json({ error: error.message });
      return;
    }
    console.error('Error updating PO line costs:', error);
    res.status(500).json({ error: 'Error al actualizar los costos de la orden' });
  }
};

/** Crea borradores de OC agrupados por proveedor con ítems bajo stock mínimo. */
/** Calcula el plan de borradores con los datos actuales (lo usan la vista previa y la creación). */
export async function loadLowStockDraftPlan() {
  const active = await prisma.item.findMany({
    where: { is_active: true },
    include: { vendor: { select: { id: true, name: true } } },
    orderBy: { name: 'asc' },
  });
  const critical = active.filter((item) => item.stock <= item.minimum_inventory);
  // Evitar duplicar líneas ya presentes en OC abiertas (borrador/aprobada/enviada)
  const openPoLines = critical.length
    ? await prisma.purchaseOrderItem.findMany({
        where: {
          purchase_order: { status: { in: ['BORRADOR', 'APROBADA', 'ENVIADA'] } },
          item_id: { in: critical.map((c) => c.id) },
        },
        select: { item_id: true, purchase_order: { select: { folio: true } } },
      })
    : [];
  const openPoFoliosByItem = new Map<string, number[]>();
  for (const line of openPoLines) {
    const list = openPoFoliosByItem.get(line.item_id) ?? [];
    if (!list.includes(line.purchase_order.folio)) list.push(line.purchase_order.folio);
    openPoFoliosByItem.set(line.item_id, list);
  }
  return buildLowStockDraftPlan(critical, openPoFoliosByItem);
}

/** Vista previa: qué borradores se crearían, sin crear nada. */
export const previewDraftsFromLowStock = async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    res.json(await loadLowStockDraftPlan());
  } catch (error) {
    console.error('Error previewing draft POs from low stock:', error);
    res.status(500).json({ error: 'Error al preparar la vista previa de borradores' });
  }
};

export const createDraftsFromLowStock = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const user_id = req.user?.userId;
    if (!user_id) {
      res.status(401).json({ error: 'No autorizado' });
      return;
    }

    const plan = await loadLowStockDraftPlan();

    if (plan.summary.critical === 0) {
      res.status(400).json({ error: 'No hay ítems activos con stock crítico' });
      return;
    }

    if (plan.drafts.length === 0) {
      res.status(400).json({
        error:
          plan.skipped_already_on_po.length > 0 && plan.skipped_no_vendor.length === 0
            ? 'Todos los ítems críticos ya están en una OC abierta (borrador/aprobada/enviada).'
            : 'Los ítems en stock crítico no tienen proveedor asignado o ya están en OC abiertas. Revisa el catálogo e intenta de nuevo.',
        skipped_no_vendor: plan.skipped_no_vendor,
        skipped_already_on_po: plan.skipped_already_on_po,
      });
      return;
    }

    const created = await prisma.$transaction(async (tx) => {
      const orders = [];
      for (const draft of plan.drafts) {
        const order = await tx.purchaseOrder.create({
          data: {
            vendor_id: draft.vendor.id,
            created_by_id: user_id,
            status: 'BORRADOR',
            items: {
              create: draft.lines.map((line) => ({
                item_id: line.item_id,
                quantity: line.quantity,
                unit_cost: line.unit_cost,
              })),
            },
          },
          include: {
            vendor: { select: { id: true, name: true } },
            items: { include: { item: { select: { id: true, name: true, internal_code: true, uom: true } } } },
          },
        });
        orders.push(order);
      }
      return orders;
    });

    emitRefresh('refresh_purchase_orders');
    res.status(201).json({
      created,
      skipped_no_vendor: plan.skipped_no_vendor,
      skipped_already_on_po: plan.skipped_already_on_po,
      summary: {
        drafts: created.length,
        items_included: created.reduce((sum, o) => sum + o.items.length, 0),
        items_skipped: plan.summary.items_skipped,
        total: plan.summary.total,
      },
    });
  } catch (error) {
    console.error('Error creating draft POs from low stock:', error);
    res.status(500).json({ error: 'Error al generar borradores de orden de compra' });
  }
};

export const updatePurchaseOrderStatus = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const { status, received_items } = req.body;
    const user_id = req.user?.userId;

    if (!user_id) {
      res.status(401).json({ error: 'No autorizado' });
      return;
    }

    // Solo Admin aprueba. Gestionador no puede autoaprobar ni aprobar borradores ajenos.
    if (status === 'APROBADA' && req.user?.role !== 'ADMINISTRADOR') {
      res.status(403).json({
        error: 'Solo un Administrador puede aprobar órdenes de compra',
      });
      return;
    }

    // Admin y Gestionador pueden recibir; Técnico no.
    if (status === 'RECIBIDA' && req.user?.role !== 'ADMINISTRADOR' && req.user?.role !== 'GESTIONADOR') {
      res.status(403).json({ error: 'No tienes permisos para recibir órdenes de compra' });
      return;
    }

    // Defensa en profundidad (además del middleware de permiso): solo roles que
    // gestionan compras cambian el estado. Un Técnico no puede cancelar ni recibir.
    const MANAGERIAL_ROLES = ['ADMINISTRADOR', 'GESTIONADOR'];
    if (!MANAGERIAL_ROLES.includes(req.user?.role ?? '')) {
      res.status(403).json({ error: 'No tienes permisos para cambiar el estado de órdenes de compra' });
      return;
    }
    const ALLOWED_STATUSES = ['BORRADOR', 'APROBADA', 'ENVIADA', 'RECIBIDA', 'CANCELADA'];
    if (typeof status !== 'string' || !ALLOWED_STATUSES.includes(status)) {
      res.status(400).json({ error: `Estado inválido: ${String(status)}` });
      return;
    }
    // Cancelar: solo Administrador y Gestionador (idéntico al permiso MANAGE_PURCHASES).
    if (status === 'CANCELADA' && req.user?.role !== 'ADMINISTRADOR' && req.user?.role !== 'GESTIONADOR') {
      res.status(403).json({ error: 'No tienes permisos para cancelar órdenes de compra' });
      return;
    }

    if (status === 'RECIBIDA') {
      const key = req.body.client_request_id;
      if (key !== undefined && (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(key))) {
        res.status(400).json({ error: 'Identificador de recepción inválido' }); return;
      }
      const requestId = `${id}:${key || randomUUID()}`;
      // Lo recibido en esta entrega (para avisar a la orden de trabajo ligada).
      let receivedLines: Array<{ name: string; amount: number; uom: string | null }> = [];
      let receivedComplete = false;
      const updated = await prisma.$transaction(async tx => {
        receivedLines = [];
        await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id}::uuid FOR UPDATE`;
        const current = await tx.purchaseOrder.findUnique({ where: { id }, include: { items: { include: { item: true } } } });
        if (!current) throw Object.assign(new Error('Orden no encontrada'), { code: 'NOT_FOUND' });
        if (await tx.purchaseReceipt.findUnique({ where: { request_id: requestId } })) {
          return tx.purchaseOrder.findUnique({ where: { id }, include: poDetailInclude });
        }
        if (!['APROBADA', 'ENVIADA'].includes(current.status)) {
          throw Object.assign(new Error('Solo se reciben órdenes aprobadas o enviadas y con saldo pendiente'), { code: 'STATUS_CONFLICT' });
        }
        if (received_items !== undefined && !Array.isArray(received_items)) {
          throw Object.assign(new Error('Lista de cantidades inválida'), { status: 400 });
        }
        const input = new Map<string, any>();
        for (const row of received_items ?? []) {
          if (!row || typeof row.id !== 'string' || input.has(row.id) || !current.items.some(i => i.id === row.id)) {
            throw Object.assign(new Error('Línea duplicada o ajena a la compra'), { status: 400 });
          }
          input.set(row.id, row);
        }
        const quantities: Record<string, number> = {};
        let complete = true;
        let any = false;
        for (const line of [...current.items].sort((a,b) => a.item_id.localeCompare(b.item_id))) {
          const before = line.received_quantity ?? 0;
          const remaining = Math.max(0, line.quantity - before);
          const row = input.get(line.id);
          if (row?.expected_received !== undefined && Number(row.expected_received) !== before) {
            throw Object.assign(new Error('Otra persona registró una entrega. Recarga antes de recibir.'), { code: 'STATUS_CONFLICT' });
          }
          const parsed = parseQty(row ? row.received_quantity : received_items === undefined ? remaining : 0, line.item.qty_mode, { allowZero: true });
          if (!parsed.ok || parsed.value > remaining + 1e-9) {
            throw Object.assign(new Error(`Cantidad inválida o mayor al pendiente de ${line.item.name}`), { status: 400 });
          }
          const amount = parsed.value;
          const total = Math.min(line.quantity, before + amount);
          if (total < line.quantity - 1e-9) complete = false;
          if (!amount) continue;
          any = true; quantities[line.id] = amount;
          receivedLines.push({ name: line.item.name, amount, uom: line.item.uom ?? null });
          await tx.purchaseOrderItem.update({ where: { id: line.id }, data: { received_quantity: total } });
          await tx.item.update({ where: { id: line.item_id }, data: { stock: { increment: amount }, purchase_cost: line.unit_cost } });
          await tx.inventoryTransaction.create({ data: {
            item_id: line.item_id, user_id, amount, unit_cost: line.unit_cost,
            reason: `Recepción OC PO-${current.folio}: entrega ${amount}; acumulado ${total}/${line.quantity}`,
          } });
        }
        if (!any) throw Object.assign(new Error('Indica al menos una cantidad a recibir'), { status: 400 });
        receivedComplete = complete;
        await tx.purchaseReceipt.create({ data: { request_id: requestId, purchase_order_id: id, user_id, quantities } });
        const result = await tx.purchaseOrder.update({ where: { id }, data: {
          status: complete ? 'RECIBIDA' : 'ENVIADA', received_at: complete ? new Date() : null,
        }, include: poDetailInclude });
        await tx.auditLog.create({ data: {
          user_id, action: complete ? 'PO_RECEIVED' : 'PO_PARTIAL_RECEIPT', entity: 'purchase_order', entity_id: id,
          summary: `PO-${current.folio}: recepción ${complete ? 'completa' : 'parcial'}`,
          meta: { request_id: requestId, from_status: current.status, to_status: result.status, quantities },
        } });
        return result;
      }, { maxWait: 10000, timeout: 30000 });
      emitRefresh('refresh_purchase_orders'); emitRefresh('refresh_inventory');
      if (receivedLines.length > 0) {
        try {
          const actor = await prisma.user.findUnique({ where: { id: user_id }, select: { name: true } });
          await notifyPurchaseReceivedForWorkOrder(id, receivedComplete, receivedLines, { id: user_id, name: actor?.name });
          emitRefresh('refresh_work_orders');
        } catch (noticeError) {
          console.error('Aviso de compra recibida para la orden:', noticeError);
        }
      }
      res.json(updated); return;
    }

    const existingOrder = await prisma.purchaseOrder.findUnique({
      where: { id: id },
      include: { items: true }
    });

    if (!existingOrder) {
      res.status(404).json({ error: 'Orden de compra no encontrada' });
      return;
    }

    if (existingOrder.status === 'RECIBIDA' || existingOrder.status === 'CANCELADA') {
      res.status(400).json({ error: 'La orden ya está cerrada o cancelada' });
      return;
    }

    const updateData: any = { status };
    // Transiciones de estado SIN recepción también se serializan con FOR UPDATE y se
    // re-valida el estado fresco: evita la carrera donde A recibe (stock +, movimiento)
    // y B, que leyó ENVIADA antes, cancela después sin ver el estado nuevo (quedaría una
    // OC CANCELADA con stock ya incrementado e imposible de revertir desde la app).
    const updatedOrder = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "PurchaseOrder" WHERE id = ${id}::uuid FOR UPDATE`;
        const lockedOrder = await tx.purchaseOrder.findUnique({
          where: { id },
          select: { status: true },
        });
        if (!lockedOrder) {
          throw Object.assign(new Error('Orden de compra no encontrada'), { code: 'NOT_FOUND' });
        }
        if (lockedOrder.status === 'RECIBIDA' || lockedOrder.status === 'CANCELADA') {
          throw Object.assign(
            new Error('La orden ya fue recibida o cancelada. Recarga e inténtalo de nuevo.'),
            { code: 'ALREADY_CLOSED' }
          );
        }
        if (status && lockedOrder.status !== existingOrder.status) {
          throw Object.assign(
            new Error(
              `La orden cambió de estado a ${lockedOrder.status} mientras se procesaba. Recarga e inténtalo de nuevo.`
            ),
            { code: 'STATUS_CONFLICT' }
          );
        }
        const transitions: Record<string, string[]> = { BORRADOR: ['APROBADA','CANCELADA'], APROBADA: ['ENVIADA','CANCELADA'], ENVIADA: ['CANCELADA'] };
        if (!(transitions[lockedOrder.status] || []).includes(status)) throw Object.assign(new Error('Transición de compra no permitida'), { code: 'STATUS_CONFLICT' });
        return tx.purchaseOrder.update({
          where: { id: id },
          data: updateData,
          include: poDetailInclude,
        });
      },
      { maxWait: 10_000, timeout: 20_000 }
    );

    emitRefresh('refresh_purchase_orders');

    const actorNameS = (
      await prisma.user.findUnique({ where: { id: user_id }, select: { name: true } })
    )?.name;
    await writeAuditLog({
      userId: user_id,
      userName: actorNameS,
      action: 'PO_STATUS',
      entity: 'purchase_order',
      entityId: id,
      summary: `OC PO-${existingOrder.folio}: ${existingOrder.status} → ${status}`,
      meta: { from_status: existingOrder.status, to_status: status },
    });

    res.json(updatedOrder);
  } catch (error: any) {
    if (error?.status === 400) { res.status(400).json({ error: error.message }); return; }
    if (
      error?.code === 'ALREADY_CLOSED' ||
      error?.code === 'STATUS_CONFLICT' ||
      error?.code === 'NOT_FOUND'
    ) {
      const statusCode = error?.code === 'NOT_FOUND' ? 404 : 409;
      res.status(statusCode).json({ error: error.message || 'No se pudo actualizar la orden' });
      return;
    }
    console.error('Error updating purchase order status:', error);
    res.status(500).json({ error: 'Error al actualizar el estado de la orden' });
  }
};

/** GET /api/purchase-orders/on-order — lo pedido y aún no recibido, por artículo («En camino»). */
export const getOnOrder = async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    res.json(await getOnOrderByItem());
  } catch (error) {
    console.error('Error fetching on-order quantities:', error);
    res.status(500).json({ error: 'No se pudo calcular lo que viene en camino' });
  }
};

/** GET /api/purchase-orders/for-work-order/:id — compras ligadas a una orden de trabajo. */
export const getPurchaseOrdersForWorkOrder = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const orders = await prisma.purchaseOrder.findMany({
      where: { work_order_id: id },
      orderBy: { created_at: 'desc' },
      select: {
        id: true,
        folio: true,
        status: true,
        expected_date: true,
        received_at: true,
        vendor: { select: { name: true } },
        items: { select: { quantity: true, received_quantity: true, item: { select: { name: true, uom: true } } } },
      },
    });
    res.json(orders);
  } catch (error) {
    console.error('Error fetching work order purchases:', error);
    res.status(500).json({ error: 'No se pudieron cargar las compras de la orden' });
  }
};
