import { GitBranch } from 'lucide-react';
import { SearchableSelect } from '../ui/SearchableSelect';

/** Catálogo del árbol de fallas tal como lo devuelve GET /api/rca/tree. */
export type RcaRemedy = { id: string; name: string };
export type RcaCause = { id: string; name: string; remedies?: RcaRemedy[] };
export type RcaProblem = { id: string; name: string; causes?: RcaCause[] };

export type RcaSelection = { problemId: string; causeId: string; remedyId: string };

/**
 * «Árbol de Fallas (RCA)» del detalle de la orden: problema → causa → solución, en cascada
 * (al cambiar un nivel se limpian los de abajo). En solo lectura muestra lo registrado.
 */
export function WorkOrderRcaSection({
  tree,
  value,
  onChange,
  readOnly,
  recorded,
}: {
  tree: RcaProblem[];
  value: RcaSelection;
  onChange: (next: RcaSelection) => void;
  readOnly: boolean;
  recorded: { problem?: { name: string } | null; cause?: { name: string } | null; remedy?: { name: string } | null };
}) {
  const causes = tree.find((p) => p.id === value.problemId)?.causes ?? [];
  const remedies = causes.find((c) => c.id === value.causeId)?.remedies ?? [];

  return (
    <div className="mt-4 p-4 bg-orange-50 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-900 rounded-xl">
      <label className="block text-sm font-bold text-orange-800 dark:text-orange-200 mb-1 flex items-center gap-2">
        <GitBranch size={16} /> Árbol de Fallas (RCA) — opcional
      </label>
      {!readOnly ? (
        <>
      <p className="text-xs text-orange-700/80 dark:text-orange-300/80 mb-3">
        Puedes dejarlo vacío y guardar igual. Úsalo solo si el problema/causa/solución ya existen en el catálogo.
      </p>
      <div className="space-y-3">
        <div>
          <span className="text-xs font-semibold text-orange-700 dark:text-orange-300 block mb-1">Problema Encontrado</span>
          <SearchableSelect
            value={value.problemId}
            onChange={(v) => onChange({ problemId: v, causeId: '', remedyId: '' })}
            options={tree.map((p) => ({ value: p.id, label: p.name }))}
            allowEmpty
            emptyLabel="Sin registrar / no aplica..."
            placeholder="Buscar problema…"
            inputClassName="w-full px-3 py-2 pr-8 border border-orange-200 dark:border-orange-800 rounded-lg text-sm bg-white dark:bg-slate-900"
          />
        </div>

        {value.problemId && (
          <div className="animate-in fade-in duration-200">
            <span className="text-xs font-semibold text-orange-700 dark:text-orange-300 block mb-1">Causa Raíz</span>
            <SearchableSelect
              value={value.causeId}
              onChange={(v) => onChange({ ...value, causeId: v, remedyId: '' })}
              options={causes.map((c) => ({
                value: c.id,
                label: c.name,
              }))}
              allowEmpty
              emptyLabel="Selecciona la Causa..."
              placeholder="Buscar causa…"
              inputClassName="w-full px-3 py-2 pr-8 border border-orange-200 dark:border-orange-800 rounded-lg text-sm bg-white dark:bg-slate-900"
            />
          </div>
        )}

        {value.causeId && (
          <div className="animate-in fade-in duration-200">
            <span className="text-xs font-semibold text-orange-700 dark:text-orange-300 block mb-1">Solución / Acción Tomada</span>
            <SearchableSelect
              value={value.remedyId}
              onChange={(v) => onChange({ ...value, remedyId: v })}
              options={remedies.map((r) => ({
                value: r.id,
                label: r.name,
              }))}
              allowEmpty
              emptyLabel="Selecciona la Solución..."
              placeholder="Buscar solución…"
              inputClassName="w-full px-3 py-2 pr-8 border border-orange-200 dark:border-orange-800 rounded-lg text-sm bg-white dark:bg-slate-900"
            />
          </div>
        )}
      </div>
        </>
      ) : (
        <div className="mt-2 space-y-1.5 text-sm text-orange-900 dark:text-orange-100">
          {recorded.problem || recorded.cause || recorded.remedy ? (
            <>
              <p><span className="font-semibold">Problema:</span> {recorded.problem?.name || '—'}</p>
              <p><span className="font-semibold">Causa:</span> {recorded.cause?.name || '—'}</p>
              <p><span className="font-semibold">Solución:</span> {recorded.remedy?.name || '—'}</p>
            </>
          ) : (
            <p className="text-orange-700/80 dark:text-orange-300/80 italic">Sin RCA registrado (opcional).</p>
          )}
        </div>
      )}
    </div>
  );
}
