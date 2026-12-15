import { useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import type { WorkOrder } from '../../api/workOrders';
import { getWorkOrderById, reopenWorkOrder } from '../../api/workOrders';
import { formatWorkOrderFolio } from '../../utils/folio';
import { asApiError } from '../../utils/apiError';

type Props = {
  workOrder: WorkOrder;
  open: boolean;
  onClose: () => void;
  /** Orden ya reabierta (recargada del servidor). */
  onReopened: (fresh: WorkOrder) => void;
  /** Cambia cada vez que se abre, para limpiar el error anterior. */
  openKey: number;
};

/**
 * Reabrir una orden finalizada: vuelve a Pendiente con sus técnicos (con motivo).
 * Se queda montado para conservar el motivo escrito si se cancela y se vuelve a abrir.
 */
export function ReopenWorkOrderDialog({ workOrder, open, onClose, onReopened, openKey }: Props) {
  const [reopenReason, setReopenReason] = useState('');
  const [reopenBusy, setReopenBusy] = useState(false);
  const [errorState, setErrorState] = useState<{ key: number; message: string }>({ key: openKey, message: '' });
  const reopenError = errorState.key === openKey ? errorState.message : '';
  const setReopenError = (message: string) => setErrorState({ key: openKey, message });

  const handleReopen = async () => {
    const reason = reopenReason.trim();
    if (reason.length < 5) {
      setReopenError('Escribe el motivo de la reapertura (mínimo 5 caracteres).');
      return;
    }
    setReopenBusy(true);
    setReopenError('');
    try {
      await reopenWorkOrder(workOrder.id, reason);
      onClose();
      setReopenReason('');
      try {
        onReopened(await getWorkOrderById(workOrder.id));
      } catch {
        /* el socket refresca la orden */
      }
    } catch (caught) {
      setReopenError(asApiError(caught).response?.data?.error || 'No se pudo reabrir la orden');
    } finally {
      setReopenBusy(false);
    }
  };

  if (!open) return null;
  const setReopenOpen = (value: boolean) => {
    if (!value) onClose();
  };

  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-labelledby="reopen-title">
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl dark:bg-slate-900">
        <h3 id="reopen-title" className="flex items-center gap-2 text-base font-bold text-slate-800 dark:text-slate-100">
          <RotateCcw size={18} className="text-orange-600" /> {`Reabrir ${formatWorkOrderFolio(workOrder.folio)}`}
        </h3>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          La orden vuelve a Pendiente con los mismos técnicos, que reciben el aviso. Se piden de nuevo las firmas al cerrarla; lo consumido y el tiempo se conservan. Cuenta como retrabajo.
        </p>
        <label htmlFor="reopen-reason" className="mt-3 block text-sm font-medium text-slate-700 dark:text-slate-200">Motivo</label>
        <textarea
          id="reopen-reason"
          autoFocus
          rows={3}
          maxLength={500}
          value={reopenReason}
          onChange={(e) => setReopenReason(e.target.value)}
          placeholder="Ej. La fuga regresó al arrancar la línea"
          className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
        />
        {reopenError && <p className="mt-2 text-xs font-medium text-rose-600">{reopenError}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={() => setReopenOpen(false)} className="rounded-xl px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">
            Cancelar
          </button>
          <button
            type="button"
            disabled={reopenBusy}
            onClick={() => void handleReopen()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-sm font-bold text-white hover:bg-orange-700 disabled:opacity-60"
          >
            {reopenBusy ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />} Reabrir orden
          </button>
        </div>
      </div>
    </div>
  );
}
