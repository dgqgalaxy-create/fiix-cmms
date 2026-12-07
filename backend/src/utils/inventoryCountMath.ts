/**
 * Cálculos del conteo físico, sin base de datos (se prueban en tests/inventoryCounts.test.cjs).
 *
 * La diferencia de una línea es `contado − existencia del sistema al momento de contar`.
 * Se usa la existencia de ese momento (y no la de la creación del conteo) para que las
 * salidas o entradas registradas mientras el conteo estaba abierto no aparezcan como
 * faltantes o sobrantes falsos. Al aplicar, la diferencia se suma al stock vigente, así
 * que los movimientos posteriores al conteo también se respetan.
 */

export const COUNT_STATUSES = ['EN_CONTEO', 'EN_REVISION', 'APLICADO', 'CANCELADO'] as const;
export type CountStatus = (typeof COUNT_STATUSES)[number];
export const OPEN_COUNT_STATUSES: CountStatus[] = ['EN_CONTEO', 'EN_REVISION'];

/** Máximo de artículos por conteo: un conteo cíclico es por zona, no de todo el almacén. */
export const MAX_COUNT_LINES = 1500;

/** Diferencia porcentual a partir de la cual una línea se marca como «diferencia grande». */
export const LARGE_VARIANCE_PCT = 10;

const EPSILON = 1e-6;

const round = (value: number, decimals = 4): number => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

export interface CountLineInput {
  counted_qty: number | null;
  system_qty: number | null;
  unit_cost: number | null;
}

export interface CountLineVariance {
  counted: boolean;
  variance: number | null;
  variance_value: number | null;
  variance_pct: number | null;
  large: boolean;
}

export function lineVariance(line: CountLineInput): CountLineVariance {
  if (line.counted_qty === null || line.counted_qty === undefined || line.system_qty === null || line.system_qty === undefined) {
    return { counted: false, variance: null, variance_value: null, variance_pct: null, large: false };
  }
  const raw = line.counted_qty - line.system_qty;
  const variance = Math.abs(raw) < EPSILON ? 0 : round(raw);
  const cost = line.unit_cost ?? 0;
  const pct = line.system_qty > 0 ? round((variance / line.system_qty) * 100, 1) : variance === 0 ? 0 : null;
  return {
    counted: true,
    variance,
    variance_value: round(variance * cost, 2),
    variance_pct: pct,
    // Sin existencia en sistema, cualquier sobrante es grande.
    large: variance !== 0 && (pct === null || Math.abs(pct) >= LARGE_VARIANCE_PCT),
  };
}

export interface CountSummary {
  lines: number;
  counted: number;
  pending: number;
  progress_pct: number;
  /** Líneas contadas sin diferencia ÷ líneas contadas. */
  accuracy_pct: number | null;
  with_variance: number;
  large_variances: number;
  shortage_lines: number;
  surplus_lines: number;
  /** Valor de faltantes (positivo). */
  shortage_value: number;
  /** Valor de sobrantes (positivo). */
  surplus_value: number;
  /** Sobrantes − faltantes. */
  net_value: number;
  /** Faltantes + sobrantes: cuánto dinero «no cuadra» en total. */
  absolute_value: number;
}

export function summarizeCount(lines: CountLineInput[]): CountSummary {
  let counted = 0;
  let exact = 0;
  let withVariance = 0;
  let large = 0;
  let shortageLines = 0;
  let surplusLines = 0;
  let shortageValue = 0;
  let surplusValue = 0;
  for (const line of lines) {
    const result = lineVariance(line);
    if (!result.counted) continue;
    counted += 1;
    if (result.variance === 0) {
      exact += 1;
      continue;
    }
    withVariance += 1;
    if (result.large) large += 1;
    if ((result.variance ?? 0) < 0) {
      shortageLines += 1;
      shortageValue += Math.abs(result.variance_value ?? 0);
    } else {
      surplusLines += 1;
      surplusValue += result.variance_value ?? 0;
    }
  }
  const total = lines.length;
  return {
    lines: total,
    counted,
    pending: total - counted,
    progress_pct: total ? round((counted / total) * 100, 1) : 0,
    accuracy_pct: counted ? round((exact / counted) * 100, 1) : null,
    with_variance: withVariance,
    large_variances: large,
    shortage_lines: shortageLines,
    surplus_lines: surplusLines,
    shortage_value: round(shortageValue, 2),
    surplus_value: round(surplusValue, 2),
    net_value: round(surplusValue - shortageValue, 2),
    absolute_value: round(surplusValue + shortageValue, 2),
  };
}

/** Texto del movimiento de ajuste (aparece en Inventario → Movimientos). */
export function adjustmentReason(folioLabel: string, systemQty: number, countedQty: number, note?: string | null): string {
  const base = `Ajuste por conteo físico ${folioLabel} (sistema ${round(systemQty)}, contado ${round(countedQty)})`;
  return note && note.trim() ? `${base} · ${note.trim().slice(0, 200)}` : base;
}

export const formatCountFolio = (folio: number): string => `CF-${String(folio).padStart(4, '0')}`;
