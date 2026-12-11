import prisma from '../config/prisma';

/**
 * Campos propios configurables (Configuración → Campos personalizados → Campos de Manvik).
 *
 * Cada empresa puede ocultar, renombrar o hacer obligatorio un campo propio de Manvik en los
 * formularios de órdenes de trabajo, activos y repuestos, sin tocar el código. Los campos que la
 * app necesita para funcionar (título, zona, activo, nombre…) no aparecen aquí: no se pueden ocultar.
 */
export type FieldEntity = 'WORK_ORDER' | 'ASSET' | 'ITEM';

export type BuiltInFieldDef = {
  key: string;
  label: string;
  /** Se puede ocultar del formulario (siempre tiene un valor por defecto seguro). */
  hideable: boolean;
  /** Se puede marcar como obligatorio. */
  requirable: boolean;
  /** Obligatorio de fábrica (antes de que la empresa lo cambie). */
  defaultRequired?: boolean;
  /** Campo del cuerpo de la petición de alta que se valida en el servidor. */
  body?: string;
  /** Archivo de la petición de alta que se valida en el servidor. */
  file?: string;
};

export const BUILT_IN_FIELDS: Record<FieldEntity, BuiltInFieldDef[]> = {
  WORK_ORDER: [
    { key: 'description', label: 'Descripción', hideable: true, requirable: true, body: 'description' },
    { key: 'category', label: 'Categoría', hideable: true, requirable: true, body: 'category_id' },
    { key: 'priority', label: 'Prioridad', hideable: true, requirable: false },
    { key: 'maintenance_type', label: 'Tipo de mantenimiento', hideable: true, requirable: false },
    { key: 'scheduled_date', label: 'Fecha programada', hideable: true, requirable: true, body: 'scheduled_date' },
    { key: 'due_date', label: 'Fecha límite', hideable: true, requirable: true, body: 'due_date' },
    { key: 'estimated_hours', label: 'Horas estimadas', hideable: true, requirable: false },
    { key: 'requester', label: 'Nombre del solicitante', hideable: true, requirable: true, defaultRequired: true, body: 'requester_name' },
    { key: 'production_group', label: 'Grupo de producción', hideable: true, requirable: false },
    { key: 'machine_stopped', label: 'Paro de máquina', hideable: true, requirable: false },
    { key: 'assigned_technicians', label: 'Personal asignado', hideable: true, requirable: true, body: 'assigned_technicians_ids' },
    { key: 'request_image', label: 'Foto de la falla', hideable: true, requirable: true, file: 'request_image' },
  ],
  ASSET: [
    { key: 'category', label: 'Categoría', hideable: true, requirable: true, body: 'category_id' },
    { key: 'parent', label: 'Pertenece a (equipo padre)', hideable: true, requirable: false },
    { key: 'flags', label: 'Equipo crítico / obsoleto', hideable: true, requirable: false },
    { key: 'brand', label: 'Marca', hideable: true, requirable: true, defaultRequired: true, body: 'brand' },
    { key: 'model', label: 'Modelo', hideable: true, requirable: true, defaultRequired: true, body: 'model' },
    { key: 'vendor', label: 'Proveedor', hideable: true, requirable: true, body: 'vendor_id' },
    { key: 'price', label: 'Precio de compra', hideable: true, requirable: true, body: 'price' },
    { key: 'acquisition_date', label: 'Fecha de adquisición', hideable: true, requirable: true, body: 'acquisition_date' },
    { key: 'useful_life', label: 'Vida útil (años)', hideable: true, requirable: true, body: 'useful_life_years' },
    { key: 'residual_value', label: 'Valor residual', hideable: true, requirable: true, body: 'residual_value' },
    { key: 'serial_number', label: 'Número de serie', hideable: true, requirable: true, body: 'serial_number' },
    { key: 'image', label: 'Foto del equipo', hideable: true, requirable: true, file: 'image' },
    { key: 'document', label: 'Ficha técnica / manual', hideable: true, requirable: true, file: 'document' },
    { key: 'description', label: 'Descripción', hideable: true, requirable: true, body: 'description' },
    { key: 'parts', label: 'Refacciones que usa este activo', hideable: true, requirable: false },
  ],
  ITEM: [
    { key: 'image', label: 'Imagen del repuesto', hideable: true, requirable: false },
    { key: 'description', label: 'Descripción', hideable: true, requirable: true, body: 'description' },
    { key: 'category', label: 'Categoría', hideable: true, requirable: true, body: 'category_id' },
    { key: 'location', label: 'Ubicación', hideable: true, requirable: true, body: 'location_id' },
    { key: 'vendor', label: 'Proveedor', hideable: true, requirable: true, body: 'vendor_id' },
    { key: 'cost', label: 'Costo ($)', hideable: true, requirable: true, body: 'purchase_cost' },
    { key: 'minimum_inventory', label: 'Stock mínimo', hideable: false, requirable: false },
    { key: 'uom', label: 'Unidad', hideable: false, requirable: false },
    { key: 'qty_mode', label: 'Cantidades (enteros / decimales)', hideable: true, requirable: false },
  ],
};

