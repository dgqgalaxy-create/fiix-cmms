/**
 * Conteo físico (cíclico) de inventario.
 *
 * Flujo:
 *  1. Quien gestiona inventario crea un conteo por ubicación, categoría o selección de
 *     artículos y lo asigna a una persona (opcional). Se guarda la lista de artículos.
 *  2. La persona asignada captura lo que hay en estante (desde el celular, con escáner).
 *     En conteo ciego no ve la existencia del sistema.
 *  3. Lo envía a revisión. Quien gestiona inventario revisa diferencias y puede
 *     reabrirlo para recontar.
 *  4. Al aplicar, cada diferencia crea un movimiento de ajuste ligado a su línea, en
 *     una sola transacción: o se aplica todo o nada.
 */
import type { Response } from 'express';
import type { Prisma } from '@prisma/client';
import prisma from '../config/prisma';
import type { AuthRequest } from '../middlewares/authMiddleware';
import { getPermissionSnapshot, snapshotAllows } from '../utils/userPermissions';
import { parseQty } from '../utils/qtyMode';
import { tryConsumeStock, addStock } from '../utils/stockMutation';
import { writeAuditLog } from '../utils/auditLog';
import { emitRefresh, getIO } from '../utils/socket';
import { sendWebPushToUsers } from '../utils/webPush';
import {
  MAX_COUNT_LINES,
  OPEN_COUNT_STATUSES,
  adjustmentReason,
  formatCountFolio,
  lineVariance,
  summarizeCount,
} from '../utils/inventoryCountMath';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

interface Access {
  userId: string;
  userName: string;
  isManager: boolean;
}

async function getAccess(req: AuthRequest): Promise<Access> {
  if (!req.user) throw new HttpError(401, 'No autenticado');
  const [snapshot, user] = await Promise.all([
    getPermissionSnapshot(req.user.userId),
    prisma.user.findUnique({ where: { id: req.user.userId }, select: { name: true } }),
  ]);
  if (!snapshot) throw new HttpError(401, 'Usuario no encontrado');
  return {
    userId: req.user.userId,
    userName: user?.name ?? '',
    isManager: snapshotAllows(snapshot, 'MANAGE_INVENTORY'),
  };
}

function requireManager(access: Access): void {
  if (!access.isManager) throw new HttpError(403, 'Solo quien gestiona inventario puede hacer esto.');
}

function sendError(res: Response, error: unknown, fallback: string): void {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message, ...(error.details ? { details: error.details } : {}) });
    return;
  }
  console.error('[inventory-counts]', fallback, error);
  res.status(500).json({ error: fallback });
}

async function notifyUsers(userIds: string[], title: string, message: string, link: string): Promise<void> {
  const unique = [...new Set(userIds.filter(Boolean))];
  if (!unique.length) return;
  try {
    await prisma.appNotification.createMany({ data: unique.map((user_id) => ({ user_id, title, message, link })) });
    try {
      getIO().emit('new_notification');
    } catch {
      /* socket aún no listo */
    }
    await sendWebPushToUsers(unique, { title, body: message, url: link });
  } catch (error) {
    console.error('[inventory-counts] notify', error);
  }
}

const countLink = (id: string) => `/inventory/counts/${id}`;

// ---------------------------------------------------------------------------
// Alcance: qué artículos entran al conteo
// ---------------------------------------------------------------------------

interface ScopeInput {
  location_id?: string | null;
  category_id?: string | null;
  item_ids?: string[] | null;
  only_with_stock?: boolean;
}

