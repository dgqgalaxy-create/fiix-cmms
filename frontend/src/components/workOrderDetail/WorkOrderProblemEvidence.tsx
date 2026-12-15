import { Ban } from 'lucide-react';
import type { WorkOrder } from '../../api/workOrders';
import type { FieldHelpers } from '../../api/fieldConfig';
import { mediaUrl } from '../../utils/mediaUrl';
import { EvidenceThumb } from './EvidenceThumb';

type Props = {
  workOrder: WorkOrder;
  displayWO: WorkOrder;
  fields: FieldHelpers;
  /** Abre la foto ampliada. */
  setZoomSrc: (src: string) => void;
};

/** Paro de máquina, descripción del problema, fotos de evidencia y firmas de cierre. */
export function WorkOrderProblemEvidence({ workOrder, displayWO, fields, setZoomSrc }: Props) {
  return (
    <>
      {workOrder.machine_stopped && (
        <div className="mb-4 p-3 bg-red-50 border border-red-100 rounded-xl flex items-center gap-2 text-red-700 font-medium text-sm">
          <Ban size={16} />{' '}
          {fields.label('machine_stopped', '') ? `${fields.label('machine_stopped', '')}: Sí` : '¡Esta falla reporta paro de máquina!'}
        </div>
      )}

      <div className="bg-slate-50 dark:bg-slate-950 p-3 sm:p-4 rounded-xl border border-slate-100 dark:border-slate-800 mb-4">
        <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-1">{fields.label('description', 'Descripción del Problema')}</span>
        <div className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap">
          {workOrder.description || <span className="italic text-slate-400">Sin descripción...</span>}
        </div>

        {(displayWO.request_image_url && displayWO.request_image_url !== displayWO.before_image_url) ||
        displayWO.before_image_url ||
        displayWO.after_image_url ? (
          <div className="mt-4 border-t border-slate-100 dark:border-slate-800 pt-3">
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-2">
              <span title="Fotos de la falla reportada, del estado antes y del resultado después del trabajo.">Evidencias fotográficas</span>
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {displayWO.request_image_url &&
                displayWO.request_image_url !== displayWO.before_image_url && (
                  <EvidenceThumb
                    src={mediaUrl(displayWO.request_image_url)}
                    alt="Falla reportada"
                    label="Al reportar"
                    onZoom={() => setZoomSrc(mediaUrl(displayWO.request_image_url))}
                  />
                )}
              {displayWO.before_image_url && (
                <EvidenceThumb
                  src={mediaUrl(displayWO.before_image_url)}
                  alt="Antes"
                  label="Antes de reparar"
                  onZoom={() => setZoomSrc(mediaUrl(displayWO.before_image_url))}
                />
              )}
              {displayWO.after_image_url && (
                <EvidenceThumb
                  src={mediaUrl(displayWO.after_image_url)}
                  alt="Después"
                  label="Después"
                  onZoom={() => setZoomSrc(mediaUrl(displayWO.after_image_url))}
                />
              )}
            </div>
          </div>
        ) : null}
      </div>

      {displayWO.after_image_url && displayWO.signature_clean_area && displayWO.signature_delivery && (
        <div className="mb-4 bg-emerald-50 dark:bg-emerald-950/20 p-3 sm:p-4 rounded-xl border border-emerald-100 dark:border-emerald-900/50">
           <span className="text-xs font-semibold text-emerald-600 uppercase tracking-wider block mb-2">Firmas de cierre</span>
           <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
               <div>
                 <span className="text-xs font-semibold text-emerald-700 block mb-1"><span title="Firma de quien confirma que la zona quedó limpia y sin riesgos.">Firma Liberación de Área:</span></span>
                 {typeof displayWO.signature_clean_area === 'string' && displayWO.signature_clean_area.startsWith('data:image') ? (
                   <img src={displayWO.signature_clean_area} alt="Firma" className="h-16 object-contain bg-white dark:bg-slate-900 rounded-lg border border-emerald-100 p-1 block" />
                 ) : (
                   <span className="text-sm font-medium text-emerald-900 bg-white dark:bg-slate-900 px-3 py-1.5 rounded-lg border border-emerald-100 block">{displayWO.signature_clean_area}</span>
                 )}
               </div>
               <div>
                 <span className="text-xs font-semibold text-emerald-700 block mb-1"><span title="Firma del solicitante confirmando que el equipo quedó funcionando.">Firma Entrega de Trabajo:</span></span>
                 {typeof displayWO.signature_delivery === 'string' && displayWO.signature_delivery.startsWith('data:image') ? (
                   <img src={displayWO.signature_delivery} alt="Firma" className="h-16 object-contain bg-white dark:bg-slate-900 rounded-lg border border-emerald-100 p-1 block" />
                 ) : (
                   <span className="text-sm font-medium text-emerald-900 bg-white dark:bg-slate-900 px-3 py-1.5 rounded-lg border border-emerald-100 block">{displayWO.signature_delivery}</span>
                 )}
               </div>
           </div>
        </div>
      )}
    </>
  );
}
