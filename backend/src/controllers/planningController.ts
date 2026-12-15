import { Request, Response } from 'express';
import {
  MAX_FORECAST_DAYS, addDaysKey, buildPlanningDays, isDayKey, partsForecast, plantDayKey, projectPlanOccurrences,
} from '../utils/planningForecast';

/**
 * GET /api/maintenance/forecast?from=AAAA-MM-DD&to=AAAA-MM-DD
 * Preventivos futuros (estimados) y carga / cobertura por día. Máximo 100 días.
 */
export const getPlanningForecast = async (req: Request, res: Response) => {
  try {
    const today = plantDayKey(new Date());
    const fromRaw = req.query.from;
    const toRaw = req.query.to;
    const from = isDayKey(fromRaw) ? fromRaw : today;
    let to = isDayKey(toRaw) ? toRaw : addDaysKey(from, 13);
    if (to < from) {
      res.status(400).json({ error: 'La fecha final debe ser posterior a la inicial.' });
      return;
    }
    if (to > addDaysKey(from, MAX_FORECAST_DAYS - 1)) to = addDaysKey(from, MAX_FORECAST_DAYS - 1);
    // Los preventivos futuros solo existen de hoy en adelante.
    const projectFrom = from < today ? today : from;
    const projected = projectFrom <= to ? await projectPlanOccurrences(projectFrom, to) : [];
    const days = await buildPlanningDays(from, to, projected);
    res.json({ from, to, today, projected, days });
  } catch (error) {
    console.error('[planning] forecast', error);
    res.status(500).json({ error: 'No se pudo calcular la planeación' });
  }
};

/** GET /api/maintenance/parts-forecast?days=7 — repuestos para los preventivos próximos. */
export const getPartsForecast = async (req: Request, res: Response) => {
  try {
    const raw = Number(req.query.days ?? 7);
    const days = Number.isFinite(raw) ? Math.min(60, Math.max(1, Math.round(raw))) : 7;
    const items = await partsForecast(days);
    res.json({ days, items, short: items.filter((item) => item.missing > 0).length });
  } catch (error) {
    console.error('[planning] parts forecast', error);
    res.status(500).json({ error: 'No se pudieron calcular los repuestos de los preventivos' });
  }
};