function parseScope(body: unknown): ScopeInput {
  const raw = (body ?? {}) as Record<string, unknown>;
  const id = (value: unknown, label: string): string | null => {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !UUID_RE.test(value)) throw new HttpError(400, `${label} no es válida.`);
    return value;
  };
  let itemIds: string[] | null = null;
  if (Array.isArray(raw.item_ids) && raw.item_ids.length) {
    itemIds = [...new Set(raw.item_ids.map(String))];
    if (itemIds.some((value) => !UUID_RE.test(value))) throw new HttpError(400, 'La selección de artículos no es válida.');
  }
  return {
    location_id: id(raw.location_id, 'La ubicación'),
    category_id: id(raw.category_id, 'La categoría'),
    item_ids: itemIds,
    only_with_stock: raw.only_with_stock === true,
  };
}

function scopeWhere(scope: ScopeInput): Prisma.ItemWhereInput {
  return {
    is_active: true,
    ...(scope.location_id ? { location_id: scope.location_id } : {}),
    ...(scope.category_id ? { category_id: scope.category_id } : {}),
    ...(scope.item_ids ? { id: { in: scope.item_ids } } : {}),
    ...(scope.only_with_stock ? { stock: { gt: 0 } } : {}),
  };
}

/** Artículos del alcance y cuáles ya están en otro conteo abierto (no se duplican). */
async function resolveScope(scope: ScopeInput) {
  const items = await prisma.item.findMany({
    where: scopeWhere(scope),
    select: { id: true, stock: true },
    orderBy: [{ name: 'asc' }],
  });
  const busy = items.length
    ? await prisma.inventoryCountLine.findMany({
        where: { item_id: { in: items.map((item) => item.id) }, count: { status: { in: OPEN_COUNT_STATUSES } } },
        select: { item_id: true },
      })
    : [];
  const busyIds = new Set(busy.map((line) => line.item_id));
  return {
    available: items.filter((item) => !busyIds.has(item.id)),
    busy: busyIds.size,
  };
}

async function describeScope(scope: ScopeInput, itemsCount: number): Promise<string> {
  const parts: string[] = [];
  if (scope.location_id) {
    const location = await prisma.itemLocation.findUnique({ where: { id: scope.location_id }, select: { name: true } });
    parts.push(`Ubicación: ${location?.name ?? '—'}`);
  }
  if (scope.category_id) {
    const category = await prisma.itemCategory.findUnique({ where: { id: scope.category_id }, select: { name: true } });
    parts.push(`Categoría: ${category?.name ?? '—'}`);
  }
  if (scope.item_ids) parts.push(`Selección de ${itemsCount} artículo(s)`);
  if (!parts.length) parts.push('Todo el inventario activo');
  if (scope.only_with_stock) parts.push('solo con existencia');
  return parts.join(' · ');
}

// ---------------------------------------------------------------------------
// Serialización
// ---------------------------------------------------------------------------

const countInclude = {
  created_by: { select: { id: true, name: true } },
  assigned_to: { select: { id: true, name: true } },
  applied_by: { select: { id: true, name: true } },
  location: { select: { id: true, name: true } },
  category: { select: { id: true, name: true } },
} satisfies Prisma.InventoryCountInclude;

type CountWithRefs = Prisma.InventoryCountGetPayload<{ include: typeof countInclude }>;

const lineInclude = {
  item: {
    select: {
      id: true,
      internal_code: true,
      name: true,
      uom: true,
      qty_mode: true,
      stock: true,
      purchase_cost: true,
      image_url: true,
      location: { select: { name: true } },
      category: { select: { name: true } },
    },
  },
  counted_by: { select: { id: true, name: true } },
  adjustment_tx: { select: { id: true, unit_cost: true, amount: true } },
} satisfies Prisma.InventoryCountLineInclude;

type LineWithRefs = Prisma.InventoryCountLineGetPayload<{ include: typeof lineInclude }>;

const unitCostOf = (line: LineWithRefs): number => line.adjustment_tx?.unit_cost ?? line.item.purchase_cost ?? 0;

