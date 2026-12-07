import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRightLeft,
  ChevronDown,
  ChevronRight,
  GitBranch,
  History,
  Loader2,
  Plus,
  Star,
} from 'lucide-react';
import {
  getAssetHierarchy,
  getAssets,
  moveAsset,
  type Asset,
  type AssetHierarchy,
  type HierarchyNode,
  type HierarchyPeriod,
  type HierarchyStats,
} from '../../api/assets';
import { Button, Modal } from '../ui';
import { SearchableSelect } from '../ui/SearchableSelect';
import { formatCurrency } from '../../utils/currency';
import { formatDateTime } from '../../utils/dateUtils';
import { formatWorkOrderFolio } from '../../utils/folio';

const PERIOD_LABELS: Record<HierarchyPeriod, string> = { '90': '90 días', '365': '12 meses', all: 'Todo' };

const STATUS_DOT: Record<string, string> = {
  OPERATIVO: 'bg-emerald-500',
  EN_MANTENIMIENTO: 'bg-amber-500',
  FUERA_DE_SERVICIO: 'bg-rose-500',
};

const WO_STATUS: Record<string, string> = {
  PENDIENTE: 'Pendiente',
  EN_PROCESO: 'En proceso',
  EN_ESPERA: 'En espera',
  FINALIZADO: 'Finalizada',
};

const errorText = (error: unknown, fallback: string) =>
  (error as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;

function StatBlock({ title, stats, extra }: { title: string; stats: HierarchyStats; extra?: React.ReactNode }) {
  const items: Array<[string, string]> = [
    ['OT', String(stats.total_wos)],
    ['Abiertas', String(stats.open_wos)],
    ['Correctivas', String(stats.corrective_wos)],
    ['Con paro', String(stats.stoppages)],
    ['Horas de paro', `${stats.downtime_hours} h`],
    ['Costo', formatCurrency(stats.total_cost)],
  ];
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
      <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">{title}</div>
      <dl className="grid grid-cols-3 gap-x-3 gap-y-2">
        {items.map(([label, value]) => (
          <div key={label}>
            <dt className="text-[10.5px] text-slate-400">{label}</dt>
            <dd className="text-sm font-bold tabular-nums text-slate-800 dark:text-slate-100">{value}</dd>
          </div>
        ))}
      </dl>
      {extra}
    </div>
  );
}

