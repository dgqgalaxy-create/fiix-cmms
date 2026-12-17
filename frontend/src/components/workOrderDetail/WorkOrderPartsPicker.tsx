import { useState } from 'react';
import { Boxes, Package, X } from 'lucide-react';
import type { Item } from '../../api/inventory';
import { qtyStep, isInvalidQty } from '../../utils/qtyMode';
import { notify } from '../../utils/feedback';

/** Repuesto elegido en la orden, pendiente de descontar del almacén al guardar. */
export type UsedItem = {
  item_id: string;
  name: string;
  amount: number;
  uom: string;
  max_stock: number;
  qty_mode?: string;
};

/**
 * «Repuestos a descontar del almacén» en el detalle de la orden: buscar un repuesto, indicar la
 * cantidad y agregarlo a la lista. La búsqueda y la selección son estado propio; el padre pone
 * `key={workOrder.id}` para que se reinicien al pasar a otra orden.
 */
export function WorkOrderPartsPicker({
  inventoryItems,
  usedItems,
  onUsedItemsChange,
  kitNotice,
  onOpenKit,
}: {
  inventoryItems: Item[];
  usedItems: UsedItem[];
  onUsedItemsChange: (next: UsedItem[]) => void;
  kitNotice: string | null;
  /** Sin función (módulo Kits apagado): no se muestra «Consumir kit». */
  onOpenKit?: () => void;
}) {
  const [selectedItemToAdd, setSelectedItemToAdd] = useState<string>('');
  const [itemSearchText, setItemSearchText] = useState<string>('');
  const [showDropdown, setShowDropdown] = useState(false);
  const [amountToAdd, setAmountToAdd] = useState<string>('');

  return (
    <div className="p-4 bg-blue-50/50 border border-blue-200 rounded-xl">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm font-medium text-emerald-800 dark:text-emerald-300">
          <Package size={16} /> Repuestos a descontar del almacén
        </label>
        {onOpenKit && <button
          type="button"
          onClick={onOpenKit}
          className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-2.5 py-1.5 text-xs font-bold text-blue-700 transition-colors hover:bg-blue-50 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-300 dark:hover:bg-blue-950/40"
          title="Descuenta de una vez todos los repuestos de un kit y los liga a esta orden"
        >
          <Boxes size={14} /> Consumir kit
        </button>}
      </div>
      {kitNotice && (
        <p className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
          {kitNotice}
        </p>
      )}
      <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
        Al finalizar, se descontará el stock y el costo quedará ligado a esta OT.
      </p>

      <div className="flex flex-col sm:flex-row gap-2 mb-4">
        <div className="flex-1 relative">
          <input
            type="text"
            className="w-full px-3 py-2 border border-blue-200 rounded-lg text-sm bg-white dark:bg-slate-900 focus:ring-2 focus:ring-emerald-500 outline-none"
            placeholder="Teclea para buscar repuesto..."
            value={itemSearchText}
            onChange={(e) => {
              setItemSearchText(e.target.value);
              setShowDropdown(true);
              setSelectedItemToAdd('');
            }}
            onFocus={() => setShowDropdown(true)}
            onBlur={() => setShowDropdown(false)}
          />
          {showDropdown && (
            <ul className="absolute z-50 w-full bg-white dark:bg-slate-900 border border-blue-200 rounded-lg shadow-lg mt-1 max-h-48 overflow-y-auto text-xs divide-y divide-slate-100">
              {inventoryItems
                .filter(i => i.is_active && `${i.internal_code} ${i.name}`.toLowerCase().includes(itemSearchText.toLowerCase()))
                .map(item => (
                  <li
                    key={item.id}
                    className="px-3 py-2.5 hover:bg-blue-50 dark:hover:bg-slate-800 cursor-pointer text-slate-700 dark:text-slate-200 transition-colors"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setSelectedItemToAdd(item.id);
                      setItemSearchText(`${item.internal_code} - ${item.name} (Stock: ${item.stock} ${item.uom})`);
                      setShowDropdown(false);
                    }}
                  >
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{item.internal_code}</span> - {item.name} <span className="text-slate-400 font-medium ml-1">(Stock: {item.stock} {item.uom})</span>
                  </li>
                ))
              }
              {inventoryItems.filter(i => i.is_active && `${i.internal_code} ${i.name}`.toLowerCase().includes(itemSearchText.toLowerCase())).length === 0 && (
                <li className="px-3 py-3 text-slate-400 text-center italic">No hay resultados</li>
              )}
            </ul>
          )}
        </div>
        <input
          type="number"
          step={qtyStep(inventoryItems.find((i) => i.id === selectedItemToAdd)?.qty_mode)}
          min="0.01"
          placeholder="Cant."
          className="w-full sm:w-24 px-3 py-2 border border-blue-200 rounded-lg text-sm bg-white dark:bg-slate-900"
          value={amountToAdd}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === '' || raw === '.') {
              setAmountToAdd(raw);
              return;
            }
            const n = parseFloat(raw);
            if (!Number.isFinite(n) || n < 0) {
              setAmountToAdd('');
              return;
            }
            setAmountToAdd(raw);
          }}
        />
        <button
          type="button"
          onClick={() => {
            if (!selectedItemToAdd || !amountToAdd) return;
            const itemObj = inventoryItems.find(i => i.id === selectedItemToAdd);
            if (!itemObj) return;
            const qty = parseFloat(amountToAdd);
            const qtyErr = isInvalidQty(qty, itemObj.qty_mode);
            if (qtyErr) {
              notify(qtyErr);
              return;
            }
            if (qty > itemObj.stock) {
              notify(`No hay suficiente stock. Stock actual: ${itemObj.stock}`);
              return;
            }
            onUsedItemsChange([...usedItems, {
              item_id: itemObj.id,
              name: itemObj.name,
              amount: qty,
              uom: itemObj.uom,
              max_stock: itemObj.stock,
              qty_mode: itemObj.qty_mode,
            }]);
            setSelectedItemToAdd('');
            setItemSearchText('');
            setAmountToAdd('');
          }}
          className="px-4 py-2 bg-emerald-600 text-white dark:bg-emerald-500 dark:text-emerald-950 rounded-lg text-sm font-medium hover:bg-emerald-700 dark:hover:bg-emerald-400 transition-colors shrink-0"
        >
          Agregar
        </button>
      </div>

      {usedItems.length > 0 && (
        <div className="bg-white dark:bg-slate-900 rounded-lg border border-blue-100 overflow-hidden">
          <ul className="divide-y divide-blue-50">
            {usedItems.map((item, idx) => (
              <li key={idx} className="px-4 py-2.5 flex justify-between items-center text-sm">
                <span className="font-medium text-slate-700 dark:text-slate-200">{item.name}</span>
                <div className="flex items-center gap-3">
                  <span className="text-slate-500 dark:text-slate-400">{item.amount} {item.uom}</span>
                  <button
                    type="button"
                    onClick={() => onUsedItemsChange(usedItems.filter((_, i) => i !== idx))}
                    className="text-red-500 hover:text-red-700 p-1"
                  >
                    <X size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
