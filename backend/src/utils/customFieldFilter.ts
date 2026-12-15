import prisma from '../config/prisma';

export type CustomFieldEntity = 'WORK_ORDER' | 'ASSET' | 'ITEM';

/** Tipos cuyo valor se compara por coincidencia parcial; el resto, por valor exacto. */
const PARTIAL_TYPES = new Set(['TEXT', 'TEXTAREA']);

/** Valor especial del filtro para «sin capturar». */
export const EMPTY_FILTER_VALUE = '__empty__';

/**
 * Filtro de listados por campo personalizado (M-8): `?cf=<clave>&cfv=<valor>`.
 * Devuelve la condición Prisma a agregar al `where` del listado, o null si no hay filtro.
 * Los valores viven en una tabla genérica (sin relación con la entidad), así que se resuelven
 * primero los ids que coinciden.
 */
export async function customFieldWhere(
  query: Record<string, unknown>,
  entity: CustomFieldEntity,
): Promise<Record<string, unknown> | null> {
  const key = typeof query.cf === 'string' ? query.cf.trim() : '';
  const raw = typeof query.cfv === 'string' ? query.cfv.trim() : '';
  if (!key || !raw) return null;

  const field = await prisma.customFieldDefinition.findUnique({
    where: { entity_key: { entity, key } },
    select: { id: true, field_type: true },
  });
  // Campo inexistente: no coincide nada (mejor que ignorar el filtro y mostrar todo).
  if (!field) return { id: { in: [] } };

  if (raw === EMPTY_FILTER_VALUE) {
    const filled = await prisma.customFieldValue.findMany({
      where: { field_id: field.id, NOT: { value: null } },
      select: { entity_id: true },
    });
    return { id: { notIn: filled.map((v) => v.entity_id) } };
  }

  // Sí/No: «No» también incluye los registros donde nunca se capturó el campo.
  if (field.field_type === 'BOOLEAN' && raw === 'false') {
    const yes = await prisma.customFieldValue.findMany({
      where: { field_id: field.id, value: 'true' },
      select: { entity_id: true },
    });
    return { id: { notIn: yes.map((v) => v.entity_id) } };
  }

  const value = raw.slice(0, 200);
  const rows = await prisma.customFieldValue.findMany({
    where: {
      field_id: field.id,
      value: PARTIAL_TYPES.has(field.field_type) ? { contains: value, mode: 'insensitive' } : { equals: value },
    },
    select: { entity_id: true },
  });
  return { id: { in: rows.map((r) => r.entity_id) } };
}

/** Une la condición del campo personalizado al `where` existente de un listado. */
export function withCustomField(
  where: Record<string, unknown>,
  extra: Record<string, unknown> | null,
): Record<string, unknown> {
  if (!extra) return where;
  return Object.keys(where).length ? { AND: [where, extra] } : extra;
}
