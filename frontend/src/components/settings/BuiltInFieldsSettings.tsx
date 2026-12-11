import { useEffect, useState } from 'react';
import { Loader2, RotateCcw, Save } from 'lucide-react';
import {
  fetchFieldConfig,
  saveFieldConfig,
  type BuiltInFieldDef,
  type FieldConfig,
  type FieldConfigPayload,
  type FieldEntity,
  type FieldSetting,
} from '../../api/fieldConfig';
import { notify } from '../../utils/feedback';
import { asApiError } from '../../utils/apiError';

type Props = { entity: FieldEntity };

/**
 * Campos propios de Manvik: cada empresa oculta los que no usa, les cambia el nombre o los hace
 * obligatorios. Los campos que la app necesita (título, zona, activo, nombre…) no aparecen aquí.
 */
export const BuiltInFieldsSettings = ({ entity }: Props) => {
  const [payload, setPayload] = useState<FieldConfigPayload | null>(null);
  const [draft, setDraft] = useState<FieldConfig | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetchFieldConfig(true).then((data) => {
      if (!alive) return;
      setPayload(data);
      setDraft(data.config);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!payload || !draft) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-slate-500">
        <Loader2 size={16} className="animate-spin" /> Cargando campos…
      </div>
    );
  }

  const fields: BuiltInFieldDef[] = payload.fields[entity] ?? [];
  const current = draft[entity] ?? {};
  const dirty = JSON.stringify(draft) !== JSON.stringify(payload.config);

  const update = (key: string, patch: Partial<FieldSetting>) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const next: FieldSetting = { ...(prev[entity]?.[key] ?? {}), ...patch };
      return { ...prev, [entity]: { ...prev[entity], [key]: next } };
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      const saved = await saveFieldConfig(draft);
      setPayload(saved);
      setDraft(saved.config);
      notify('Campos guardados. Los formularios ya usan la nueva configuración.', 'success');
    } catch (caught) {
      notify(asApiError(caught).response?.data?.error || 'No se pudo guardar la configuración de campos', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="border-b border-slate-100 p-6 dark:border-slate-800">
        <h2 className="text-lg font-bold text-slate-800 dark:text-slate-200">Campos de Manvik</h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Oculta los campos que tu empresa no usa, cámbiales el nombre o hazlos obligatorios. Los datos ya capturados no se
          borran al ocultar un campo. Los campos indispensables (título, zona, activo, nombre…) siempre se muestran.
        </p>
      </div>

      <div className="overflow-x-auto p-4">
        <table className="w-full min-w-[520px] text-sm">
          <thead>
            <tr className="text-left text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              <th className="pb-2 pr-3">Campo</th>
              <th className="pb-2 pr-3">Nombre en tu empresa</th>
              <th className="pb-2 pr-3 text-center">Mostrar</th>
              <th className="pb-2 text-center">Obligatorio</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {fields.map((def) => {
              const setting = current[def.key] ?? {};
              const shown = !setting.hidden;
              const required = shown && (setting.required ?? !!def.defaultRequired);
              return (
                <tr key={def.key} className={shown ? '' : 'opacity-60'}>
                  <td className="py-2 pr-3 font-semibold text-slate-700 dark:text-slate-200">{def.label}</td>
                  <td className="py-2 pr-3">
                    <input
                      aria-label={`Nombre de ${def.label}`}
                      value={setting.label ?? ''}
                      placeholder={def.label}
                      maxLength={60}
                      onChange={(event) => update(def.key, { label: event.target.value })}
                      className="ui-input py-1.5 text-sm"
                    />
                  </td>
                  <td className="py-2 pr-3 text-center">
                    <input
                      type="checkbox"
                      aria-label={`Mostrar ${def.label}`}
                      className="h-4 w-4 accent-emerald-600 disabled:opacity-40"
                      checked={shown}
                      disabled={!def.hideable}
                      title={def.hideable ? '' : 'Este campo no se puede ocultar'}
                      onChange={(event) => update(def.key, { hidden: !event.target.checked })}
                    />
                  </td>
                  <td className="py-2 text-center">
                    <input
                      type="checkbox"
                      aria-label={`Obligatorio ${def.label}`}
                      className="h-4 w-4 accent-emerald-600 disabled:opacity-40"
                      checked={required}
                      disabled={!def.requirable || !shown}
                      title={def.requirable ? '' : 'Este campo siempre tiene un valor'}
                      onChange={(event) => update(def.key, { required: event.target.checked })}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-slate-100 p-4 dark:border-slate-800">
        <button
          type="button"
          disabled={!dirty || saving}
          onClick={() => setDraft(payload.config)}
          className="ui-btn-secondary"
        >
          <RotateCcw size={15} /> Deshacer
        </button>
        <button type="button" disabled={!dirty || saving} onClick={() => void save()} className="ui-btn-primary">
          {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Guardar campos
        </button>
      </div>
    </div>
  );
};
