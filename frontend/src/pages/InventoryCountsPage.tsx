import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ClipboardCheck, EyeOff, Loader2, Plus, RefreshCw, Target, TrendingDown, TrendingUp } from 'lucide-react';
import {
  apiErrorMessage,
  createInventoryCount,
  getInventoryCountOptions,
  listInventoryCounts,
  previewInventoryCount,
  type CountOptions,
  type InventoryCount,
} from '../api/inventoryCounts';
import { Button, Field, Input, Modal, Select, Textarea } from '../components/ui';
import { CountStatusPill, ProgressBar } from '../components/inventory/CountStatusPill';
import { useSocketRefresh } from '../hooks/useSocketRefresh';
import { formatCurrency } from '../utils/currency';
import { formatDate } from '../utils/dateUtils';

type Tab = 'open' | 'closed' | 'all';

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'open', label: 'Abiertos' },
  { key: 'closed', label: 'Cerrados' },
  { key: 'all', label: 'Todos' },
];

const DAY_MS = 86400000;

/** Formulario «Nuevo conteo» con vista previa en vivo de cuántos artículos entran. */
function NewCountModal({ isOpen, onClose, onCreated }: { isOpen: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const [options, setOptions] = useState<CountOptions | null>(null);
  const [locationId, setLocationId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [onlyWithStock, setOnlyWithStock] = useState(false);
  const [assignedTo, setAssignedTo] = useState('');
  const [blind, setBlind] = useState(true);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [preview, setPreview] = useState<{ key: string; items: number; busy: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || options) return;
    let cancelled = false;
    getInventoryCountOptions()
      .then((data) => {
        if (!cancelled) setOptions(data);
      })
      .catch((err) => {
        if (!cancelled) setError(apiErrorMessage(err, 'No se pudieron cargar las ubicaciones y categorías.'));
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, options]);

  const scopeKey = `${locationId}|${categoryId}|${onlyWithStock}`;
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      previewInventoryCount({ location_id: locationId || null, category_id: categoryId || null, only_with_stock: onlyWithStock })
        .then((data) => {
          if (!cancelled) setPreview({ key: scopeKey, items: data.items, busy: data.busy });
        })
        .catch(() => {
          if (!cancelled) setPreview(null);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOpen, locationId, categoryId, onlyWithStock, scopeKey]);

  const previewReady = preview?.key === scopeKey;
  const maxLines = options?.max_lines ?? 1500;
  const tooMany = previewReady && preview.items > maxLines;
  const empty = previewReady && preview.items === 0;

  const handleCreate = async () => {
    setSaving(true);
    setError(null);
    try {
      const created = await createInventoryCount({
        location_id: locationId || null,
        category_id: categoryId || null,
        only_with_stock: onlyWithStock,
        assigned_to_id: assignedTo || null,
        blind,
        name: name.trim() || undefined,
        notes: notes.trim() || undefined,
      });
      onCreated(created.id);
    } catch (err) {
      setError(apiErrorMessage(err, 'No se pudo crear el conteo.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Nuevo conteo físico"
      description="Elige qué contar y quién lo cuenta. Las existencias se ajustan hasta que revises y apliques el conteo."
      icon={<ClipboardCheck className="mt-1 text-emerald-600" size={22} />}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => void handleCreate()} disabled={saving || !previewReady || empty || tooMany}>
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
            Crear conteo{previewReady && !empty && !tooMany ? ` (${preview.items} artículos)` : ''}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Ubicación" hint="Lo más práctico: un anaquel o almacén por conteo.">
            <Select value={locationId} onChange={(event) => setLocationId(event.target.value)}>
              <option value="">Todas las ubicaciones</option>
              {options?.locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name} ({location.items})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Categoría">
            <Select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
              <option value="">Todas las categorías</option>
              {options?.categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name} ({category.items})
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
          <input type="checkbox" checked={onlyWithStock} onChange={(event) => setOnlyWithStock(event.target.checked)} className="h-4 w-4 accent-emerald-600" />
          Solo artículos con existencia en el sistema
        </label>

        <div
          className={`rounded-xl border px-3 py-2 text-sm ${
            tooMany || empty
              ? 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300'
          }`}
        >
          {!previewReady ? (
            <span className="flex items-center gap-2">
              <Loader2 size={14} className="animate-spin" /> Calculando artículos…
            </span>
          ) : empty ? (
            preview.busy > 0
              ? `Los ${preview.busy} artículos de este alcance ya están en otro conteo abierto.`
              : 'No hay artículos activos con este alcance.'
          ) : tooMany ? (
            `Son ${preview.items} artículos; el máximo por conteo es ${maxLines}. Elige una ubicación o categoría.`
          ) : (
            <>
              Se contarán <b>{preview.items}</b> artículo(s).
              {preview.busy > 0 && ` ${preview.busy} ya están en otro conteo abierto y no se incluyen.`}
            </>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="¿Quién cuenta?" hint="Recibe un aviso y ve el conteo en su celular.">
            <Select value={assignedTo} onChange={(event) => setAssignedTo(event.target.value)}>
              <option value="">Sin asignar (lo cuento yo)</option>
              {options?.users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Nombre (opcional)" hint="Si lo dejas vacío se usa el alcance.">
            <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} placeholder="Ej. Anaquel A — diciembre" />
          </Field>
        </div>

        <label className="flex items-start gap-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-700">
          <input type="checkbox" checked={blind} onChange={(event) => setBlind(event.target.checked)} className="mt-0.5 h-4 w-4 accent-emerald-600" />
          <span>
            <span className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
              <EyeOff size={14} /> Conteo ciego (recomendado)
            </span>
            <span className="block text-xs text-slate-500 dark:text-slate-400">
              Quien cuenta no ve cuánto dice el sistema. Así cuenta lo que realmente hay en el estante y no «confirma» el número.
            </span>
          </span>
        </label>

        <Field label="Notas (opcional)">
          <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} maxLength={1000} />
        </Field>

        {error && (
          <p className="flex items-start gap-2 text-sm text-rose-600">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

export function InventoryCountsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = (['open', 'closed', 'all'].includes(searchParams.get('tab') ?? '') ? searchParams.get('tab') : 'open') as Tab;

  const [counts, setCounts] = useState<InventoryCount[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [creating, setCreating] = useState(false);
  const requestKey = `${tab}#${reloadTick}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let cancelled = false;
    listInventoryCounts(tab)
      .then((data) => {
        if (cancelled) return;
        setCounts(data.counts);
        setCanManage(data.can_manage);
        setError(null);
        setLoadedKey(requestKey);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(apiErrorMessage(err, 'No se pudieron cargar los conteos.'));
        setLoadedKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, requestKey]);

  const reload = useCallback(() => setReloadTick((tick) => tick + 1), []);
  useSocketRefresh('refresh_inventory_counts', reload);

  // Indicadores de los conteos aplicados en los últimos 90 días (se calculan con «Cerrados»/«Todos»).
  const [kpiCounts, setKpiCounts] = useState<InventoryCount[] | null>(null);
  useEffect(() => {
    if (!canManage) return;
    let cancelled = false;
    listInventoryCounts('closed')
      .then((data) => {
        if (cancelled) return;
        const since = Date.now() - 90 * DAY_MS;
        setKpiCounts(data.counts.filter((count) => count.status === 'APLICADO' && count.applied_at && Date.parse(count.applied_at) >= since));
      })
      .catch(() => {
        if (!cancelled) setKpiCounts(null);
      });
    return () => {
      cancelled = true;
    };
  }, [canManage, reloadTick]);

  const kpis = useMemo(() => {
    if (!kpiCounts || kpiCounts.length === 0) return null;
    let counted = 0;
    let exact = 0;
    let shortage = 0;
    let surplus = 0;
    for (const count of kpiCounts) {
      const summary = count.summary;
      counted += summary.counted;
      exact += summary.counted - (summary.with_variance ?? 0);
      shortage += summary.shortage_value ?? 0;
      surplus += summary.surplus_value ?? 0;
    }
    return {
      counts: kpiCounts.length,
      counted,
      accuracy: counted ? Math.round((exact / counted) * 1000) / 10 : null,
      shortage,
      surplus,
    };
  }, [kpiCounts]);

  const setTab = (next: Tab) => {
    const params = new URLSearchParams(searchParams);
    params.set('tab', next);
    setSearchParams(params, { replace: true });
  };

  return (
    <div className="mx-auto max-w-[1300px] space-y-4 p-3 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-black tracking-tight text-slate-900 dark:text-white sm:text-2xl">
            <ClipboardCheck className="text-emerald-600" size={26} /> Conteos físicos
          </h1>
          <p className="hidden sm:block mt-1 max-w-3xl text-xs text-slate-500 dark:text-slate-400 sm:text-sm">
            Cuenta lo que hay en el estante, compáralo con el sistema y ajusta las existencias con un registro de cada diferencia.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={reload}
            className="inline-flex items-center rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            title="Actualizar"
          >
            {loading ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
          </button>
          {canManage && (
            <Button onClick={() => setCreating(true)}>
              <Plus size={16} /> Nuevo conteo
            </Button>
          )}
        </div>
      </div>

      {canManage && kpis && (
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3 sm:grid-cols-3">
          <div className="col-span-2 sm:col-span-1 min-w-0 rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-500">
              <Target size={14} /> Exactitud de inventario (90 días)
            </div>
            <p className="mt-1 text-2xl font-black text-slate-900 dark:text-white">{kpis.accuracy === null ? '—' : `${kpis.accuracy} %`}</p>
            <p className="text-[11px] sm:text-[11.5px] text-slate-500">
              Artículos que coincidieron con el sistema · {kpis.counted} contados en {kpis.counts} conteo(s)
            </p>
          </div>
          <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-500">
              <TrendingDown size={14} /> Faltantes ajustados
            </div>
            <p className="mt-1 text-xl sm:text-2xl font-black text-rose-600 dark:text-rose-400">{formatCurrency(kpis.shortage)}</p>
            <p className="text-[11px] sm:text-[11.5px] text-slate-500">Refacciones que el sistema tenía y no estaban</p>
          </div>
          <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-500">
              <TrendingUp size={14} /> Sobrantes ajustados
            </div>
            <p className="mt-1 text-xl sm:text-2xl font-black text-emerald-600 dark:text-emerald-400">{formatCurrency(kpis.surplus)}</p>
            <p className="text-[11px] sm:text-[11.5px] text-slate-500">Refacciones en estante que el sistema no tenía</p>
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
          {TABS.map((option) => (
            <button
              key={option.key}
              type="button"
              onClick={() => setTab(option.key)}
              className={`rounded-full px-3 py-1 text-[12px] font-bold transition-colors ${
                tab === option.key
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {option.label}
            </button>
          ))}
          {!canManage && <span className="ml-2 text-[11.5px] text-slate-500">Se muestran los conteos asignados a ti.</span>}
        </div>

        {error && (
          <div className="m-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {error}
          </div>
        )}

        {loading && counts.length === 0 && (
          <div className="px-4 py-12 text-center text-sm text-slate-500">
            <Loader2 className="mx-auto mb-2 animate-spin text-emerald-600" size={20} /> Cargando…
          </div>
        )}

        {!loading && counts.length === 0 && !error && (
          <div className="px-4 py-12 text-center">
            <ClipboardCheck className="mx-auto mb-2 text-slate-300" size={32} />
            <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
              {tab === 'open' ? 'No hay conteos abiertos.' : 'No hay conteos en esta vista.'}
            </p>
            {canManage && tab === 'open' && (
              <p className="mt-1 text-xs text-slate-500">
                Empieza con una ubicación pequeña: un anaquel por semana mantiene el inventario confiable sin parar el almacén.
              </p>
            )}
          </div>
        )}

        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {counts.map((count) => {
            const summary = count.summary;
            const showNumbers = summary.accuracy_pct !== undefined;
            return (
              <li key={count.id}>
                <button
                  type="button"
                  onClick={() => navigate(`/inventory/counts/${count.id}`)}
                  className="grid w-full gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40 md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)] md:items-center"
                >
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-black text-slate-500">{count.folio_label}</span>
                      <CountStatusPill status={count.status} />
                      {count.blind && (
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-slate-400" title="Conteo ciego">
                          <EyeOff size={11} /> ciego
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block truncate text-sm font-bold text-slate-800 dark:text-slate-100">{count.name}</span>
                    <span className="block truncate text-[11.5px] text-slate-500">{count.scope_label}</span>
                  </span>
                  <span className="text-[12px] text-slate-600 dark:text-slate-300">
                    <span className="block">
                      <span className="text-slate-400">Cuenta:</span> {count.assigned_to?.name ?? count.created_by.name}
                    </span>
                    <span className="block text-[11px] text-slate-400">
                      Creado {formatDate(count.created_at)}
                      {count.applied_at ? ` · aplicado ${formatDate(count.applied_at)}` : ''}
                    </span>
                  </span>
                  <span>
                    <span className="mb-1 flex justify-between text-[11px] font-semibold text-slate-500">
                      <span>Avance</span>
                      <span className="tabular-nums">
                        {summary.counted}/{summary.lines}
                      </span>
                    </span>
                    <ProgressBar value={summary.progress_pct} tone={count.status === 'EN_CONTEO' ? 'sky' : 'emerald'} />
                  </span>
                  <span className="text-[12px] md:text-right">
                    {showNumbers && summary.counted > 0 ? (
                      <>
                        <span className="block font-bold text-slate-700 dark:text-slate-200">
                          Exactitud {summary.accuracy_pct === null ? '—' : `${summary.accuracy_pct} %`}
                        </span>
                        <span
                          className={`block text-[11.5px] font-semibold ${
                            (summary.net_value ?? 0) < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500'
                          }`}
                        >
                          Neto {formatCurrency(summary.net_value ?? 0)}
                        </span>
                      </>
                    ) : (
                      <span className="text-[11.5px] text-slate-400">{summary.pending} por contar</span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <NewCountModal
        isOpen={creating}
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          setCreating(false);
          navigate(`/inventory/counts/${id}`);
        }}
      />
    </div>
  );
}
