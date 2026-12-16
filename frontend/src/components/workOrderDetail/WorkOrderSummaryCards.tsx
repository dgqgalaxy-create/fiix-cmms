import { Clock } from 'lucide-react';
import type { WorkOrder } from '../../api/workOrders';
import type { FieldHelpers } from '../../api/fieldConfig';
import { SlaBadge } from '../SlaBadge';
import { formatDateTime } from '../../utils/dateUtils';
import { statusLabel, workedTimeLabel, pausedTimeLabel } from './workOrderTime';

type Props = {
  workOrder: WorkOrder;
  /** Nombres y visibilidad de «Campos de Manvik». */
  fields: FieldHelpers;
};

/** Tarjetas de resumen de la orden: activo, zona, tiempos/estado, prioridad, SLA, tipo, etc. */
export function WorkOrderSummaryCards({ workOrder, fields }: Props) {
  return (
    <>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 sm:gap-3 mb-3 sm:mb-4">
        <div className="bg-slate-50 dark:bg-slate-950 p-2.5 sm:p-3 rounded-xl border border-slate-100 dark:border-slate-800 grid grid-cols-2 md:grid-cols-1 lg:grid-cols-2 gap-3">
          <div>
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-1">Activo Asociado</span>
            <div className="font-medium text-slate-800 dark:text-slate-100 break-words">{workOrder.asset?.name || 'Desconocido'}</div>
            {workOrder.asset?.parent && (
              <div className="text-[11.5px] text-slate-500 dark:text-slate-400 break-words">Componente de {workOrder.asset.parent.name}</div>
            )}
          </div>
          <div className="border-l pl-3 md:border-l-0 md:pl-0 lg:border-l lg:pl-3 border-slate-200 dark:border-slate-700/60">
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-1">Zona</span>
            <div className="font-medium text-slate-800 dark:text-slate-100 break-words">{workOrder.zone?.name || 'Sin Zona'}</div>
          </div>
        </div>

        {workOrder.status === 'FINALIZADO' && workOrder.started_at && workOrder.completed_at ? (
          <div className="bg-blue-50/50 dark:bg-blue-950/20 p-3 rounded-xl border border-blue-100 dark:border-blue-900/50">
            <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 uppercase tracking-wider block mb-2 flex items-center gap-1">
              <Clock size={14} /> Registro de Tiempos
            </span>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div>
                <span className="text-slate-500 dark:text-slate-400 block text-xs">Inicio:</span>
                <span className="font-medium text-slate-800 dark:text-slate-100">{formatDateTime(workOrder.started_at)}</span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 block text-xs">Fin:</span>
                <span className="font-medium text-slate-800 dark:text-slate-100">{formatDateTime(workOrder.completed_at)}</span>
              </div>
              <div className="col-span-2 mt-1">
                <span className="text-slate-500 dark:text-slate-400 block text-xs">Tiempo Neto Trabajado:</span>
                <span className="font-bold text-emerald-800 dark:text-emerald-300">{workedTimeLabel(workOrder)}</span>
              </div>
              {pausedTimeLabel(workOrder) && (
                <div className="col-span-2">
                  <span className="text-slate-500 dark:text-slate-400 block text-xs">Tiempo en Pausa (Espera):</span>
                  <span className="font-medium text-amber-600">{pausedTimeLabel(workOrder)}</span>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="bg-slate-50 dark:bg-slate-950 p-2.5 sm:p-3 rounded-xl border border-slate-100 dark:border-slate-800">
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-1">Estado Actual</span>
            <div className="font-medium text-slate-800 dark:text-slate-100">{statusLabel(workOrder.status)}</div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 mb-3 sm:mb-4">
        {fields.show('priority') && (
          <div className="bg-slate-50 dark:bg-slate-950 p-2.5 sm:p-3 rounded-xl border border-slate-100 dark:border-slate-800">
            <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">{fields.label('priority', 'Prioridad')}</span>
            <div className={`text-sm font-bold ${
              workOrder.priority === 'URGENTE' ? 'text-red-600' :
              workOrder.priority === 'BAJO' ? 'text-slate-500 dark:text-slate-400' : 'text-blue-600'
            }`}>{workOrder.priority}</div>
          </div>
        )}
        <div className="bg-slate-50 dark:bg-slate-950 p-2.5 sm:p-3 rounded-xl border border-slate-100 dark:border-slate-800">
          <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">SLA</span>
          <div className="mt-0.5">
            <SlaBadge sla={workOrder.sla} />
          </div>
        </div>
        {fields.show('maintenance_type') && (
          <div className="bg-slate-50 dark:bg-slate-950 p-2.5 sm:p-3 rounded-xl border border-slate-100 dark:border-slate-800">
            <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">{fields.label('maintenance_type', 'Tipo')}</span>
            <div className="text-sm font-medium text-slate-700 dark:text-slate-200">{workOrder.maintenance_type}</div>
          </div>
        )}
        {workOrder.category?.name && fields.show('category') && (
          <div className="bg-slate-50 dark:bg-slate-950 p-2.5 sm:p-3 rounded-xl border border-slate-100 dark:border-slate-800">
            <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">{fields.label('category', 'Categoría')}</span>
            <div className="text-sm font-medium text-slate-700 dark:text-slate-200">{workOrder.category.name}</div>
          </div>
        )}
        {(fields.show('requester') || workOrder.requester_name) && (
          <div className="bg-slate-50 dark:bg-slate-950 p-2.5 sm:p-3 rounded-xl border border-slate-100 dark:border-slate-800">
            <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">{fields.label('requester', 'Solicitante')}</span>
            <div className="text-sm font-medium text-slate-700 dark:text-slate-200 break-words">{workOrder.requester_name || '-'}</div>
          </div>
        )}
        {fields.show('production_group') && (
          <div className="bg-slate-50 dark:bg-slate-950 p-2.5 sm:p-3 rounded-xl border border-slate-100 dark:border-slate-800">
            <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">{fields.label('production_group', 'Grupo')}</span>
            <div className="text-sm font-medium text-slate-700 dark:text-slate-200">{workOrder.production_group}</div>
          </div>
        )}
      </div>
    </>
  );
}
