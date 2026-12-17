/**
 * Fórmulas de confiabilidad compartidas por KPIs y metas y por Estadística → Activos,
 * para que «Disponibilidad», «MTBF» y «MTTR» signifiquen lo mismo en toda la app.
 */

/** Horas de operación por día que se asumen para el MTBF. */
export const HOURS_PER_DAY = 24;

/** MTBF = horas de operación ÷ fallas (OT correctivas levantadas). Sin fallas → null. */
export function mtbfHours(operationalHours: number, failures: number): number | null {
  return failures > 0 && operationalHours > 0 ? operationalHours / failures : null;
}

/** Disponibilidad clásica = MTBF ÷ (MTBF + MTTR) × 100. Sin MTBF → null. */
export function availabilityPct(mtbf: number | null, mttr: number | null): number | null {
  if (mtbf === null || mtbf <= 0) return null;
  return (mtbf / (mtbf + (mttr ?? 0))) * 100;
}
