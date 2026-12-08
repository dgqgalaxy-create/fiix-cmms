import { X } from 'lucide-react';
import { useAnimatedClose } from '../../hooks/useAnimatedClose';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useBackToClose } from '../../hooks/useBackToClose';
import type { InventoryTransaction } from '../../api/inventory';
import { formatDateTime } from '../../utils/dateUtils';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  transaction: InventoryTransaction | null;
  /** `drawer` abre el detalle como panel lateral derecho (mismo patrón que Repuestos). */
  variant?: 'modal' | 'drawer';
}

export const TransactionDetailModal = ({ isOpen, onClose, transaction, variant = 'modal' }: Props) => {
  const { closing, requestClose } = useAnimatedClose(onClose, isOpen);
  useEscapeKey(requestClose, isOpen && !closing);
  useBackToClose(requestClose, isOpen);
  if (!isOpen || !transaction) return null;

  const isDrawer = variant === 'drawer';

  return (
    <div
      className={`fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm ${isDrawer ? 'flex justify-end' : 'flex items-center justify-center p-4'}`}
      onClick={isDrawer ? requestClose : undefined}
    >
      <div
        onClick={isDrawer ? (event) => event.stopPropagation() : undefined}
        className={`${isDrawer ? 'flex h-full w-full max-w-md flex-col overflow-hidden bg-white shadow-2xl dark:bg-slate-900 sm:rounded-l-2xl' : 'bg-white dark:bg-slate-900 rounded-2xl shadow-xl w-full max-w-md overflow-hidden'} ${closing ? (isDrawer ? 'animate-slide-out-right' : 'animate-zoom-out') : (isDrawer ? 'animate-in slide-in-from-right duration-300' : 'animate-in zoom-in-95 duration-200')}`}
      >
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex justify-between items-center bg-slate-50/50 dark:bg-slate-900/50">
          <div className="min-w-0">
            <h2 className="truncate text-xl font-bold text-slate-900 dark:text-slate-100">
              {transaction.item?.name || 'Detalle del movimiento'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {transaction.amount > 0 ? 'Entrada' : 'Salida'} · {formatDateTime(transaction.created_at)}
            </p>
          </div>
          <button onClick={requestClose} className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 dark:bg-slate-800 rounded-full transition-colors">
            <X size={20} />
          </button>
        </div>

        <div className={`space-y-4 ${isDrawer ? 'flex-1 overflow-y-auto p-6' : 'p-6'}`}>
          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">Fecha y Hora</label>
            <input
              type="text"
              disabled
              value={formatDateTime(transaction.created_at)}
              className="w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 rounded-xl font-mono text-sm disabled:opacity-80"
            />
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">Repuesto</label>
            <input
              type="text"
              disabled
              value={transaction.item?.name || ''}
              className="w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 rounded-xl font-medium text-sm disabled:opacity-80"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">Usuario</label>
              <input
                type="text"
                disabled
                value={transaction.user?.name || ''}
                className="w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 rounded-xl font-medium text-sm disabled:opacity-80"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">Cantidad</label>
              <input
                type="text"
                disabled
                value={`${transaction.amount > 0 ? '+' : ''}${transaction.amount}`}
                className={`w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-sm disabled:opacity-80 ${transaction.amount > 0 ? 'text-emerald-600' : 'text-rose-600'}`}
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">Motivo</label>
            <textarea
              disabled
              value={transaction.reason}
              rows={2}
              className="w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 rounded-xl text-sm disabled:opacity-80 resize-none"
            />
          </div>
        </div>

        <div className={`border-t border-slate-100 p-6 flex justify-end gap-3 dark:border-slate-800 ${isDrawer ? 'shrink-0' : 'mt-2 pt-6'}`}>
          <button
            type="button"
            onClick={requestClose}
            className="px-5 py-2.5 bg-blue-50 text-blue-600 dark:bg-slate-800 dark:text-blue-400 font-semibold hover:bg-blue-100 dark:hover:bg-slate-700 rounded-xl transition-colors"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
};