import type { Request, Response } from 'express';
import { computeInventoryCompliance } from '../services/inventoryComplianceService';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAYS = 30;

const parseDay = (value: unknown): Date | null => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  const parsed = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

/**
 * Periodo del tablero:
 *  - `from` y `to` (YYYY-MM-DD) para un rango exacto; `to` incluye el día completo.
 *  - o `period` en días (7 a 365) hacia atrás desde hoy. Por omisión, 30 días.
 */
export function resolveCompliancePeriod(query: Request['query'], now = new Date()): { from: Date; to: Date } | { error: string } {
  const toDay = parseDay(query.to);
  const fromDay = parseDay(query.from);
  const to = toDay ? new Date(toDay.getTime() + DAY_MS - 1) : now;

  if (fromDay) {
    if (fromDay.getTime() > to.getTime()) return { error: 'La fecha inicial no puede ser posterior a la final.' };
    if (to.getTime() - fromDay.getTime() > 366 * DAY_MS) return { error: 'El periodo máximo es de un año.' };
    return { from: fromDay, to };
  }

  const requested = Number(query.period ?? DEFAULT_DAYS);
  const days = Number.isFinite(requested) ? Math.min(365, Math.max(7, Math.round(requested))) : DEFAULT_DAYS;
  return { from: new Date(to.getTime() - days * DAY_MS), to };
}

/** GET /api/stats/inventory-compliance — cumplimiento de salidas por persona. */
export const getInventoryCompliance = async (req: Request, res: Response): Promise<void> => {
  const period = resolveCompliancePeriod(req.query);
  if ('error' in period) {
    res.status(400).json({ error: period.error });
    return;
  }
  try {
    const report = await computeInventoryCompliance(period);
    res.json(report);
  } catch (error) {
    console.error('[stats] inventory-compliance', error);
    res.status(500).json({ error: 'No se pudo calcular el cumplimiento de salidas' });
  }
};