function serializeCount(count: CountWithRefs, lines: Array<{ counted_qty: number | null; system_qty: number | null; unit_cost: number | null }>, showNumbers: boolean) {
  const summary = summarizeCount(lines);
  return {
    id: count.id,
    folio: count.folio,
    folio_label: formatCountFolio(count.folio),
    name: count.name,
    status: count.status,
    blind: count.blind,
    notes: count.notes,
    scope_label: count.scope_label,
    location: count.location,
    category: count.category,
    created_by: count.created_by,
    assigned_to: count.assigned_to,
    applied_by: count.applied_by,
    created_at: count.created_at,
    submitted_at: count.submitted_at,
    applied_at: count.applied_at,
    cancelled_at: count.cancelled_at,
    // Avance siempre; diferencias y valores solo para quien puede verlas.
    summary: showNumbers
      ? summary
      : { lines: summary.lines, counted: summary.counted, pending: summary.pending, progress_pct: summary.progress_pct },
  };
}

function serializeLine(line: LineWithRefs, showNumbers: boolean) {
  const unitCost = unitCostOf(line);
  const variance = lineVariance({ counted_qty: line.counted_qty, system_qty: line.system_qty, unit_cost: unitCost });
  return {
    id: line.id,
    item: {
      id: line.item.id,
      internal_code: line.item.internal_code,
      name: line.item.name,
      uom: line.item.uom,
      qty_mode: line.item.qty_mode,
      image_url: line.item.image_url,
      location: line.item.location?.name ?? null,
      category: line.item.category?.name ?? null,
    },
    counted_qty: line.counted_qty,
    counted_at: line.counted_at,
    counted_by: line.counted_by,
    note: line.note,
    adjusted: Boolean(line.adjustment_tx_id),
    ...(showNumbers
      ? {
          expected_qty: line.expected_qty,
          system_qty: line.system_qty,
          current_stock: line.item.stock,
          unit_cost: unitCost,
          ...variance,
        }
      : {}),
  };
}

/** En conteo ciego, quien cuenta no ve existencias ni diferencias hasta que se aplica. */
const canSeeNumbers = (count: { blind: boolean; status: string }, access: Access) =>
  access.isManager || !count.blind || count.status === 'APLICADO';

async function loadCountForUser(id: string, access: Access): Promise<CountWithRefs> {
  if (!UUID_RE.test(id)) throw new HttpError(404, 'Conteo no encontrado');
  const count = await prisma.inventoryCount.findUnique({ where: { id }, include: countInclude });
  if (!count) throw new HttpError(404, 'Conteo no encontrado');
  if (!access.isManager && count.assigned_to_id !== access.userId) {
    throw new HttpError(403, 'Este conteo no está asignado a ti.');
  }
  return count;
}

// ---------------------------------------------------------------------------
// Rutas
// ---------------------------------------------------------------------------

/** GET /api/inventory-counts?status=open|closed|all */
export const listCounts = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const access = await getAccess(req);
    const filter = String(req.query.status ?? 'all');
    const where: Prisma.InventoryCountWhereInput = {
      ...(access.isManager ? {} : { assigned_to_id: access.userId }),
      ...(filter === 'open'
        ? { status: { in: OPEN_COUNT_STATUSES } }
        : filter === 'closed'
          ? { status: { in: ['APLICADO', 'CANCELADO'] } }
          : {}),
    };
    const counts = await prisma.inventoryCount.findMany({
      where,
      include: {
        ...countInclude,
        lines: {
          select: {
            counted_qty: true,
            system_qty: true,
            item: { select: { purchase_cost: true } },
            adjustment_tx: { select: { unit_cost: true } },
          },
        },
      },
      orderBy: [{ created_at: 'desc' }],
      take: 200,
    });
    res.json({
      can_manage: access.isManager,
      counts: counts.map((count) =>
        serializeCount(
          count,
          count.lines.map((line) => ({
            counted_qty: line.counted_qty,
            system_qty: line.system_qty,
            unit_cost: line.adjustment_tx?.unit_cost ?? line.item.purchase_cost ?? 0,
          })),
          canSeeNumbers(count, access)
        )
      ),
    });
  } catch (error) {
    sendError(res, error, 'No se pudieron cargar los conteos');
  }
};

