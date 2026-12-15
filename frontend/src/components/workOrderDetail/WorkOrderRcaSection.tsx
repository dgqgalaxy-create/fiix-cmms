import { useEffect, useState } from 'react';
import { GitBranch, Lightbulb } from 'lucide-react';
import { SearchableSelect } from '../ui/SearchableSelect';
import { getRcaSuggestions, type RcaSuggestion } from '../../api/failureInsights';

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
  assetId,
}: {
  tree: RcaProblem[];
  value: RcaSelection;
  onChange: (next: RcaSelection) => void;
  readOnly: boolean;
  recorded: { problem?: { name: string } | null; cause?: { name: string } | null; remedy?: { name: string } | null };
  /** Equipo de la orden: sus causas/soluciones previas se sugieren primero. */
  assetId?: string;
}) {
  const causes = tree.find((p) => p.id === value.problemId)?.causes ?? [];
  const remedies = causes.find((c) => c.id === value.causeId)?.remedies ?? [];
  const suggestionKey = !readOnly && value.problemId ? `${value.problemId}|${assetId ?? ''}` : '';
  const [loaded, setLoaded] = useState<{ key: string; list: RcaSuggestion[] } | null>(null);

  useEffect(() => {
    if (!suggestionKey) return;
    let cancelled = false;
    getRcaSuggestions(value.problemId, assetId)
      .then((list) => { if (!cancelled) setLoaded({ key: suggestionKey, list }); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [suggestionKey, value.problemId, assetId]);

  const suggestions = loaded && loaded.key === suggestionKey ? loaded.list : [];

  // Solo lo que sigue en el catálogo activo del problema elegido.
  const usable = suggestions
    .map((item) => {
      const cause = causes.find((c) => c.id === item.cause_id);
      if (!cause) return null;
      const remedyOk = item.remedy_id && cause.remedies?.some((r) => r.id === item.remedy_id);
      return { ...item, remedy_id: remedyOk ? item.remedy_id : null, remedy_name: remedyOk ? item.remedy_name : null };
    })
    .filter((item): item is RcaSuggestion => item !== null);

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

        {value.problemId && usable.length > 0 && (
          <div className="animate-in fade-in duration-200 rounded-lg border border-orange-200 bg-white/70 p-2.5 dark:border-orange-900 dark:bg-slate-900/60">
            <span className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-orange-800 dark:text-orange-200">
              <Lightbulb size={13} aria-hidden /> Lo más registrado para este problema
            </span>
            <div className="flex flex-col gap-1.5">
              {usable.map((item) => {
                const selected = value.causeId === item.cause_id && (value.remedyId || null) === item.remedy_id;
                const label = item.remedy_name ? `${item.cause_name} → ${item.remedy_name}` : item.cause_name;
                const times = item.asset_count > 0
                  ? (item.count === 1 ? '1 vez, en este equipo' : `${item.count} veces · ${item.asset_count} en este equipo`)
                  : (item.count === 1 ? '1 vez' : `${item.count} veces`);
                return (
                  <button
                    key={`${item.cause_id}-${item.remedy_id ?? ''}`}
                    type="button"
                    onClick={() => onChange({ problemId: value.problemId, causeId: item.cause_id, remedyId: item.remedy_id ?? '' })}
                    aria-pressed={selected}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${selected
                      ? 'border-orange-500 bg-orange-100 text-orange-900 dark:border-orange-500 dark:bg-orange-900/50 dark:text-orange-50'
                      : 'border-orange-200 bg-white text-slate-700 hover:bg-orange-50 dark:border-orange-900 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-orange-950/40'}`}
                  >
                    <span className="min-w-0 font-medium">{label}</span>
                    <span className="shrink-0 text-[11px] text-slate-500 dark:text-slate-400">{times}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[11px] text-orange-700/80 dark:text-orange-300/80">Toca una para llenar causa y solución; puedes cambiarlas abajo.</p>
          </div>
        )}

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