export type FieldSetting = { hidden?: boolean; required?: boolean; label?: string };
export type FieldConfig = Record<FieldEntity, Record<string, FieldSetting>>;

const ENTITIES: FieldEntity[] = ['WORK_ORDER', 'ASSET', 'ITEM'];
const MAX_LABEL = 60;

/**
 * Limpia la configuración que llega del cliente: solo claves conocidas, solo lo que cada campo
 * permite y etiquetas cortas. Lo que coincide con el valor de fábrica no se guarda.
 */
export function sanitizeFieldConfig(input: unknown): FieldConfig {
  const out: FieldConfig = { WORK_ORDER: {}, ASSET: {}, ITEM: {} };
  if (!input || typeof input !== 'object') return out;
  const raw = input as Record<string, unknown>;
  for (const entity of ENTITIES) {
    const entityRaw = raw[entity];
    if (!entityRaw || typeof entityRaw !== 'object') continue;
    for (const def of BUILT_IN_FIELDS[entity]) {
      const setting = (entityRaw as Record<string, unknown>)[def.key];
      if (!setting || typeof setting !== 'object') continue;
      const s = setting as Record<string, unknown>;
      const clean: FieldSetting = {};
      if (def.hideable && s.hidden === true) clean.hidden = true;
      if (def.requirable && typeof s.required === 'boolean' && s.required !== !!def.defaultRequired) {
        clean.required = s.required;
      }
      if (typeof s.label === 'string') {
        const label = s.label.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL);
        if (label && label !== def.label) clean.label = label;
      }
      // Oculto y obligatorio a la vez no tiene sentido: manda oculto.
      if (clean.hidden) delete clean.required;
      if (Object.keys(clean).length > 0) out[entity][def.key] = clean;
    }
  }
  return out;
}

let cache: { at: number; config: FieldConfig } | null = null;
const TTL_MS = 15_000;

export async function getFieldConfig(force = false): Promise<FieldConfig> {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return cache.config;
  const settings = await prisma.systemSettings.findFirst({ select: { field_config: true } });
  const config = sanitizeFieldConfig(settings?.field_config);
  cache = { at: Date.now(), config };
  return config;
}

export function clearFieldConfigCache(): void {
  cache = null;
}

/** ¿El campo es obligatorio con la configuración actual? */
export function isFieldRequired(config: FieldConfig, entity: FieldEntity, def: BuiltInFieldDef): boolean {
  const s = config[entity][def.key];
  if (s?.hidden) return false;
  return s?.required ?? !!def.defaultRequired;
}

function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (Array.isArray(value)) return value.every(isEmptyValue);
  return String(value).trim() === '';
}

/**
 * Valida en el servidor los campos que la empresa marcó como obligatorios al dar de alta un registro.
 * Devuelve el mensaje de error del primer campo que falta, o null si todo está bien.
 */
export async function missingRequiredField(
  entity: FieldEntity,
  body: Record<string, unknown> | undefined,
  files?: Record<string, unknown[]> | unknown
): Promise<string | null> {
  const config = await getFieldConfig();
  const fileMap = (files && typeof files === 'object' && !Array.isArray(files) ? files : {}) as Record<string, unknown[]>;
  for (const def of BUILT_IN_FIELDS[entity]) {
    // Solo lo que la empresa marcó como obligatorio: los obligatorios de fábrica se siguen pidiendo
    // en el formulario, como antes, para no romper altas automáticas (planes, importación, asistente).
    if (config[entity][def.key]?.required !== true) continue;
    const label = config[entity][def.key]?.label ?? def.label;
    if (def.body && isEmptyValue(body?.[def.body])) return `El campo «${label}» es obligatorio.`;
    if (def.file && !(fileMap[def.file]?.length)) return `El campo «${label}» es obligatorio.`;
  }
  return null;
}