/** GET /api/inventory-counts/options — catálogos para crear un conteo. */
export const getCountOptions = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    requireManager(await getAccess(req));
    const [locations, categories, users] = await Promise.all([
      prisma.itemLocation.findMany({
        where: { is_active: true },
        select: { id: true, name: true, _count: { select: { items: { where: { is_active: true } } } } },
        orderBy: { name: 'asc' },
      }),
      prisma.itemCategory.findMany({
        where: { is_active: true },
        select: { id: true, name: true, _count: { select: { items: { where: { is_active: true } } } } },
        orderBy: { name: 'asc' },
      }),
      prisma.user.findMany({
        where: { is_active: true, role: { not: 'OBSERVADOR' } },
        select: { id: true, name: true, role: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    res.json({
      locations: locations.map((location) => ({ id: location.id, name: location.name, items: location._count.items })),
      categories: categories.map((category) => ({ id: category.id, name: category.name, items: category._count.items })),
      users,
      max_lines: MAX_COUNT_LINES,
    });
  } catch (error) {
    sendError(res, error, 'No se pudieron cargar las opciones');
  }
};

/** POST /api/inventory-counts/preview — cuántos artículos entrarían con ese alcance. */
export const previewCount = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    requireManager(await getAccess(req));
    const { available, busy } = await resolveScope(parseScope(req.body));
    res.json({ items: available.length, busy, max_lines: MAX_COUNT_LINES });
  } catch (error) {
    sendError(res, error, 'No se pudo calcular el alcance');
  }
};

/** POST /api/inventory-counts */
export const createCount = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const access = await getAccess(req);
    requireManager(access);
    const scope = parseScope(req.body);
    const body = (req.body ?? {}) as Record<string, unknown>;

    let assignedTo: string | null = null;
    if (body.assigned_to_id) {
      if (typeof body.assigned_to_id !== 'string' || !UUID_RE.test(body.assigned_to_id)) {
        throw new HttpError(400, 'La persona asignada no es válida.');
      }
      const assignee = await prisma.user.findUnique({
        where: { id: body.assigned_to_id },
        select: { id: true, is_active: true, role: true },
      });
      if (!assignee || !assignee.is_active || assignee.role === 'OBSERVADOR') {
        throw new HttpError(400, 'La persona asignada no está activa o no puede contar.');
      }
      assignedTo = assignee.id;
    }

    const { available, busy } = await resolveScope(scope);
    if (available.length === 0) {
      throw new HttpError(
        400,
        busy > 0
          ? 'Todos los artículos de ese alcance ya están en otro conteo abierto.'
          : 'No hay artículos activos con ese alcance.'
      );
    }
    if (available.length > MAX_COUNT_LINES) {
      throw new HttpError(
        400,
        `El alcance tiene ${available.length} artículos; el máximo por conteo es ${MAX_COUNT_LINES}. Divide por ubicación o categoría.`
      );
    }

    const scopeLabel = await describeScope(scope, available.length);
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : scopeLabel.slice(0, 120);
    const notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim().slice(0, 1000) : null;

    const created = await prisma.inventoryCount.create({
      data: {
        name,
        notes,
        blind: body.blind !== false,
        scope_label: scopeLabel,
        location_id: scope.location_id ?? null,
        category_id: scope.category_id ?? null,
        created_by_id: access.userId,
        assigned_to_id: assignedTo,
        lines: { create: available.map((item) => ({ item_id: item.id, expected_qty: item.stock })) },
      },
      include: countInclude,
    });

    const folio = formatCountFolio(created.folio);
    await writeAuditLog({
      userId: access.userId,
      userName: access.userName,
      action: 'INVENTORY_COUNT_CREATED',
      entity: 'inventory_count',
      entityId: created.id,
      summary: `Conteo físico ${folio} creado: ${scopeLabel} (${available.length} artículos).`,
      meta: { busy_excluded: busy, assigned_to: assignedTo },
    });
    if (assignedTo && assignedTo !== access.userId) {
      await notifyUsers(
        [assignedTo],
        `Conteo físico ${folio}`,
        `${access.userName || 'Inventario'} te asignó contar ${available.length} artículo(s): ${name}.`,
        countLink(created.id)
      );
    }
    emitRefresh('refresh_inventory_counts');
    res.status(201).json({ id: created.id, folio_label: folio, items: available.length, busy_excluded: busy });
  } catch (error) {
    sendError(res, error, 'No se pudo crear el conteo');
  }
};