function TreeRow({
  node,
  depth,
  currentId,
  expanded,
  onToggle,
}: {
  node: HierarchyNode;
  depth: number;
  currentId: string;
  expanded: Set<string>;
  onToggle: (id: string) => void;
}) {
  const hasChildren = node.children.length > 0;
  const isOpen = expanded.has(node.id);
  const isCurrent = node.id === currentId;
  return (
    <>
      <div
        className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_repeat(3,5.5rem)] ${
          isCurrent ? 'bg-emerald-50/70 dark:bg-emerald-950/20' : ''
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5" style={{ paddingLeft: depth * 18 }}>
          {hasChildren ? (
            <button
              type="button"
              onClick={() => onToggle(node.id)}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label={isOpen ? 'Contraer' : 'Expandir'}
            >
              {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>
          ) : (
            <span className="w-[19px]" />
          )}
          <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[node.status] ?? 'bg-slate-400'}`} title={node.status} />
          <div className="min-w-0">
            {isCurrent ? (
              <span className="block truncate text-[13px] font-black text-slate-900 dark:text-white">{node.name}</span>
            ) : (
              <Link
                to={`/assets?asset=${node.id}&tab=family`}
                className="block truncate text-[13px] font-semibold text-slate-700 hover:text-emerald-700 hover:underline dark:text-slate-200"
              >
                {node.name}
              </Link>
            )}
            <span className="block truncate text-[10.5px] text-slate-400">
              {node.internal_code}
              {hasChildren ? ` · ${node.children.length} componente(s)` : ''}
              {node.is_obsolete ? ' · obsoleto' : ''}
            </span>
          </div>
          {node.is_critical && <Star size={12} className="shrink-0 fill-amber-400 text-amber-400" aria-label="Crítico" />}
        </div>
        <div className="text-right text-[12px] tabular-nums text-slate-600 dark:text-slate-300 sm:hidden">
          {node.rollup.open_wos} abiertas · {formatCurrency(node.rollup.total_cost)}
        </div>
        <div className="hidden text-right text-[12px] tabular-nums text-slate-600 dark:text-slate-300 sm:block">{node.rollup.open_wos}</div>
        <div className="hidden text-right text-[12px] tabular-nums text-slate-600 dark:text-slate-300 sm:block">{node.rollup.corrective_wos}</div>
        <div className="hidden text-right text-[12px] tabular-nums text-slate-600 dark:text-slate-300 sm:block">{formatCurrency(node.rollup.total_cost)}</div>
      </div>
      {hasChildren &&
        isOpen &&
        node.children.map((child) => (
          <TreeRow key={child.id} node={child} depth={depth + 1} currentId={currentId} expanded={expanded} onToggle={onToggle} />
        ))}
    </>
  );
}

function MoveModal({
  isOpen,
  onClose,
  data,
  onMoved,
}: {
  isOpen: boolean;
  onClose: () => void;
  data: AssetHierarchy;
  onMoved: () => void;
}) {
  const currentParent = data.path.length ? data.path[data.path.length - 1] : null;
  const [assets, setAssets] = useState<Asset[]>([]);
  const [target, setTarget] = useState(currentParent?.id ?? '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    getAssets({ includeObsolete: 'false' })
      .then((list) => {
        if (!cancelled) setAssets(list);
      })
      .catch(() => {
        if (!cancelled) setError('No se pudo cargar la lista de equipos.');
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // El propio equipo y sus componentes no pueden ser su padre.
  const blocked = useMemo(() => {
    const ids = new Set<string>();
    const walk = (node: HierarchyNode) => {
      ids.add(node.id);
      node.children.forEach(walk);
    };
    walk(data.tree);
    return ids;
  }, [data.tree]);

  const options = useMemo(
    () =>
      assets
        .filter((asset) => !blocked.has(asset.id))
        .map((asset) => ({ value: asset.id, label: `${asset.name} · ${asset.internal_code}${asset.zone?.name ? ` · ${asset.zone.name}` : ''}` }))
        .sort((a, b) => a.label.localeCompare(b.label, 'es')),
    [assets, blocked]
  );

  const unchanged = (currentParent?.id ?? '') === target;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await moveAsset(data.asset.id, target || null, note.trim());
      onMoved();
      onClose();
    } catch (err) {
      setError(errorText(err, 'No se pudo cambiar el equipo padre.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Cambiar equipo padre"
      description={data.components > 0
        ? `${data.asset.name} (${data.asset.internal_code}) y sus ${data.components} componente(s) se mueven juntos.`
        : `${data.asset.name} (${data.asset.internal_code})`}
      size="md"
      icon={<ArrowRightLeft size={18} />}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button onClick={() => void submit()} disabled={busy || unchanged}>
            {busy && <Loader2 size={15} className="animate-spin" />}
            Guardar cambio
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div>
          <label className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-200">Nuevo equipo padre</label>
          <SearchableSelect
            value={target}
            onChange={setTarget}
            options={options}
            allowEmpty
            emptyLabel="— Ninguno: queda como equipo principal —"
            placeholder="Ninguno: equipo principal"
            inputClassName="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 pr-10 text-sm outline-none focus:ring-2 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-200">Motivo (opcional)</label>
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={300}
            placeholder="Ej.: se cambió el motor a la bomba 2 por falla de la 1"
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          />
        </div>
        <p className="text-[12px] text-slate-500">
          Queda registrado en el historial de montajes. Sus OT pasadas no cambian: siguen siendo de este equipo.
        </p>
        {error && (
          <p className="flex items-start gap-2 rounded-xl bg-rose-50 p-2.5 text-sm text-rose-700 dark:bg-rose-950/30 dark:text-rose-300">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" /> {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** Pestaña «Jerarquía» del detalle de un activo. */
export function AssetHierarchyPanel({
  assetId,
  canEdit,
  onChanged,
}: {
  assetId: string;
  canEdit?: boolean;
  /** Se llama después de mover el equipo, para refrescar lo que lo muestra (encabezado, tabla). */
  onChanged?: () => void;
}) {
  const [period, setPeriod] = useState<HierarchyPeriod>('365');
  const [data, setData] = useState<AssetHierarchy | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState(false);
  const requestKey = `${assetId}|${period}|${tick}`;

  useEffect(() => {
    let cancelled = false;
    getAssetHierarchy(assetId, period)
      .then((response) => {
        if (cancelled) return;
        setData(response);
        setError(null);
        setLoadedKey(requestKey);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errorText(err, 'No se pudo cargar la jerarquía.'));
        setLoadedKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [assetId, period, requestKey]);

  // Todo expandido por defecto; se guardan solo los nodos que el usuario contrae.
  const expanded = useMemo(() => {
    const ids = new Set<string>();
    const walk = (node: HierarchyNode) => {
      if (!collapsed.has(node.id)) ids.add(node.id);
      node.children.forEach(walk);
    };
    if (data) walk(data.tree);
    return ids;
  }, [data, collapsed]);

  const toggle = (id: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const loading = loadedKey !== requestKey;
  if (error && !loading) {
    return (
      <p className="flex items-center gap-2 rounded-2xl bg-rose-50 p-4 text-sm text-rose-700 dark:bg-rose-950/30 dark:text-rose-300">
        <AlertTriangle size={16} /> {error}
      </p>
    );
  }
  if (!data || data.asset.id !== assetId) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-slate-400">
        <Loader2 size={18} className="mr-2 animate-spin" /> Cargando jerarquía…
      </div>
    );
  }

  const manage = Boolean(canEdit && data.can_manage);
  const hasFamily = data.components > 0;

  return (
    <div className={`space-y-4 ${loading ? 'opacity-60' : ''}`}>
      {/* Ruta */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
              <GitBranch size={13} /> Ubicación en la planta
            </div>
            <nav aria-label="Ruta del equipo" className="flex flex-wrap items-center gap-1 text-[13px]">
              <span className="text-slate-500">{data.zone?.name ?? 'Sin zona'}</span>
              {data.zone_section && (
                <>
                  <ChevronRight size={13} className="text-slate-300" />
                  <span className="text-slate-500">Sección {data.zone_section.name}</span>
                </>
              )}
              {data.path.map((node) => (
                <span key={node.id} className="flex items-center gap-1">
                  <ChevronRight size={13} className="text-slate-300" />
                  <Link to={`/assets?asset=${node.id}&tab=family`} className="font-semibold text-emerald-700 hover:underline dark:text-emerald-400">
                    {node.name}
                  </Link>
                </span>
              ))}
              <ChevronRight size={13} className="text-slate-300" />
              <span className="font-black text-slate-900 dark:text-white">{data.asset.name}</span>
            </nav>
            <p className="mt-1 text-[12px] text-slate-500">
              {data.path.length ? `Es componente de ${data.path[data.path.length - 1].name}.` : 'Es un equipo principal.'}{' '}
              {hasFamily
                ? data.tree.children.length === data.components
                  ? `Tiene ${data.components} componente(s).`
                  : `Tiene ${data.tree.children.length} componente(s) directo(s) y ${data.components} en total, contando subcomponentes.`
                : 'No tiene componentes registrados.'}
            </p>
          </div>
          {manage && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => setMoving(true)}>
                <ArrowRightLeft size={14} /> Cambiar equipo padre
              </Button>
              <Link
                to={`/assets?newChildOf=${data.asset.id}`}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-[13px] font-bold text-white hover:bg-emerald-700"
              >
                <Plus size={14} /> Agregar componente
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Totales */}
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">Indicadores</h3>
        <div className="flex gap-1">
          {(Object.keys(PERIOD_LABELS) as HierarchyPeriod[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setPeriod(key)}
              className={`rounded-full px-2.5 py-1 text-[11.5px] font-bold ${
                period === key ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {PERIOD_LABELS[key]}
            </button>
          ))}
        </div>
      </div>
      <div className={`grid gap-3 ${hasFamily ? 'md:grid-cols-2' : ''}`}>
        <StatBlock title="Solo este equipo" stats={data.totals.own} />
        {hasFamily && (
          <StatBlock
            title={data.components === 1 ? 'Con su componente' : `Con sus ${data.components} componentes`}
            stats={data.totals.family}
            extra={
              <p className="mt-3 border-t border-slate-100 pt-2 text-[12px] text-slate-500 dark:border-slate-800">
                MTBF estimado de la familia:{' '}
                <b className="text-slate-800 dark:text-slate-100">
                  {data.totals.family_mtbf_hours == null ? 'sin fallas correctivas' : `${data.totals.family_mtbf_hours} h`}
                </b>
              </p>
            }
          />
        )}
      </div>

      {/* Árbol */}
      {hasFamily && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b border-slate-100 px-3 py-2 text-[10.5px] font-bold uppercase tracking-wide text-slate-400 sm:grid-cols-[minmax(0,1fr)_repeat(3,5.5rem)] dark:border-slate-800">
            <span>Equipo y componentes</span>
            <span className="text-right sm:hidden">Con sus componentes</span>
            <span className="hidden text-right sm:block">Abiertas</span>
            <span className="hidden text-right sm:block">Correctivas</span>
            <span className="hidden text-right sm:block">Costo</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            <TreeRow node={data.tree} depth={0} currentId={data.asset.id} expanded={expanded} onToggle={toggle} />
          </div>
          <p className="border-t border-slate-100 px-3 py-2 text-[11px] text-slate-400 dark:border-slate-800">
            Cada renglón suma lo del equipo y sus componentes en el periodo elegido.
          </p>
        </div>
      )}

      {/* OT recientes de la familia */}
      {data.recent_orders.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
          <div className="border-b border-slate-100 px-4 py-2.5 text-sm font-bold text-slate-700 dark:border-slate-800 dark:text-slate-200">
            Últimas OT {hasFamily ? 'del equipo y sus componentes' : 'del equipo'}
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.recent_orders.map((order) => (
              <li key={order.id}>
                <Link to={`/dashboard?wo=${order.id}`} className="flex items-center gap-3 px-4 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <span className="font-mono text-[11.5px] font-bold text-slate-500">{formatWorkOrderFolio(order.folio)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] text-slate-800 dark:text-slate-100">{order.title}</span>
                    {order.is_component && <span className="block truncate text-[11px] text-slate-400">en {order.asset_name}</span>}
                  </span>
                  {order.machine_stopped && <span className="rounded bg-rose-100 px-1.5 text-[10px] font-bold text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">Paro</span>}
                  <span className="whitespace-nowrap text-[11.5px] text-slate-500">{WO_STATUS[order.status] ?? order.status}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Historial de montajes */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
        <div className="mb-2 flex items-center gap-1.5 text-sm font-bold text-slate-700 dark:text-slate-200">
          <History size={15} /> Historial de montajes
        </div>
        {data.moves.length === 0 ? (
          <p className="text-[12.5px] text-slate-500">Sin cambios de equipo padre registrados.</p>
        ) : (
          <ol className="space-y-2">
            {data.moves.map((move) => (
              <li key={move.id} className="text-[12.5px] text-slate-600 dark:text-slate-300">
                <span className="font-semibold">{move.from_parent_name ?? 'Equipo principal'}</span>
                {' → '}
                <span className="font-semibold">{move.to_parent_name ?? 'Equipo principal'}</span>
                <span className="block text-[11px] text-slate-400">
                  {formatDateTime(move.moved_at)}
                  {move.moved_by ? ` · ${move.moved_by.name}` : ''}
                  {move.note ? ` · ${move.note}` : ''}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>

      {manage &&
        moving &&
        createPortal(
          <MoveModal isOpen={moving} onClose={() => setMoving(false)} data={data} onMoved={() => {
            setTick((value) => value + 1);
            onChanged?.();
          }} />,
          document.body
        )}
    </div>
  );
}
