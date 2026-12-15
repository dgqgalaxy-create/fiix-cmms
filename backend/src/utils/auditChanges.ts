/**
 * Ayuda para auditar EDICIONES con valores anteriores/nuevos ("qué cambió").
 * Devuelve la lista de campos modificados con etiqueta legible y sus valores.
 */

export type FieldChange = { campo: string; antes: unknown; despues: unknown };

/** Normaliza un valor para comparar: null/undefined/'' → null; Date → ISO; resto igual. */
export function normalizeAuditValue(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.trim() === '') return null;
  return value;
}

/**
 * Compara `before` (estado previo) con los cambios que pidió el cliente
 * (`requested`, solo las claves presentes) y devuelve las diferencias.
 * `labels`: clave de base → etiqueta legible.
 */
export function diffRequestedChanges(
  before: Record<string, unknown>,
  requested: Record<string, unknown>,
  labels: Record<string, string>
): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const key of Object.keys(labels)) {
    if (!(key in requested)) continue; // el cliente no tocó este campo
    const antes = normalizeAuditValue(before[key]);
    const despues = normalizeAuditValue(requested[key]);
    if (JSON.stringify(antes) === JSON.stringify(despues)) continue;
    changes.push({ campo: labels[key], antes, despues });
  }
  return changes;
}

/** Recorta la lista de cambios para no inflar la bitácora (JsonB). */
export const MAX_AUDIT_CHANGES = 25;

/**
 * Compara dos versiones guardadas de un registro (antes / después de actualizar) en los campos
 * de `labels`. Útil cuando la actualización deriva valores (código regenerado, zona, etc.).
 */
export function diffRecords(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  labels: Record<string, string>
): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const [key, campo] of Object.entries(labels)) {
    const antes = normalizeAuditValue(before[key]);
    const despues = normalizeAuditValue(after[key]);
    if (JSON.stringify(antes) === JSON.stringify(despues)) continue;
    changes.push({ campo, antes, despues });
  }
  return changes.slice(0, MAX_AUDIT_CHANGES);
}

/** Campos del activo que se registran en su historial (clave → etiqueta legible). */
export const ASSET_AUDIT_LABELS: Record<string, string> = {
  name: 'nombre',
  internal_code: 'código',
  zone_id: 'zona',
  section: 'sección',
  asset_kind: 'tipo de activo',
  category_id: 'categoría',
  brand: 'marca',
  model: 'modelo',
  serial_number: 'número de serie',
  description: 'descripción',
  status: 'estado',
  is_critical: 'crítico',
  is_obsolete: 'obsoleto',
  vendor_id: 'proveedor',
  price: 'precio',
  acquisition_date: 'fecha de adquisición',
  useful_life_years: 'vida útil (años)',
  residual_value: 'valor residual',
  warranty_until: 'garantía hasta',
  warranty_notes: 'notas de garantía',
  image_url: 'foto',
  document_url: 'documento',
};
