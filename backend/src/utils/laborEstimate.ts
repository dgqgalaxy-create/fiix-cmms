/**
 * Horas estimadas contra horas reales.
 *
 * «Horas» = tiempo de reloj de la OT (el cronómetro accumulated_time_ms),
 * no hombre-hora: si trabajan dos técnicos 1 h, la OT duró 1 h.
 */

export const MAX_ESTIMATED_HOURS = 1000;
/** Muestras mínimas para opinar sobre el tamaño de un preventivo. */
export const MIN_PLAN_SAMPLES = 3;
/** Real / estimado por encima de esto: subestimado; por debajo de LOW: sobrestimado. */
export const SIZING_HIGH = 1.25;
export const SIZING_LOW = 0.75;

const HOUR_MS = 3_600_000;

export const roundHours = (hours: number): number => Math.round(hours * 100) / 100;

export type EstimateParse = { ok: true; value: number | null } | { ok: false; error: string };

/** '' / null → sin estimación. Acepta coma decimal. Máximo 1000 h, mínimo 5 minutos. */
export const parseEstimatedHours = (raw: unknown): EstimateParse => {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  const text = String(raw).trim().replace(',', '.');
  if (!text || text === 'null') return { ok: true, value: null };
  const value = Number(text);
  if (!Number.isFinite(value)) return { ok: false, error: 'Las horas estimadas deben ser un número.' };
  if (value <= 0) return { ok: false, error: 'Las horas estimadas deben ser mayores a 0.' };
  if (value < 1 / 12) return { ok: false, error: 'La estimación mínima es de 5 minutos (0.08 h).' };
  if (value > MAX_ESTIMATED_HOURS) return { ok: false, error: `La estimación máxima es de ${MAX_ESTIMATED_HOURS} h.` };
  return { ok: true, value: roundHours(value) };
};

/** Horas reales trabajadas; si la OT está corriendo suma el tramo actual. */
export const realHours = (
  wo: {
    status: string;
    accumulated_time_ms: bigint | number | null;
    last_resumed_at?: Date | null;
    started_at?: Date | null;
  },
  now: Date = new Date()
): number => {
  let ms = Number(wo.accumulated_time_ms ?? 0);
  if (wo.status === 'EN_PROCESO') {
    const since = wo.last_resumed_at ?? wo.started_at ?? null;
    if (since) ms += Math.max(0, now.getTime() - since.getTime());
  }
  return Math.max(0, ms) / HOUR_MS;
};

/** Horas que faltan según la estimación (0 si ya se pasó). Null si no hay estimación. */
export const remainingHours = (estimated: number | null | undefined, real: number): number | null =>
  estimated == null ? null : Math.max(0, estimated - real);

/**
 * Eficiencia = estimado ÷ real × 100. 100 % = tardó lo estimado; más de 100 %
 * = terminó antes. Null si no hay datos suficientes.
 */
export const efficiencyPct = (estimatedSum: number, realSum: number): number | null => {
  if (estimatedSum <= 0 || realSum <= 0) return null;
  return Math.round((estimatedSum / realSum) * 1000) / 10;
};

export type PlanSizing = 'SIN_ESTIMACION' | 'SIN_DATOS' | 'SUBESTIMADO' | 'SOBRESTIMADO' | 'ADECUADO';

export interface PlanSizingResult {
  sizing: PlanSizing;
  samples: number;
  avg_real_hours: number | null;
  ratio: number | null;
  suggested_hours: number | null;
}

/**
 * Compara la estimación del plan contra las horas reales de sus OT cerradas.
 * Usa la mediana (una OT atorada no distorsiona) y sugiere una nueva estimación
 * redondeada al cuarto de hora cuando está fuera de rango.
 */
export const classifyPlanSizing = (estimated: number | null | undefined, realSamples: number[]): PlanSizingResult => {
  const samples = realSamples.filter((value) => Number.isFinite(value) && value > 0);
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length ? (sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2) : null;
  const avg = median == null ? null : roundHours(median);

  if (!estimated || estimated <= 0) {
    return { sizing: 'SIN_ESTIMACION', samples: samples.length, avg_real_hours: avg, ratio: null, suggested_hours: avg == null ? null : Math.max(0.25, Math.round(avg * 4) / 4) };
  }
  if (samples.length < MIN_PLAN_SAMPLES || median == null) {
    return { sizing: 'SIN_DATOS', samples: samples.length, avg_real_hours: avg, ratio: null, suggested_hours: null };
  }
  const ratio = Math.round((median / estimated) * 100) / 100;
  const sizing: PlanSizing = ratio > SIZING_HIGH ? 'SUBESTIMADO' : ratio < SIZING_LOW ? 'SOBRESTIMADO' : 'ADECUADO';
  return {
    sizing,
    samples: samples.length,
    avg_real_hours: avg,
    ratio,
    suggested_hours: sizing === 'ADECUADO' ? null : Math.max(0.25, Math.round(median * 4) / 4),
  };
};

/** Carga comprometida contra capacidad. */
export const commitmentLevel = (committed: number, capacity: number): { pct: number | null; level: 'sin_horario' | 'libre' | 'normal' | 'lleno' | 'sobrecargado' } => {
  if (capacity <= 0) return { pct: null, level: committed > 0 ? 'sobrecargado' : 'sin_horario' };
  const pct = Math.round((committed / capacity) * 100);
  return { pct, level: pct > 100 ? 'sobrecargado' : pct >= 85 ? 'lleno' : pct >= 40 ? 'normal' : 'libre' };
};
