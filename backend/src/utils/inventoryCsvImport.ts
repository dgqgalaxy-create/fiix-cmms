import fs from 'fs';
import { parse } from 'csv-parse/sync';
import { Role } from '@prisma/client';
import bcrypt from 'bcrypt';
import defaultPrisma from '../config/prisma';
import type { Prisma } from '@prisma/client';
import { parseCsvDate } from './parseCsvDate';
import type { ImportFileLike } from './runCsvImport';

export type InventoryRowProblem = { row: number; reason: string };

export type InventoryImportDetails = {
  /** Movimientos nuevos creados. */
  created: number;
  /** Filas que ya existían sin cambios (mismo external_id o misma tupla) → omitidas. */
  skippedExisting: number;
  /** Movimientos ya importados que cambiaron en el origen (cantidad, fecha, motivo…) → actualizados. */
  updated: number;
  /**
   * Movimientos importados por versiones antiguas SIN external_id que corresponden a una fila del
   * archivo: se les asigna su ID en lugar de crear un duplicado.
   */
  adopted: number;
  /** Movimientos importados que ya no existen en el origen (borrados en AppSheet) → eliminados. */
  removed: number;
  /** Copias viejas sin ID de un movimiento que ya existe con su ID (duplicados de imports antiguos) → eliminadas. */
  duplicatesRemoved: number;
  /** Si no se eliminaron los borrados porque el archivo parecía incompleto, el motivo. */
  removalSkipped?: string;
  /** Filas que no se pudieron importar, con motivo (fila del CSV = nº línea, header = 1). */
  ignored: InventoryRowProblem[];
  /** Usuarios inexistentes que se crearon automáticamente (inactivos), como antes. */
  autoCreatedUsers: number;
};

/** Prefijo de los movimientos importados desde la pestaña Inventory (Google Sheets / AppSheet). */
export const IMPORTED_MOVEMENT_PREFIX = 'INV:';
/** Tolerancia al emparejar con movimientos viejos sin ID (zona horaria de imports antiguos). */
const LEGACY_MATCH_MS = 26 * 3_600_000;
/**
 * Para eliminar movimientos borrados en el origen, el archivo debe traer al menos esta fracción de
 * los movimientos ya importados (protege contra un archivo cortado o una pestaña equivocada).
 */
const MIN_COMPLETE_FRACTION = 0.8;
/** Marca interna: ese ID ya se procesó en este archivo (fila repetida). */
const CLAIMED_IN_FILE = Object.freeze({}) as never;

function readImportFileUtf8(file: ImportFileLike): string {
  if (file.buffer && file.buffer.length > 0) {
    return file.buffer.toString('utf8');
  }
  if (file.path && fs.existsSync(file.path)) {
    return fs.readFileSync(file.path, 'utf8');
  }
  return '';
}

