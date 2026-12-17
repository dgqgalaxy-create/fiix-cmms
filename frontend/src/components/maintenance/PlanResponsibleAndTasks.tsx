import { useEffect, useState } from 'react';
import Select from 'react-select';
import { ArrowDown, ArrowUp, ListChecks, Plus, Trash2, Users } from 'lucide-react';
import { getUsers, type User } from '../../api/users';
import { getCrews, type Crew } from '../../api/crews';
import { useModuleEnabled } from '../../hooks/useFeatures';
import { SearchableSelect } from '../ui/SearchableSelect';

const MAX_TASKS = 50;

/**
 * Responsables, cuadrilla y pasos del plan preventivo. Lo elegido aquí se copia a
 * cada orden que genere el plan: los responsables quedan asignados (y reciben el
 * aviso) y los pasos se palomean dentro de la orden antes de poder finalizarla.
 */
export function PlanResponsibleAndTasks({
  assignedUserIds,
  crewId,
  tasks,
  onChange,
}: {
  assignedUserIds: string[];
  crewId: string | null;
  tasks: string[];
  onChange: (next: { assigned_user_ids?: string[]; crew_id?: string | null; tasks?: string[] }) => void;
}) {
  const [users, setUsers] = useState<User[]>([]);
  const [crews, setCrews] = useState<Crew[]>([]);
  const crewsOn = useModuleEnabled('crews');
  const [draft, setDraft] = useState('');

  useEffect(() => {
    let cancelled = false;
    getUsers()
      .then((list) => {
        if (!cancelled) setUsers(list.filter((user) => user.is_active && user.role !== 'OBSERVADOR'));
      })
      .catch(() => undefined);
    if (crewsOn) getCrews()
      .then((list) => {
        if (!cancelled) setCrews(list.filter((crew) => crew.is_active));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [crewsOn]);

  const userOptions = users
    .map((user) => ({ value: user.id, label: user.name }))
    .sort((a, b) => a.label.localeCompare(b.label, 'es'));

  /** Agrega el texto del borrador; si trae varias líneas (pegadas), cada línea es un paso. */
  const addDraft = (text = draft) => {
    const lines = text.split(/\r?\n/).map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean);
    if (lines.length === 0) return;
    onChange({ tasks: [...tasks, ...lines].slice(0, MAX_TASKS) });
    setDraft('');
  };

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= tasks.length) return;
    const next = [...tasks];
    [next[index], next[target]] = [next[target]!, next[index]!];
    onChange({ tasks: next });
  };

  return (
    <div className="mt-6 grid grid-cols-1 gap-6 border-t border-slate-100 pt-6 dark:border-slate-800 md:grid-cols-2">
      <div className="space-y-4">
        <h3 className="flex items-center gap-2 border-b pb-2 font-semibold text-slate-800 dark:text-slate-100">
          <Users size={16} aria-hidden className="text-emerald-600" />
          Responsables
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Se asignan solos a cada orden que genere el plan y reciben el aviso «Te asignaron la orden». Sin responsables, la orden queda sin asignar.
        </p>
        <div>
          <label className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200" htmlFor="plan-assignees">Técnicos</label>
          <Select
            inputId="plan-assignees"
            isMulti
            isClearable
            closeMenuOnSelect={false}
            placeholder="Sin responsables"
            noOptionsMessage={() => 'Sin coincidencias'}
            options={userOptions}
            value={userOptions.filter((option) => assignedUserIds.includes(option.value))}
            onChange={(selected) => onChange({ assigned_user_ids: selected.map((option) => option.value) })}
            menuPortalTarget={document.body}
            menuPosition="fixed"
            unstyled
            classNames={{
              control: () => 'min-h-10 px-3 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-200',
              valueContainer: () => 'gap-1',
              placeholder: () => 'text-slate-400',
              multiValue: () => 'bg-emerald-100 dark:bg-emerald-950 rounded px-1 text-emerald-800 dark:text-emerald-200',
              multiValueRemove: () => 'ml-1 hover:text-red-600',
              menu: () => 'mt-1 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg',
              option: ({ isFocused }) => `px-3 py-2 cursor-pointer ${isFocused ? 'bg-emerald-50 dark:bg-slate-800' : ''}`,
              clearIndicator: () => 'px-1 cursor-pointer',
              dropdownIndicator: () => 'pl-1',
            }}
            styles={{ menuPortal: (base) => ({ ...base, zIndex: 70 }) }}
          />
        </div>
        {crewsOn && <div>
          <label className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">Cuadrilla <span className="text-xs font-normal text-slate-400">(opcional)</span></label>
          <SearchableSelect
            value={crewId ?? ''}
            onChange={(value) => onChange({ crew_id: value || null })}
            options={crews.map((crew) => ({ value: crew.id, label: crew.name }))}
            allowEmpty
            emptyLabel="Sin cuadrilla"
            placeholder="Sin cuadrilla"
            inputClassName="w-full px-4 py-2 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none"
          />
        </div>}
      </div>

      <div className="space-y-3">
        <h3 className="flex items-center gap-2 border-b pb-2 font-semibold text-slate-800 dark:text-slate-100">
          <ListChecks size={16} aria-hidden className="text-emerald-600" />
          Pasos del preventivo
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          El técnico los marca como Hecho o No aplica dentro de la orden; no se puede finalizar con pasos pendientes. Puedes pegar una lista: cada renglón es un paso.
        </p>
        {tasks.length > 0 ? (
          <ol className="space-y-1.5">
            {tasks.map((task, index) => (
              <li key={`${index}-${task}`} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-900">
                <span className="w-5 shrink-0 text-right text-xs font-bold tabular-nums text-slate-400">{index + 1}.</span>
                <input
                  value={task}
                  maxLength={300}
                  onChange={(event) => onChange({ tasks: tasks.map((item, i) => (i === index ? event.target.value : item)) })}
                  aria-label={`Paso ${index + 1}`}
                  className="min-w-0 flex-1 bg-transparent text-sm text-slate-800 outline-none dark:text-slate-100"
                />
                <button type="button" onClick={() => move(index, -1)} disabled={index === 0} title="Subir" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-800">
                  <ArrowUp size={14} />
                </button>
                <button type="button" onClick={() => move(index, 1)} disabled={index === tasks.length - 1} title="Bajar" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-800">
                  <ArrowDown size={14} />
                </button>
                <button type="button" onClick={() => onChange({ tasks: tasks.filter((_, i) => i !== index) })} title="Quitar paso" className="rounded p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30">
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="rounded-xl border border-dashed border-slate-200 py-3 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">Sin pasos: la orden solo lleva la descripción.</p>
        )}
        {tasks.length < MAX_TASKS && (
          <div className="flex gap-2">
            <textarea
              rows={1}
              value={draft}
              maxLength={2000}
              placeholder="Ej. Revisar tensión de la banda"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  addDraft();
                }
              }}
              onPaste={(event) => {
                const text = event.clipboardData.getData('text');
                if (text.includes('\n')) {
                  event.preventDefault();
                  addDraft(text);
                }
              }}
              aria-label="Nuevo paso"
              className="min-w-0 flex-1 resize-none rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800"
            />
            <button type="button" onClick={() => addDraft()} title="Agregar paso" className="rounded-lg bg-slate-900 p-1.5 text-white transition-colors hover:bg-slate-800">
              <Plus size={20} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
