import { Link } from 'react-router-dom';
import { ClipboardCheck, RotateCcw } from 'lucide-react';
import type { WorkOrder } from '../../api/workOrders';
import { WarrantyNotice } from '../assets/WarrantyNotice';
import { RepeatFailureNotice } from '../workorders/RepeatFailureNotice';
import { formatDateOnly, formatDateTime } from '../../utils/dateUtils';
import { useModuleEnabled } from '../../hooks/useFeatures';

type Props = {
  workOrder: WorkOrder;
  /** Versión más reciente de la orden (la del socket, si llegó). */
  displayWO: WorkOrder;
  isClosed: boolean;
};

/** Avisos de contexto: checklist de origen, reaperturas, garantía y fallas repetidas. */
export function WorkOrderContextNotices({ workOrder, displayWO, isClosed }: Props) {
  // Con Checklist diario apagado se conserva el dato, pero sin enlace al módulo.
  const checklistsOn = useModuleEnabled('checklists');
  const checklistClass = 'mb-4 flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-100';
  const checklistBody = workOrder.checklist_row && (
    <>
      <ClipboardCheck size={16} aria-hidden className="mt-0.5 shrink-0 text-sky-600" />
      <span>{`Detectada en el checklist del ${formatDateOnly(workOrder.checklist_row.checklist.date)}: ${workOrder.checklist_row.activity_name}`}</span>
    </>
  );
  return (
    <>
      {workOrder.checklist_row && (checklistsOn ? (
        <Link
          to={`/checklists/${workOrder.checklist_row.checklist.id}`}
          className={`${checklistClass} hover:bg-sky-100 dark:hover:bg-sky-950/50`}
        >
          {checklistBody}
        </Link>
      ) : (
        <div className={checklistClass}>{checklistBody}</div>
      ))}

      {(displayWO.reopen_count ?? 0) > 0 && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-orange-200 bg-orange-50 p-3 text-sm text-orange-900 dark:border-orange-900/60 dark:bg-orange-950/30 dark:text-orange-100">
          <RotateCcw size={16} aria-hidden className="mt-0.5 shrink-0 text-orange-600" />
          <div className="min-w-0">
            <p className="font-semibold">
              {displayWO.reopen_count === 1
                ? `Orden reabierta${displayWO.reopened_at ? ` el ${formatDateTime(displayWO.reopened_at)}` : ''}`
                : `Orden reabierta ${displayWO.reopen_count} veces${displayWO.reopened_at ? ` (última: ${formatDateTime(displayWO.reopened_at)})` : ''}`}
            </p>
            {displayWO.reopen_reason && <p className="text-xs opacity-90">{`Motivo: ${displayWO.reopen_reason}`}</p>}
          </div>
        </div>
      )}

      {!isClosed && (
        <div className="mb-4 empty:hidden">
          <WarrantyNotice until={displayWO.asset?.warranty_until} notes={displayWO.asset?.warranty_notes} compact={displayWO.maintenance_type !== 'CORRECTIVO'} />
        </div>
      )}

      {workOrder.maintenance_type === 'CORRECTIVO' && (
        <div className="mb-4">
          <RepeatFailureNotice assetId={workOrder.asset_id} excludeId={workOrder.id} compact />
        </div>
      )}
    </>
  );
}