/** Motivo comparable: sin acentos, en mayúsculas y con espacios simples. */
export function normalizeReason(reason: string): string {
  return reason
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const parseNumber = (val: unknown): number => {
  if (val === null || val === undefined) return 0;
  const cleaned = String(val).replace(/,/g, '').trim();
  const n = Number(cleaned);
  return Number.isNaN(n) ? 0 : n;
};

/**
 * Importa movimientos desde `Items - Inventory.csv` SIN borrar el historial.
 *
 * Antes este bloque hacía `TRUNCATE "InventoryTransaction" CASCADE` y volvía a
 * insertar el CSV, con lo que un re-import borraba los movimientos capturados en
 * la app (salidas offline, consumos de OT, recepciones de OC…). Ahora:
 *
 * - Nunca borra: solo CREA movimientos que no existan.
 * - Dedupe por `external_id` (columna "Inventory ID" de Sheets) y, como respaldo,
 *   por tupla exacta (item, usuario, cantidad, motivo, fecha) para CSVs antiguos
 *   o datos previos sin external_id.
 * - Las filas que no pueden importarse (usuario/repuesto inexistente, fila
 *   incompleta) se REPORTAN con fila y motivo en vez de descartarse en silencio.
 * - Los usuarios que faltan se siguen auto-creando (inactivos) para no perder el
 *   histórico (comportamiento v1.11.10).
 */
export async function importInventoryTransactionsFile(
  file: ImportFileLike,
  opts?: { dryRun?: boolean; client?: Prisma.TransactionClient; strict?: boolean }
): Promise<InventoryImportDetails> {
  const prisma = opts?.client ?? defaultPrisma;
  const details: InventoryImportDetails = {
    created: 0,
    skippedExisting: 0,
    updated: 0,
    adopted: 0,
    removed: 0,
    duplicatesRemoved: 0,
    ignored: [],
    autoCreatedUsers: 0,
  };

  const data = parse(readImportFileUtf8(file), {
    columns: true,
    skip_empty_lines: true,
  }) as Array<Record<string, string>>;
  if (data.length === 0) return details;

  const allUsers = await prisma.user.findMany();
  const allItems = await prisma.item.findMany();
  const userMap: Record<string, string> = Object.fromEntries(allUsers.map((u) => [u.email, u.id]));
  const itemMap: Record<string, string> = Object.fromEntries(
    allItems.map((i) => [i.internal_code, i.id])
  );

  // Usuarios que aparecen en movimientos pero no existen → auto-crear (inactivos).
  // En modo vista previa (dryRun) no se crea nada: solo se informa cuántos se crearían.
  const invDefaultHash = await bcrypt.hash('CMMS2026*', 10);
  const missingEmails = new Set<string>();
  for (const row of data) {
    const email = row['User ID'] ? row['User ID'].trim() : '';
    if (email && !userMap[email]) missingEmails.add(email);
  }
  if (opts?.dryRun) {
    details.autoCreatedUsers = missingEmails.size;
    // Marcador virtual: en la vista previa las filas de esos usuarios SÍ se contarían.
    for (const email of missingEmails) userMap[email] = '__auto__';
  } else {
    for (const email of missingEmails) {
      try {
        const created = await prisma.user.create({
          data: {
            name: email.split('@')[0],
            email,
            password_hash: invDefaultHash,
            role: Role.TECNICO,
            is_active: false,
            must_change_password: true,
          },
        });
        userMap[email] = created.id;
        details.autoCreatedUsers++;
      } catch (e) {
        // Carrera con otra creación simultánea; se reporta la fila como ignorada.
        if (opts?.strict) throw e;
        console.error('Inventory user auto-create error', email, e);
      }
    }
  }

  // Movimientos ya existentes.
  const existing = await prisma.inventoryTransaction.findMany({
    select: {
      id: true,
      external_id: true,
      item_id: true,
      user_id: true,
      amount: true,
      reason: true,
      created_at: true,
      work_order_id: true,
      client_request_id: true,
      count_line: { select: { id: true } },
    },
  });
  type Existing = (typeof existing)[number];
  const byExternalId = new Map<string, Existing | typeof CLAIMED_IN_FILE>();
  const tupleKey = (itemId: string, userId: string, amount: number, reason: string, date: Date | null) =>
    `${itemId}|${userId}|${amount}|${reason}|${date ? date.getTime() : ''}`;
  // El motivo se compara sin acentos, mayúsculas ni espacios extra: imports antiguos guardaron
  // «RAÚL» / «LÍNEA» donde AppSheet hoy dice «RAUL» / «LINEA», y esas copias no se emparejaban
  // (quedaban duplicadas y el stock salía de menos, p. ej. MTTO-0168: 29 en vez de 35).
  const looseKey = (itemId: string, userId: string, amount: number, reason: string) =>
    `${itemId}|${userId}|${amount}|${normalizeReason(reason)}`;
  const existingTuples = new Set<string>();
  // Movimientos sin ID que pudo crear un import antiguo (no los de la app: OT, offline, conteo).
  const legacyByKey = new Map<string, Existing[]>();
  for (const t of existing) {
    if (t.external_id) byExternalId.set(t.external_id, t);
    existingTuples.add(tupleKey(t.item_id, t.user_id, t.amount, t.reason ?? '', t.created_at));
    if (!t.external_id && !t.work_order_id && !t.client_request_id && !t.count_line) {
      const k = looseKey(t.item_id, t.user_id, t.amount, t.reason ?? '');
      const list = legacyByKey.get(k) ?? [];
      list.push(t);
      legacyByKey.set(k, list);
    }
  }
  const claimedLegacy = new Set<string>();
  const takeLegacy = (k: string, date: Date): Existing | null => {
    const list = legacyByKey.get(k);
    if (!list) return null;
    let best: Existing | null = null;
    for (const t of list) {
      if (claimedLegacy.has(t.id)) continue;
      const gap = Math.abs(t.created_at.getTime() - date.getTime());
      if (gap <= LEGACY_MATCH_MS && (!best || gap < Math.abs(best.created_at.getTime() - date.getTime()))) best = t;
    }
    if (best) claimedLegacy.add(best.id);
    return best;
  };

  const seenExternalInFile = new Set<string>();
  const seenTupleInFile = new Set<string>();
  const creates: Array<{
    item_id: string;
    user_id: string;
    amount: number;
    reason: string;
    created_at: Date;
    external_id?: string;
  }> = [];
  const updates: Array<{ id: string; data: { item_id: string; user_id: string; amount: number; reason: string; created_at: Date; external_id?: string } }> = [];
  /** Movimientos con ID presentes en el archivo (para emparejar copias viejas sin ID). */
  const fileMovements: Array<{ key: string; date: Date }> = [];

  data.forEach((row, idx) => {
    const csvLine = idx + 2; // header = fila 1
    const email = row['User ID'] ? row['User ID'].trim() : null;
    const itemCode = row['Item ID'] ? row['Item ID'].trim() : null;
    const rawExternal = row['Inventory ID'] ? String(row['Inventory ID']).trim() : '';
    const externalId = rawExternal ? `${IMPORTED_MOVEMENT_PREFIX}${rawExternal}` : null;
    // Aunque la fila no se pueda importar, su ID cuenta como «sigue existiendo en el origen».
    if (externalId) seenExternalInFile.add(externalId);

    if (!email || !itemCode) {
      details.ignored.push({ row: csvLine, reason: 'Fila incompleta (falta User ID o Item ID)' });
      return;
    }

    const itemId = itemMap[itemCode];
    if (!itemId) {
      details.ignored.push({ row: csvLine, reason: `Repuesto inexistente: ${itemCode}` });
      return;
    }

    const userId = userMap[email];
    if (!userId) {
      details.ignored.push({ row: csvLine, reason: `Usuario inexistente y no se pudo crear: ${email}` });
      return;
    }

    const date = parseCsvDate(row['DateTime']);
    const amount = parseNumber(row['Amount']);
    const reason = row['Reason'] || 'Sin motivo';
    if (!date || !Number.isFinite(amount) || amount === 0) {
      details.ignored.push({ row: csvLine, reason: 'Fecha o cantidad inválida' });
      return;
    }

    // Dedupe: con external_id ("Inventory ID") la clave ES exclusiva — dos movimientos legítimos
    // idénticos pero con IDs distintos NUNCA se descartan. La tupla (item|usuario|cantidad|motivo|
    // fecha) solo se usa como respaldo para filas SIN external_id (CSVs antiguos).
    if (externalId) {
      const prev = byExternalId.get(externalId);
      const wanted = { item_id: itemId, user_id: userId, amount, reason, created_at: date };
      if (prev) {
        if (prev === CLAIMED_IN_FILE) {
          details.skippedExisting++;
          return;
        }
        // Ya importado: si cambió en el origen (se editó en AppSheet), se actualiza.
        const changed =
          prev.item_id !== itemId ||
          (prev.user_id !== userId && userId !== '__auto__') ||
          prev.amount !== amount ||
          (prev.reason ?? '') !== reason ||
          prev.created_at.getTime() !== date.getTime();
        if (changed) updates.push({ id: prev.id, data: wanted });
        else details.skippedExisting++;
        byExternalId.set(externalId, CLAIMED_IN_FILE);
        fileMovements.push({ key: looseKey(itemId, userId, amount, reason), date });
        return;
      }
      byExternalId.set(externalId, CLAIMED_IN_FILE);
      fileMovements.push({ key: looseKey(itemId, userId, amount, reason), date });
      // Importado por una versión antigua sin ID: se le asigna en vez de duplicarlo.
      const legacy = takeLegacy(looseKey(itemId, userId, amount, reason), date);
      if (legacy) {
        updates.push({ id: legacy.id, data: { ...wanted, external_id: externalId } });
        details.adopted++;
        return;
      }
    } else {
      const tup = tupleKey(itemId, userId, amount, reason, date);
      if (existingTuples.has(tup) || seenTupleInFile.has(tup)) {
        details.skippedExisting++;
        return;
      }
      seenTupleInFile.add(tup);
    }

    creates.push({
      item_id: itemId,
      user_id: userId,
      amount,
      reason,
      created_at: date,
      ...(externalId ? { external_id: externalId } : {}),
    });
  });

  if (opts?.strict && details.ignored.length) {
    const bad = details.ignored[0];
    throw new Error(`Movimientos, fila ${bad.row}: ${bad.reason}`);
  }

  // Borrados en el origen: movimientos importados (INV:) cuyo ID ya no viene en el archivo.
  // Solo si el archivo parece completo; nunca los ligados a una OT o a un conteo físico.
  const importedInDb = existing.filter((t) => t.external_id?.startsWith(IMPORTED_MOVEMENT_PREFIX));
  const stillThere = importedInDb.filter((t) => seenExternalInFile.has(t.external_id as string)).length;
  const toRemove: string[] = [];
  if (importedInDb.length > 0) {
    if (stillThere < importedInDb.length * MIN_COMPLETE_FRACTION) {
      details.removalSkipped =
        `El archivo trae ${stillThere} de ${importedInDb.length} movimientos ya importados: parece incompleto, ` +
        'así que no se eliminó ninguno de los que faltan.';
    } else {
      for (const t of importedInDb) {
        if (seenExternalInFile.has(t.external_id as string)) continue;
        if (t.work_order_id || t.count_line) continue;
        toRemove.push(t.id);
        details.removed++;
      }
    }
  }

  // Copias viejas sin ID (imports antiguos) de un movimiento que ya existe con su ID.
  for (const m of fileMovements) {
    const dup = takeLegacy(m.key, m.date);
    if (dup) {
      toRemove.push(dup.id);
      details.duplicatesRemoved++;
    }
  }

  if (opts?.dryRun) {
    details.created = creates.length;
    details.updated = updates.length - details.adopted;
    return details;
  }

  for (const u of updates) {
    await prisma.inventoryTransaction.update({ where: { id: u.id }, data: u.data });
  }
  details.updated = updates.length - details.adopted;
  if (toRemove.length > 0) {
    await prisma.inventoryTransaction.deleteMany({ where: { id: { in: toRemove } } });
  }
  if (creates.length > 0) {
    // skipDuplicates: red de seguridad extra si dos procesos importan a la vez.
    const res = await prisma.inventoryTransaction.createMany({
      data: creates,
      skipDuplicates: true,
    });
    details.created = res.count;
    details.skippedExisting += creates.length - details.created;
  }

  return details;
}

export type StockRecalcResult = {
  /** Repuestos revisados. */
  checked: number;
  /** Repuestos cuyo stock no coincidía con la suma de sus movimientos y se corrigió. */
  fixed: number;
  /** Ejemplos (hasta 20): código, stock anterior y nuevo. */
  examples: Array<{ code: string; before: number; after: number }>;
};

/**
 * Deja el stock de cada repuesto igual a la suma de sus movimientos (entradas − salidas).
 *
 * Es la misma regla que usa la app en cada salida, entrada, recepción de OC o conteo, y la misma que
 * usa AppSheet (Stock = SUM de Inventory). Antes, al reimportar, el stock se quedaba con el valor de la
 * PRIMERA importación: los movimientos nuevos se agregaban pero el stock no cambiaba.
 *
 * `codes`: solo esos repuestos (los que vienen en el archivo); sin `codes`, todos.
 */
export async function recalcStockFromLedger(
  client: Prisma.TransactionClient = defaultPrisma,
  codes?: Iterable<string>
): Promise<StockRecalcResult> {
  const codeSet = codes ? new Set([...codes].map((c) => c.trim()).filter(Boolean)) : null;
  const items = await client.item.findMany({
    where: codeSet ? { internal_code: { in: [...codeSet] } } : undefined,
    select: { id: true, internal_code: true, stock: true },
  });
  const sums = await client.inventoryTransaction.groupBy({
    by: ['item_id'],
    where: { item_id: { in: items.map((i) => i.id) } },
    _sum: { amount: true },
  });
  const ledger = new Map(sums.map((r) => [r.item_id, r._sum.amount ?? 0]));
  const result: StockRecalcResult = { checked: items.length, fixed: 0, examples: [] };
  for (const item of items) {
    const target = Math.round((ledger.get(item.id) ?? 0) * 1e6) / 1e6;
    if (Math.abs(target - item.stock) < 1e-6) continue;
    await client.item.update({ where: { id: item.id }, data: { stock: target } });
    result.fixed++;
    if (result.examples.length < 20) result.examples.push({ code: item.internal_code, before: item.stock, after: target });
  }
  return result;
}
