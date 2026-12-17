import { useState, useEffect, useMemo } from 'react';
import { CalendarClock, Package, Plus, Search, CheckCircle2, Clock, ChevronUp, ChevronDown, ChevronRight, Pencil, Pause, Play, Trash2, History, Zap, Users, ListChecks } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { MaintenancePlan } from '../api/maintenance';
import { getMaintenancePlans, updateMaintenancePlan, deleteMaintenancePlan, generatePlanNow, getPartsForecast } from '../api/maintenance';
import type { PartsNeed } from '../api/maintenance';
import { PlanPartsPanel } from '../components/maintenance/PlanPartsPanel';
import { useModuleEnabled } from '../hooks/useFeatures';
import { PlanHistoryModal } from '../components/maintenance/PlanHistoryModal';
import { formatWorkOrderFolio } from '../utils/folio';
import type { Asset } from '../api/assets';
import { getAssets } from '../api/assets';
import type { Item } from '../api/inventory';
import { getItems } from '../api/inventory';
import { MaintenancePlanModal } from '../components/maintenance/MaintenancePlanModal';
import { useSocketRefresh } from '../hooks/useSocketRefresh';
import { formatDate } from '../utils/dateUtils';
import { useAuth } from '../context/AuthContext';
import { ContextMenu } from '../components/common/ContextMenu';
import { PlanLaborBadge } from '../components/maintenance/PlanLaborBadge';
import { notify, confirmAction } from '../utils/feedback';
import { asApiError } from '../utils/apiError';

/** «Cada 2 semanas», «Cada mes»… */
function frequencyLabel(plan: MaintenancePlan): string {
  const n = plan.frequency_value;
  const unit: Record<MaintenancePlan['frequency_type'], [string, string]> = {
    DIAS: ['día', 'días'],
    SEMANAS: ['semana', 'semanas'],
    MESES: ['mes', 'meses'],
    ANUAL: ['año', 'años'],
  };
  const [one, many] = unit[plan.frequency_type] ?? [plan.frequency_type, plan.frequency_type];
  return n === 1 ? `Cada ${one}` : `Cada ${n} ${many}`;
}

/** Día civil (YYYY-MM-DD) en hora de planta, para comparar fechas sin la hora. */
const plantDay = (value: string | number | Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));

