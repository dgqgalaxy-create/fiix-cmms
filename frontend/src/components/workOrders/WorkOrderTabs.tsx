import type { ReactNode } from 'react';

export type WorkOrderTab = 'ACTIVAS' | 'MIS_ORDENES' | 'HISTORIAL';

const BASE =
  'w-full whitespace-nowrap px-2 py-2 text-xs sm:text-sm md:px-4 md:py-2 font-semibold rounded-lg transition-all duration-200 inline-flex items-center justify-center gap-1 text-center';
const IDLE = 'text-slate-500 hover:text-slate-700 hover:bg-slate-200/50';
const ACTIVE_WHITE = 'bg-white text-emerald-700 shadow-sm border border-emerald-100/50';
const ACTIVE_AMBER = 'bg-amber-100 text-amber-800 shadow-sm border border-amber-200';

/**
 * Pestañas de Órdenes de Trabajo: Vista General (si puede ver todas), Mis Órdenes (con contador)
 * y Cerradas. La explicación de cada pestaña aparece al pasar el cursor (title).
 */
export function WorkOrderTabs({
  activeTab,
  onSelect,
  mineCount,
  showAll,
}: {
  activeTab: WorkOrderTab;
  onSelect: (tab: WorkOrderTab) => void;
  mineCount: number;
  showAll: boolean;
}) {
  // La ayuda va en el «title» del botón: sin íconos ⓘ que amontonan la barra.
  const tab = (key: WorkOrderTab, activeClass: string, label: ReactNode, help: string) => (
    <div className="w-full md:w-auto">
      <button
        type="button"
        onClick={() => onSelect(key)}
        title={help}
        aria-pressed={activeTab === key}
        className={`${BASE} ${activeTab === key ? activeClass : IDLE}`}
      >
        {label}
      </button>
    </div>
  );

  const mineBadge =
    mineCount > 0 ? (
      <span
        className={`ml-1 inline-flex min-w-[1.1rem] items-center justify-center rounded-full px-1 py-0.5 text-[10px] font-black leading-none md:min-w-[1.25rem] md:px-1.5 md:text-[11px] ${
          activeTab === 'MIS_ORDENES' ? 'bg-amber-500 text-white' : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200'
        }`}
        title={`${mineCount} orden${mineCount === 1 ? '' : 'es'} abierta${mineCount === 1 ? '' : 's'} asignada${mineCount === 1 ? '' : 's'} a ti`}
        aria-label={`${mineCount} órdenes abiertas asignadas a ti`}
      >
        {mineCount > 99 ? '99+' : mineCount}
      </span>
    ) : null;

  return (
    <div
      className={`grid w-full shrink-0 gap-1 rounded-xl bg-slate-100/80 p-1 shadow-inner dark:bg-slate-800/60 md:flex md:w-auto ${
        showAll ? 'grid-cols-3' : 'grid-cols-2'
      }`}
    >
      {showAll &&
        tab('ACTIVAS', ACTIVE_WHITE, 'Vista General', 'Órdenes abiertas de toda la planta: Pendiente, En proceso y En espera.')}
      {tab('MIS_ORDENES', ACTIVE_AMBER, <>Mis Órdenes{mineBadge}</>, 'Solo tus órdenes abiertas asignadas. Sin filtros: lista directa.')}
      {tab('HISTORIAL', ACTIVE_WHITE, 'Cerradas', 'Órdenes Finalizadas o Anuladas (archivo de cierre).')}
    </div>
  );
}
