import api from './axios';

export type CustomFieldEntity = 'WORK_ORDER' | 'ASSET' | 'ITEM';
export type CustomFieldType = 'TEXT' | 'TEXTAREA' | 'NUMBER' | 'DATE' | 'SELECT' | 'BOOLEAN';

export interface CustomFieldOption {
  value: string;
  label: string;
}

export interface CustomFieldDefinition {
  id: string;
  entity: CustomFieldEntity;
  key: string;
  label: string;
  field_type: CustomFieldType;
  options?: CustomFieldOption[] | null;
  required: boolean;
  is_active: boolean;
  sort_order: number;
}

export interface CustomFieldWithValue extends CustomFieldDefinition {
  value: string | null;
}

export const getCustomFields = async (entity?: CustomFieldEntity): Promise<CustomFieldDefinition[]> =>
  (await api.get('/custom-fields', { params: entity ? { entity } : undefined })).data;

export const createCustomField = async (data: {
  entity: CustomFieldEntity;
  label: string;
  key?: string;
  field_type: CustomFieldType;
  options?: CustomFieldOption[];
  required?: boolean;
}): Promise<CustomFieldDefinition> => (await api.post('/custom-fields', data)).data;

export const updateCustomField = async (
  id: string,
  data: {
    label?: string;
    field_type?: CustomFieldType;
    options?: CustomFieldOption[];
    required?: boolean;
    is_active?: boolean;
    sort_order?: number;
  }
): Promise<CustomFieldDefinition> => (await api.put(`/custom-fields/${id}`, data)).data;

export const deleteCustomField = async (id: string): Promise<void> => {
  await api.delete(`/custom-fields/${id}`);
};

export const getCustomFieldValues = async (
  entity: CustomFieldEntity,
  entityId: string
): Promise<CustomFieldWithValue[]> =>
  (await api.get(`/custom-fields/values/${entity}/${entityId}`)).data.fields;

export const saveCustomFieldValues = async (
  entity: CustomFieldEntity,
  entityId: string,
  values: Record<string, string>
): Promise<void> => {
  await api.put(`/custom-fields/values/${entity}/${entityId}`, { values });
};

export const ENTITY_LABELS: Record<CustomFieldEntity, string> = {
  WORK_ORDER: 'Órdenes de trabajo',
  ASSET: 'Activos',
  ITEM: 'Repuestos',
};

export const TYPE_LABELS: Record<CustomFieldType, string> = {
  TEXT: 'Texto corto',
  TEXTAREA: 'Texto largo',
  NUMBER: 'Número',
  DATE: 'Fecha',
  SELECT: 'Lista de opciones',
  BOOLEAN: 'Sí / No',
};

/** Filtro de listados por campo personalizado (M-8). `value` = '__empty__' para «sin capturar». */
export type CustomFieldFilterValue = { key: string; value: string } | null;
export const CUSTOM_FIELD_EMPTY = '__empty__';

/** Parámetros del listado para el filtro (`cf` y `cfv`). */
export const customFieldParams = (filter: CustomFieldFilterValue): { cf?: string; cfv?: string } =>
  filter && filter.key && filter.value ? { cf: filter.key, cfv: filter.value } : {};

type BulkField = Pick<CustomFieldDefinition, 'id' | 'key' | 'label' | 'field_type' | 'options'>;

/** Valores de muchos registros a la vez (para exportar). */
export const getCustomFieldValuesBulk = async (
  entity: CustomFieldEntity,
  ids: string[],
): Promise<{ fields: BulkField[]; values: Record<string, Record<string, string>> }> =>
  (await api.post(`/custom-fields/values-bulk/${entity}`, { ids })).data;

/** Texto legible de un valor guardado (opciones por su nombre, Sí/No). */
export function formatCustomFieldValue(
  field: Pick<CustomFieldDefinition, 'field_type' | 'options'>,
  value: string | null | undefined,
): string {
  if (value == null || value === '') return '';
  if (field.field_type === 'BOOLEAN') return value === 'true' ? 'Sí' : 'No';
  if (field.field_type === 'SELECT') {
    return field.options?.find((option) => option.value === value)?.label ?? value;
  }
  return value;
}

/**
 * Columnas de campos personalizados para una exportación (M-8): agrega a cada fila una columna
 * por campo activo, con el nombre del campo como encabezado. Si falla, la exportación sigue sin
 * ellas.
 */
export async function withCustomFieldColumns<T extends Record<string, unknown>>(
  entity: CustomFieldEntity,
  records: Array<{ id: string }>,
  rows: T[],
): Promise<Array<T & Record<string, string>>> {
  try {
    const { fields, values } = await getCustomFieldValuesBulk(entity, records.map((r) => r.id));
    if (!fields.length) return rows as Array<T & Record<string, string>>;
    return rows.map((row, i) => {
      const own = values[records[i]?.id] ?? {};
      const extra: Record<string, string> = {};
      for (const field of fields) {
        let header = field.label;
        while (header in row || header in extra) header = `${header} *`;
        extra[header] = formatCustomFieldValue(field, own[field.key]);
      }
      return { ...row, ...extra };
    });
  } catch {
    return rows as Array<T & Record<string, string>>;
  }
}