export const MaintenancePlansPage = () => {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const canManagePlans = hasPermission('MANAGE_MAINTENANCE_PLANS');
  const [plans, setPlans] = useState<MaintenancePlan[]>([]);
  // Referencia fija para «vence en 7 días» mientras la pantalla está abierta.
  const [now] = useState(() => Date.now());
  const [assets, setAssets] = useState<Asset[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [search, setSearch] = useState('');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<MaintenancePlan | undefined>();
  const [sortField, setSortField] = useState<'title' | 'frequency' | 'next_due' | 'status'>('title');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; plan: MaintenancePlan } | null>(null);
  const [historyPlan, setHistoryPlan] = useState<MaintenancePlan | null>(null);
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const showParts = searchParams.get('parts') === '1';
  const inventoryOn = useModuleEnabled('inventory');
  const [parts, setParts] = useState<PartsNeed[]>([]);
  const [partsLoading, setPartsLoading] = useState(true);
  const today = plantDay(now);

  const toggleParts = (open: boolean) => {
    const next = new URLSearchParams(searchParams);
    if (open) next.set('parts', '1');
    else next.delete('parts');
    setSearchParams(next, { replace: true });
  };

  const loadData = async () => {
    try {
      const [plansData, assetsData, itemsData] = await Promise.all([
        getMaintenancePlans(),
        getAssets(),
        getItems()
      ]);
      setPlans(plansData);
      setAssets(assetsData);
      setItems(itemsData);
    } catch (error) {
      console.error('Error loading maintenance data:', error);
    }
    try {
      const forecast = await getPartsForecast(7);
      setParts(forecast.items);
    } catch (error) {
      console.error('Error loading parts forecast:', error);
    } finally {
      setPartsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useSocketRefresh(['refresh_maintenance', 'refresh_assets', 'refresh_inventory'], () => { void loadData(); });

  const handleCreate = () => {
    setSelectedPlan(undefined);
    setIsModalOpen(true);
  };

  const handleEdit = (plan: MaintenancePlan) => {
    setSelectedPlan(plan);
    setIsModalOpen(true);
  };

  const handleToggleActive = async (plan: MaintenancePlan) => {
    const next = !plan.is_active;
    const ok = (await confirmAction(next ? `¿Pausar el plan «${plan.title}»?` : `¿Reactivar el plan «${plan.title}»?`));
    if (!ok) return;
    try {
      await updateMaintenancePlan(plan.id, { is_active: next });
      await loadData();
    } catch (caught) {
      const error = asApiError(caught);
      notify(error.response?.data?.error || 'No se pudo actualizar el plan.');
    }
  };

  const handleDelete = async (plan: MaintenancePlan) => {
    const ok = (await confirmAction(`¿Eliminar permanentemente el plan «${plan.title}»?`));
    if (!ok) return;
    try {
      await deleteMaintenancePlan(plan.id);
      await loadData();
    } catch (caught) {
      const error = asApiError(caught);
      notify(error.response?.data?.error || 'No se pudo eliminar el plan.');
    }
  };

  /** Crea ya la OT del plan; si tiene una abierta, pide confirmar antes de generar otra. */
  const handleGenerateNow = async (plan: MaintenancePlan) => {
    if (generatingId) return;
    const ok = await confirmAction(`¿Generar ahora la orden del plan «${plan.title}»? La próxima fecha del plan avanzará una frecuencia.`);
    if (!ok) return;
    setGeneratingId(plan.id);
    try {
      let result;
      try {
        result = await generatePlanNow(plan.id);
      } catch (caught) {
        const error = asApiError(caught);
        const open = (error.response?.data as { open_order?: { folio: number } } | undefined)?.open_order;
        if (error.response?.status !== 409 || !open) throw caught;
        const again = await confirmAction(`El plan ya tiene la orden ${formatWorkOrderFolio(open.folio)} abierta. ¿Generar otra de todos modos?`);
        if (!again) return;
        result = await generatePlanNow(plan.id, true);
      }
      notify(`Orden ${formatWorkOrderFolio(result.folio)} generada. Próxima fecha del plan: ${formatDate(result.next_due_date)}.`);
      await loadData();
    } catch (caught) {
      const error = asApiError(caught);
      notify(error.response?.data?.error || 'No se pudo generar la orden del plan.');
    } finally {
      setGeneratingId(null);
    }
  };

  const activePlans = plans.filter((plan) => plan.is_active);
  const overduePlans = activePlans.filter((plan) => plantDay(plan.next_due_date) < today).length;
  const withoutOwner = activePlans.filter((plan) => !(plan.assigned_user_ids?.length) && !plan.crew_id).length;
  const totals = plans.reduce((acc, plan) => ({ onTime: acc.onTime + (plan.compliance?.on_time ?? 0), late: acc.late + (plan.compliance?.late ?? 0) }), { onTime: 0, late: 0 });
  const partsShort = parts.filter((item) => item.missing > 0).length;
  const globalPct = totals.onTime + totals.late ? Math.round((totals.onTime / (totals.onTime + totals.late)) * 100) : null;

  const ownerText = (plan: MaintenancePlan) => {
    const names = (plan.assignees ?? []).map((user) => user.name.split(' ')[0]);
    if (plan.crew?.name) names.push(plan.crew.name);
    return names.join(', ');
  };

  const complianceBadge = (plan: MaintenancePlan) => {
    const pct = plan.compliance?.pct;
    if (pct === null || pct === undefined) return <span className="text-xs text-slate-400">—</span>;
    const tone = pct >= 90 ? 'bg-emerald-50 text-emerald-700 border-emerald-100 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-800/50' : pct >= 70 ? 'bg-amber-50 text-amber-700 border-amber-100 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-800/50' : 'bg-rose-50 text-rose-700 border-rose-100 dark:bg-rose-900/30 dark:text-rose-300 dark:border-rose-800/50';
    const measured = (plan.compliance?.on_time ?? 0) + (plan.compliance?.late ?? 0);
    return (
      <span className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-xs font-bold ${tone}`} title={`${plan.compliance?.on_time ?? 0} a tiempo de ${measured} cerradas con fecha límite`}>
        {`${pct}%`}
      </span>
    );
  };

  const dueCell = (plan: MaintenancePlan, compact = false) => {
    const day = plantDay(plan.next_due_date);
    const overdue = plan.is_active && day < today;
    const soon = !overdue && new Date(plan.next_due_date).getTime() <= now + 7 * 24 * 60 * 60 * 1000;
    return (
      <span className={`inline-flex items-center gap-1 ${overdue ? 'font-semibold text-rose-600 dark:text-rose-400' : soon ? 'font-semibold text-amber-600 dark:text-amber-400' : 'text-slate-700 dark:text-slate-300'}`}>
        <Clock size={compact ? 12 : 16} />
        {overdue ? `${formatDate(plan.next_due_date)} · vencido` : formatDate(plan.next_due_date)}
      </span>
    );
  };

  const openOrderChip = (plan: MaintenancePlan) =>
    plan.open_order ? (
      <button
        type="button"
        onClick={(event) => { event.stopPropagation(); navigate(`/dashboard?wo=${plan.open_order!.id}`); }}
        className="inline-flex items-center rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[11px] font-semibold text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300"
        title="Abrir la orden abierta de este plan"
      >
        {`Abierta: ${formatWorkOrderFolio(plan.open_order.folio)}`}
      </button>
    ) : null;

  const filteredPlans = plans.filter(p =>
    p.title.toLowerCase().includes(search.toLowerCase()) ||
    p.asset?.name.toLowerCase().includes(search.toLowerCase())
  );

  const sortedPlans = useMemo(() => {
    return [...filteredPlans].sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case 'title':
          cmp = a.title.localeCompare(b.title);
          break;
        case 'frequency':
          cmp = a.frequency_type.localeCompare(b.frequency_type) || a.frequency_value - b.frequency_value;
          break;
        case 'next_due':
          cmp = new Date(a.next_due_date).getTime() - new Date(b.next_due_date).getTime();
          break;
        case 'status':
          cmp = (a.is_active ? 1 : 0) - (b.is_active ? 1 : 0);
          break;
      }
      return sortDirection === 'asc' ? cmp : -cmp;
    });
  }, [filteredPlans, sortField, sortDirection]);

  const statusBadge = (plan: MaintenancePlan, compact = false) => {
    const pad = compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-xs';
    if (plan.is_active) {
      return (
        <span className={`inline-flex items-center gap-1 ${pad} bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 rounded-lg font-medium border border-emerald-100 dark:border-emerald-800/50`}>
          <CheckCircle2 size={compact ? 12 : 14} /> Activo
        </span>
      );
    }
    return (
      <span className={`inline-flex items-center gap-1 ${pad} bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 rounded-lg font-medium border border-slate-200 dark:border-slate-700`}>
        Pausado
      </span>
    );
  };

  return (
    <div className="space-y-3 sm:space-y-6 animate-in fade-in zoom-in-95 duration-300">
      <div className="flex flex-row sm:flex-col md:flex-row justify-between items-center sm:items-start md:items-center gap-2 sm:gap-4 mb-1 sm:mb-2">
        <div className="min-w-0 flex-1">
          <h1 className="text-lg sm:text-2xl md:text-3xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2 sm:gap-3">
            <CalendarClock className="text-blue-600 dark:text-blue-400 shrink-0" size={22} />
            <span className="truncate">Planes Preventivos</span>
          </h1>
          <p className="hidden sm:block text-slate-500 dark:text-slate-300 text-sm mt-1">
            Configura rutinas automáticas para tus equipos.
          </p>
        </div>
        <button
          type="button"
          onClick={handleCreate}
          className="shrink-0 flex items-center gap-1.5 bg-blue-600 text-white px-3 py-2 sm:px-4 sm:py-2.5 rounded-lg sm:rounded-xl hover:bg-blue-700 transition-all text-sm font-medium shadow-sm shadow-blue-600/20"
        >
          <Plus size={18} />
          <span className="sm:hidden">Nuevo</span>
          <span className="hidden sm:inline">Nuevo Plan</span>
        </button>
      </div>

      {plans.length > 0 && (
        <div className={`grid grid-cols-2 gap-2 sm:gap-3 ${inventoryOn ? 'sm:grid-cols-4' : 'sm:grid-cols-3'}`}>
          <div className="rounded-xl border border-slate-200 bg-white p-2.5 sm:p-3 dark:border-slate-700 dark:bg-slate-900" title="Órdenes de preventivo cerradas a más tardar en su fecha límite">
            <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Cumplimiento de preventivos</p>
            <p className={`mt-1 text-xl sm:text-2xl font-black leading-none tabular-nums ${globalPct === null ? 'text-slate-400' : globalPct >= 90 ? 'text-emerald-600' : globalPct >= 70 ? 'text-amber-600' : 'text-rose-600'}`}>{globalPct === null ? '—' : `${globalPct}%`}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-2.5 sm:p-3 dark:border-slate-700 dark:bg-slate-900">
            <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Planes vencidos</p>
            <p className={`mt-1 text-xl sm:text-2xl font-black leading-none tabular-nums ${overduePlans ? 'text-rose-600' : 'text-slate-800 dark:text-slate-100'}`}>{overduePlans}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-2.5 sm:p-3 dark:border-slate-700 dark:bg-slate-900" title="Planes activos sin técnicos ni cuadrilla: sus órdenes salen sin asignar">
            <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Sin responsable</p>
            <p className={`mt-1 text-xl sm:text-2xl font-black leading-none tabular-nums ${withoutOwner ? 'text-amber-600' : 'text-slate-800 dark:text-slate-100'}`}>{withoutOwner}</p>
          </div>
          {inventoryOn && <button
            type="button"
            onClick={() => toggleParts(!showParts)}
            aria-expanded={showParts}
            className={`rounded-xl border p-2.5 sm:p-3 text-left transition-colors ${showParts ? 'border-blue-400 bg-blue-50 dark:border-blue-600 dark:bg-blue-950/30' : 'border-slate-200 bg-white hover:border-blue-300 dark:border-slate-700 dark:bg-slate-900'}`}
            title="Repuestos que no alcanzan para los preventivos de los próximos 7 días"
          >
            <p className="flex items-center gap-1 text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400"><Package size={12} />Repuestos 7 días</p>
            <p className={`mt-1 text-xl sm:text-2xl font-black leading-none tabular-nums ${partsShort ? 'text-rose-600' : 'text-slate-800 dark:text-slate-100'}`}>{partsLoading ? '…' : partsShort ? `${partsShort} faltan` : 'OK'}</p>
          </button>}
        </div>
      )}

      {inventoryOn && showParts && <PlanPartsPanel items={parts} loading={partsLoading} onClose={() => toggleParts(false)} />}

      <div className="bg-white dark:bg-slate-900 rounded-xl sm:rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
        <div className="p-2.5 sm:p-4 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input
              type="text"
              placeholder="Buscar plan o equipo…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-2 text-sm bg-white dark:bg-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg sm:rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-transparent transition-all shadow-sm"
            />
          </div>
        </div>

        {/* Lista compacta móvil */}
        <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
          {sortedPlans.length === 0 ? (
            <div className="px-3 py-8 text-center text-sm text-slate-500">
              No se encontraron planes preventivos.
            </div>
          ) : (
            sortedPlans.map((plan) => {
              return (
                <div
                  key={plan.id}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleEdit(plan); }}
                  onClick={() => handleEdit(plan)}
                  onContextMenu={(e) => { if (canManagePlans) { e.preventDefault(); setCtxMenu({ x: e.clientX, y: e.clientY, plan }); } }}
                  className="w-full text-left px-3 py-2.5 active:bg-slate-50 dark:active:bg-slate-800 flex items-center gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-slate-800 dark:text-slate-100 truncate">
                        {plan.title}
                      </span>
                      {statusBadge(plan, true)}
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate font-mono">
                      {plan.asset?.internal_code}
                      {plan.asset?.name ? ` · ${plan.asset.name}` : ''}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-500 mt-0.5 flex items-center gap-2 flex-wrap">
                      <span className="px-1.5 py-0.5 bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 rounded font-medium">
                        {frequencyLabel(plan)}
                      </span>
                      {plan.schedule_mode === 'DESDE_CIERRE' && (
                        <span className="px-1.5 py-0.5 rounded bg-violet-50 font-medium text-violet-700 dark:bg-violet-900/30 dark:text-violet-300" title="La siguiente fecha se cuenta desde que se cierra la orden anterior">Desde el cierre</span>
                      )}
                      {dueCell(plan, true)}
                      {openOrderChip(plan)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1"><Users size={12} />{ownerText(plan) || 'Sin responsable'}</span>
                      {(plan.tasks?.length ?? 0) > 0 && <span className="inline-flex items-center gap-1"><ListChecks size={12} />{plan.tasks!.length === 1 ? '1 paso' : `${plan.tasks!.length} pasos`}</span>}
                      {complianceBadge(plan)}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <PlanLaborBadge plan={plan} canManage={false} onChanged={() => void loadData()} compact />
                      <button type="button" onClick={(e) => { e.stopPropagation(); setHistoryPlan(plan); }} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300">
                        <History size={12} /> Historial
                      </button>
                      {canManagePlans && plan.is_active && (
                        <button type="button" disabled={generatingId === plan.id} onClick={(e) => { e.stopPropagation(); void handleGenerateNow(plan); }} className="inline-flex items-center gap-1 rounded-lg border border-blue-200 px-2.5 py-1.5 text-xs font-semibold text-blue-700 disabled:opacity-50 dark:border-blue-800 dark:text-blue-300">
                          <Zap size={12} /> Generar ahora
                        </button>
                      )}
                    </div>
                  </div>
                  <ChevronRight size={18} className="text-slate-400 shrink-0" />
                </div>
              );
            })
          )}
        </div>

        {/* Tabla escritorio */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50/80 dark:bg-slate-900/80 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 uppercase tracking-wider text-[11px] font-bold shadow-md shadow-[#739239]/40 dark:shadow-[#739239]/20 relative z-10">
              <tr>
                <th className="px-6 py-4 cursor-pointer hover:bg-slate-100/60 dark:hover:bg-slate-800/60 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors group" onClick={() => { setSortField('title'); setSortDirection(sortField === 'title' && sortDirection === 'asc' ? 'desc' : 'asc'); }}>
                  <div className="flex items-center gap-1.5">Título / Equipo {sortField === 'title' ? (sortDirection === 'asc' ? <ChevronUp size={14} className="text-emerald-500"/> : <ChevronDown size={14} className="text-emerald-500"/>) : <ChevronUp size={14} className="opacity-0 group-hover:opacity-40 transition-opacity" />}</div>
                </th>
                <th className="px-6 py-4 cursor-pointer hover:bg-slate-100/60 dark:hover:bg-slate-800/60 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors group" onClick={() => { setSortField('frequency'); setSortDirection(sortField === 'frequency' && sortDirection === 'asc' ? 'desc' : 'asc'); }}>
                  <div className="flex items-center gap-1.5">Frecuencia {sortField === 'frequency' ? (sortDirection === 'asc' ? <ChevronUp size={14} className="text-emerald-500"/> : <ChevronDown size={14} className="text-emerald-500"/>) : <ChevronUp size={14} className="opacity-0 group-hover:opacity-40 transition-opacity" />}</div>
                </th>
                <th className="px-6 py-4 cursor-pointer hover:bg-slate-100/60 dark:hover:bg-slate-800/60 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors group" onClick={() => { setSortField('next_due'); setSortDirection(sortField === 'next_due' && sortDirection === 'asc' ? 'desc' : 'asc'); }}>
                  <div className="flex items-center gap-1.5">Próximo Mantenimiento {sortField === 'next_due' ? (sortDirection === 'asc' ? <ChevronUp size={14} className="text-emerald-500"/> : <ChevronDown size={14} className="text-emerald-500"/>) : <ChevronUp size={14} className="opacity-0 group-hover:opacity-40 transition-opacity" />}</div>
                </th>
                <th className="px-4 py-4">Responsables</th>
                <th className="px-4 py-4">
                  <div className="flex items-center gap-1.5" title="Horas estimadas por ejecución contra lo que de verdad tardan sus OT cerradas">Horas</div>
                </th>
                <th className="px-4 py-4" title="Órdenes de este plan cerradas a más tardar en su fecha límite">Cumplimiento</th>
                <th className="px-6 py-4 cursor-pointer hover:bg-slate-100/60 dark:hover:bg-slate-800/60 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors group" onClick={() => { setSortField('status'); setSortDirection(sortField === 'status' && sortDirection === 'asc' ? 'desc' : 'asc'); }}>
                  <div className="flex items-center gap-1.5">Estado {sortField === 'status' ? (sortDirection === 'asc' ? <ChevronUp size={14} className="text-emerald-500"/> : <ChevronDown size={14} className="text-emerald-500"/>) : <ChevronUp size={14} className="opacity-0 group-hover:opacity-40 transition-opacity" />}</div>
                </th>
                <th className="px-4 py-4"><span className="sr-only">Acciones</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
              {sortedPlans.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-500">
                    No se encontraron planes preventivos.
                  </td>
                </tr>
              ) : (
                sortedPlans.map(plan => {
                  return (
                    <tr
                      key={plan.id}
                      onClick={() => handleEdit(plan)}
                      onContextMenu={(e) => { if (canManagePlans) { e.preventDefault(); setCtxMenu({ x: e.clientX, y: e.clientY, plan }); } }}
                      className="border-b border-slate-100 dark:border-slate-700/50 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer group"
                    >
                      <td className="px-6 py-4">
                        <p className="font-semibold text-slate-800 dark:text-slate-100">{plan.title}</p>
                        <p className="text-xs text-slate-500 font-mono mt-0.5">{plan.asset?.internal_code} - {plan.asset?.name}</p>
                        {(plan.tasks?.length ?? 0) > 0 && (
                          <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400"><ListChecks size={12} />{plan.tasks!.length === 1 ? '1 paso' : `${plan.tasks!.length} pasos`}</p>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <span className="whitespace-nowrap px-2.5 py-1 bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 rounded-lg text-xs font-medium border border-blue-100 dark:border-blue-800/50">
                          {frequencyLabel(plan)}
                        </span>
                        {plan.schedule_mode === 'DESDE_CIERRE' && (
                          <span className="mt-1 block w-fit whitespace-nowrap rounded-lg border border-violet-100 bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-700 dark:border-violet-800/50 dark:bg-violet-900/30 dark:text-violet-300" title="La siguiente fecha se cuenta desde que se cierra la orden anterior">Desde el cierre</span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex flex-col items-start gap-1">
                          {dueCell(plan)}
                          {openOrderChip(plan)}
                        </div>
                      </td>
                      <td className="px-4 py-4 text-sm text-slate-600 dark:text-slate-300">
                        {ownerText(plan) || <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">Sin responsable</span>}
                      </td>
                      <td className="px-4 py-4">
                        <PlanLaborBadge plan={plan} canManage={canManagePlans} onChanged={() => void loadData()} />
                      </td>
                      <td className="px-4 py-4">{complianceBadge(plan)}</td>
                      <td className="px-6 py-4">
                        {statusBadge(plan)}
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex items-center justify-end gap-1">
                          <button type="button" onClick={(e) => { e.stopPropagation(); setHistoryPlan(plan); }} title="Historial y cumplimiento del plan" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-100">
                            <History size={16} />
                          </button>
                          {canManagePlans && plan.is_active && (
                            <button type="button" disabled={generatingId === plan.id} onClick={(e) => { e.stopPropagation(); void handleGenerateNow(plan); }} title="Generar ahora la orden del plan" className="rounded-lg p-2 text-blue-600 hover:bg-blue-50 disabled:opacity-50 dark:text-blue-400 dark:hover:bg-blue-950/40">
                              <Zap size={16} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <MaintenancePlanModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSaved={loadData}
        plan={selectedPlan}
        assets={assets}
        items={items}
      />

      {historyPlan && (
        <PlanHistoryModal
          planId={historyPlan.id}
          title={historyPlan.title}
          onClose={() => setHistoryPlan(null)}
          onOpenOrder={(id) => navigate(`/dashboard?wo=${id}`)}
        />
      )}

      {ctxMenu && canManagePlans && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          title={ctxMenu.plan.title}
          onClose={() => setCtxMenu(null)}
          actions={[
            { key: 'edit', label: 'Editar', icon: <Pencil size={15} />, onClick: () => handleEdit(ctxMenu.plan) },
            { key: 'history', label: 'Historial', icon: <History size={15} />, onClick: () => setHistoryPlan(ctxMenu.plan) },
            ...(ctxMenu.plan.is_active ? [{ key: 'generate', label: 'Generar ahora', icon: <Zap size={15} />, onClick: () => void handleGenerateNow(ctxMenu.plan) }] : []),
            { key: 'active', label: ctxMenu.plan.is_active ? 'Pausar' : 'Reactivar', icon: ctxMenu.plan.is_active ? <Pause size={15} /> : <Play size={15} />, onClick: () => void handleToggleActive(ctxMenu.plan) },
            { key: 'delete', label: 'Eliminar', icon: <Trash2 size={15} />, danger: true, onClick: () => void handleDelete(ctxMenu.plan) },
          ]}
        />
      )}
    </div>
  );
};
