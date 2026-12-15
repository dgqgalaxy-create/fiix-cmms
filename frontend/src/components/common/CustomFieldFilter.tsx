import { useEffect, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import {
  CUSTOM_FIELD_EMPTY,
  getCustomFields,
  type CustomFieldDefinition,
  type CustomFieldEntity,
  type CustomFieldFilterValue,
} from '../../api/customFields';
import { useSocketRefresh } from '../../hooks/useSocketRefresh';

type Props = {
  entity: CustomFieldEntity;
  value: CustomFieldFilterValue;
  onChange: (next: CustomFieldFilterValue) => void;
  className?: string;
};

const BASE =
  'px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-600 dark:text-slate-200 focus:outline-none focus:border-emerald-500 shadow-sm';

/**
 * Filtro por campo personalizado (M-8): primero el campo, luego el valor. No se muestra si la
 * empresa no ha creado campos para esta entidad. El texto libre se aplica al dejar de escribir.
 */
export function CustomFieldFilter({ entity, value, onChange, className = '' }: Props) {
  const [fields, setFields] = useState<CustomFieldDefinition[]>([]);
  const [draft, setDraft] = useState(value?.value ?? '');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    getCustomFields(entity)
      .then((rows) => alive && setFields(rows.filter((row) => row.is_active)))
      .catch(() => alive && setFields([]));
    return () => {
      alive = false;
    };
  }, [entity, reloadKey]);
  useSocketRefresh('refresh_custom_fields', () => setReloadKey((n) => n + 1));

  // Al limpiar filtros desde fuera, vaciar también el texto escrito (ajuste durante el render).
  const outside = `${value?.key ?? ''}\u0000${value?.value ?? ''}`;
  const [seenOutside, setSeenOutside] = useState(outside);
  if (seenOutside !== outside) {
    setSeenOutside(outside);
    setDraft(value?.value ?? '');
  }

  const field = fields.find((f) => f.key === value?.key) ?? null;
  const isFreeText = field ? !['SELECT', 'BOOLEAN'].includes(field.field_type) : false;

  // Texto libre: aplicar 400 ms después de la última tecla.
  useEffect(() => {
    if (!field || !isFreeText) return;
    if (draft === (value?.value ?? '')) return;
    const t = window.setTimeout(() => onChange({ key: field.key, value: draft.trim() }), 400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al cambiar el texto
  }, [draft]);

  if (fields.length === 0) return null;

  return (
    <div className={`flex items-center gap-1.5 ${className}`}>
      <SlidersHorizontal size={14} className="shrink-0 text-slate-400" aria-hidden />
      <select
        className={`${BASE} max-w-[180px]`}
        value={value?.key ?? ''}
        title="Filtrar por campo personalizado"
        aria-label="Campo personalizado"
        onChange={(event) => {
          const key = event.target.value;
          setDraft('');
          onChange(key ? { key, value: '' } : null);
        }}
      >
        <option value="">Campo personalizado…</option>
        {fields.map((f) => (
          <option key={f.id} value={f.key}>
            {f.label}
          </option>
        ))}
      </select>
      {field &&
        (field.field_type === 'SELECT' || field.field_type === 'BOOLEAN' ? (
          <select
            className={`${BASE} max-w-[180px]`}
            value={value?.value ?? ''}
            aria-label={`Valor de ${field.label}`}
            onChange={(event) => onChange({ key: field.key, value: event.target.value })}
          >
            <option value="">Cualquier valor</option>
            {field.field_type === 'BOOLEAN' ? (
              <>
                <option value="true">Sí</option>
                <option value="false">No</option>
              </>
            ) : (
              <>
                {(field.options ?? []).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
                <option value={CUSTOM_FIELD_EMPTY}>Sin capturar</option>
              </>
            )}
          </select>
        ) : (
          <input
            className={`${BASE} w-[150px]`}
            type={field.field_type === 'NUMBER' ? 'number' : field.field_type === 'DATE' ? 'date' : 'text'}
            value={draft === CUSTOM_FIELD_EMPTY ? '' : draft}
            placeholder={field.field_type === 'TEXT' || field.field_type === 'TEXTAREA' ? 'Contiene…' : ''}
            aria-label={`Valor de ${field.label}`}
            onChange={(event) => setDraft(event.target.value)}
          />
        ))}
    </div>
  );
}