/** GET /api/inventory-counts/:id */
export const getCount = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const access = await getAccess(req);
    const count = await loadCountForUser(String(req.params.id), access);
    const lines = await prisma.inventoryCountLine.findMany({
      where: { count_id: count.id },
      include: lineInclude,
      orderBy: [{ item: { location: { name: 'asc' } } }, { item: { name: 'asc' } }],
    });
    const showNumbers = canSeeNumbers(count, access);
    res.json({
      can_manage: access.isManager,
      can_count:
        (count.status === 'EN_CONTEO' && (access.isManager || count.assigned_to_id === access.userId)) ||
        (count.status === 'EN_REVISION' && access.isManager),
      count: serializeCount(
        count,
        lines.map((line) => ({ counted_qty: line.counted_qty, system_qty: line.system_qty, unit_cost: unitCostOf(line) })),
        showNumbers
      ),
      lines: lines.map((line) => serializeLine(line, showNumbers)),
    });
  } catch (error) {
    sendError(res, error, 'No se pudo cargar el conteo');
  }
};

/** PUT /api/inventory-counts/:id/lines/:lineId — { counted_qty: number|null, note?: string } */
export const recordLine = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const access = await getAccess(req);
    const count = await loadCountForUser(String(req.params.id), access);
    const editable =
      (count.status === 'EN_CONTEO' && (access.isManager || count.assigned_to_id === access.userId)) ||
      (count.status === 'EN_REVISION' && access.isManager);
    if (!editable) throw new HttpError(409, 'El conteo ya no admite cambios.');

    const lineId = String(req.params.lineId);
    if (!UUID_RE.test(lineId)) throw new HttpError(404, 'Línea no encontrada');
    const line = await prisma.inventoryCountLine.findFirst({
      where: { id: lineId, count_id: count.id },
      include: { item: { select: { qty_mode: true, stock: true, name: true } } },
    });
    if (!line) throw new HttpError(404, 'Línea no encontrada');

    const body = (req.body ?? {}) as Record<string, unknown>;
    const note = body.note === undefined ? undefined : typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 300) : null;

    let data: Prisma.InventoryCountLineUpdateInput;
    if (body.counted_qty === null || body.counted_qty === '') {
      // Borrar la captura (volver a «sin contar»).
      data = { counted_qty: null, system_qty: null, counted_at: null, counted_by: { disconnect: true }, ...(note !== undefined ? { note } : {}) };
    } else {
      const parsed = parseQty(body.counted_qty, line.item.qty_mode, { allowZero: true, fieldLabel: `La cantidad de «${line.item.name}»` });
      if (!parsed.ok) throw new HttpError(400, parsed.error);
      data = {
        counted_qty: parsed.value,
        // Existencia del sistema en este momento: base de la diferencia.
        system_qty: line.item.stock,
        counted_at: new Date(),
        counted_by: { connect: { id: access.userId } },
        ...(note !== undefined ? { note } : {}),
      };
    }

    const updated = await prisma.inventoryCountLine.update({ where: { id: line.id }, data, include: lineInclude });
    res.json({ line: serializeLine(updated, canSeeNumbers(count, access)) });
  } catch (error) {
    sendError(res, error, 'No se pudo guardar la cantidad');
  }
};

/** POST /api/inventory-counts/:id/submit — pasa a revisión. */
export const submitCount = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const access = await getAccess(req);
    const count = await loadCountForUser(String(req.params.id), access);
    if (count.status !== 'EN_CONTEO') throw new HttpError(409, 'El conteo no está en captura.');
    const counted = await prisma.inventoryCountLine.count({ where: { count_id: count.id, counted_qty: { not: null } } });
    if (counted === 0) throw new HttpError(400, 'Captura al menos un artículo antes de enviar.');

    const moved = await prisma.inventoryCount.updateMany({
      where: { id: count.id, status: 'EN_CONTEO' },
      data: { status: 'EN_REVISION', submitted_at: new Date() },
    });
    if (moved.count === 0) throw new HttpError(409, 'El conteo cambió de estado; recarga la página.');

    const folio = formatCountFolio(count.folio);
    await writeAuditLog({
      userId: access.userId,
      userName: access.userName,
      action: 'INVENTORY_COUNT_SUBMITTED',
      entity: 'inventory_count',
      entityId: count.id,
      summary: `Conteo físico ${folio} enviado a revisión (${counted} artículo(s) contados).`,
    });
    if (count.created_by_id !== access.userId) {
      await notifyUsers(
        [count.created_by_id],
        `Conteo ${folio} listo para revisar`,
        `${access.userName || 'El contador'} terminó de contar «${count.name}».`,
        countLink(count.id)
      );
    }
    emitRefresh('refresh_inventory_counts');
    res.json({ status: 'EN_REVISION' });
  } catch (error) {
    sendError(res, error, 'No se pudo enviar el conteo');
  }
};

/** POST /api/inventory-counts/:id/reopen — regresa a captura para recontar. */
export const reopenCount = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const access = await getAccess(req);
    requireManager(access);
    const count = await loadCountForUser(String(req.params.id), access);
    const moved = await prisma.inventoryCount.updateMany({
      where: { id: count.id, status: 'EN_REVISION' },
      data: { status: 'EN_CONTEO', submitted_at: null },
    });
    if (moved.count === 0) throw new HttpError(409, 'Solo se puede reabrir un conteo en revisión.');
    const folio = formatCountFolio(count.folio);
    await writeAuditLog({
      userId: access.userId,
      userName: access.userName,
      action: 'INVENTORY_COUNT_REOPENED',
      entity: 'inventory_count',
      entityId: count.id,
      summary: `Conteo físico ${folio} reabierto para recontar.`,
    });
    if (count.assigned_to_id && count.assigned_to_id !== access.userId) {
      await notifyUsers(
        [count.assigned_to_id],
        `Recontar ${folio}`,
        `${access.userName || 'Inventario'} reabrió «${count.name}» para recontar.`,
        countLink(count.id)
      );
    }
    emitRefresh('refresh_inventory_counts');
    res.json({ status: 'EN_CONTEO' });
  } catch (error) {
    sendError(res, error, 'No se pudo reabrir el conteo');
  }
};

/** POST /api/inventory-counts/:id/cancel */
export const cancelCount = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const access = await getAccess(req);
    requireManager(access);
    const count = await loadCountForUser(String(req.params.id), access);
    const moved = await prisma.inventoryCount.updateMany({
      where: { id: count.id, status: { in: OPEN_COUNT_STATUSES } },
      data: { status: 'CANCELADO', cancelled_at: new Date() },
    });
    if (moved.count === 0) throw new HttpError(409, 'Solo se puede cancelar un conteo abierto.');
    await writeAuditLog({
      userId: access.userId,
      userName: access.userName,
      action: 'INVENTORY_COUNT_CANCELLED',
      entity: 'inventory_count',
      entityId: count.id,
      summary: `Conteo físico ${formatCountFolio(count.folio)} cancelado sin ajustar existencias.`,
    });
    emitRefresh('refresh_inventory_counts');
    res.json({ status: 'CANCELADO' });
  } catch (error) {
    sendError(res, error, 'No se pudo cancelar el conteo');
  }
};

/** POST /api/inventory-counts/:id/apply — ajusta existencias con las diferencias. */
export const applyCount = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const access = await getAccess(req);
    requireManager(access);
    const count = await loadCountForUser(String(req.params.id), access);
    if (count.status !== 'EN_REVISION') throw new HttpError(409, 'Solo se aplica un conteo en revisión.');
    const folio = formatCountFolio(count.folio);

    const result = await prisma.$transaction(
      async (tx) => {
        // Reclamo atómico del estado: dos clics o dos usuarios no aplican dos veces.
        const claimed = await tx.inventoryCount.updateMany({
          where: { id: count.id, status: 'EN_REVISION' },
          data: { status: 'APLICADO', applied_at: new Date(), applied_by_id: access.userId },
        });
        if (claimed.count === 0) throw new HttpError(409, 'El conteo ya fue aplicado o cambió de estado.');

        const lines = await tx.inventoryCountLine.findMany({
          where: { count_id: count.id, counted_qty: { not: null } },
          include: { item: { select: { id: true, name: true, internal_code: true, purchase_cost: true } } },
        });

        const conflicts: Array<{ item: string; needed: number; available: number }> = [];
        let adjusted = 0;
        let shortageValue = 0;
        let surplusValue = 0;
        for (const line of lines) {
          const unitCost = line.item.purchase_cost ?? 0;
          const variance = lineVariance({ counted_qty: line.counted_qty, system_qty: line.system_qty, unit_cost: unitCost });
          if (!variance.counted || !variance.variance) continue;

          if (variance.variance < 0) {
            const consumed = await tryConsumeStock(tx, line.item.id, Math.abs(variance.variance));
            if (!consumed.ok) {
              conflicts.push({
                item: `${line.item.internal_code} · ${line.item.name}`,
                needed: Math.abs(variance.variance),
                available: consumed.available,
              });
              continue;
            }
            shortageValue += Math.abs(variance.variance_value ?? 0);
          } else {
            await addStock(tx, line.item.id, variance.variance);
            surplusValue += variance.variance_value ?? 0;
          }

          const movement = await tx.inventoryTransaction.create({
            data: {
              item_id: line.item.id,
              user_id: access.userId,
              amount: variance.variance,
              unit_cost: unitCost,
              reason: adjustmentReason(folio, line.system_qty ?? 0, line.counted_qty ?? 0, line.note),
            },
          });
          await tx.inventoryCountLine.update({ where: { id: line.id }, data: { adjustment_tx_id: movement.id } });
          adjusted += 1;
        }

        if (conflicts.length) {
          throw new HttpError(
            409,
            'La existencia cambió después de contar y ya no alcanza para el ajuste. Reabre el conteo y vuelve a contar estos artículos.',
            conflicts
          );
        }
        return {
          counted: lines.length,
          adjusted,
          shortage_value: Math.round(shortageValue * 100) / 100,
          surplus_value: Math.round(surplusValue * 100) / 100,
        };
      },
      { timeout: 60_000 }
    );

    await writeAuditLog({
      userId: access.userId,
      userName: access.userName,
      action: 'INVENTORY_COUNT_APPLIED',
      entity: 'inventory_count',
      entityId: count.id,
      summary:
        `Conteo físico ${folio} aplicado: ${result.adjusted} ajuste(s) de ${result.counted} artículo(s) contados; ` +
        `faltantes $${result.shortage_value.toFixed(2)}, sobrantes $${result.surplus_value.toFixed(2)}.`,
      meta: result,
    });
    emitRefresh('refresh_inventory');
    emitRefresh('refresh_inventory_counts');
    res.json({ status: 'APLICADO', ...result });
  } catch (error) {
    sendError(res, error, 'No se pudo aplicar el conteo');
  }
};
