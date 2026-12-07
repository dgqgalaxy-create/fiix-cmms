/** Formato corto de horas: 1.5 → «1 h 30 min», 0.25 → «15 min». */
export function formatHours(hours: number | null | undefined): string {
  if (hours == null || !Number.isFinite(hours)) return '—';
  const totalMinutes = Math.round(Math.max(0, hours) * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Horas reales de la OT (cronómetro); si está en proceso suma el tramo actual. */
export function workOrderRealHours(
  wo: { status: string; accumulated_time_ms?: number | null; last_resumed_at?: string | null; started_at?: string | null },
  nowMs: number
): number {
  let ms = Number(wo.accumulated_time_ms ?? 0);
  if (wo.status === 'EN_PROCESO') {
    const since = wo.last_resumed_at ?? wo.started_at;
    if (since) ms += Math.max(0, nowMs - new Date(since).getTime());
  }
  return Math.max(0, ms) / 3_600_000;
}

export type EstimateTone = 'ok' | 'warn' | 'over' | 'none';

/** Verde hasta 100 % de lo estimado, ámbar hasta 125 %, rojo después. */
export function estimateTone(estimated: number | null | undefined, real: number): EstimateTone {
  if (!estimated || estimated <= 0) return 'none';
  const ratio = real / estimated;
  if (ratio <= 1) return 'ok';
  if (ratio <= 1.25) return 'warn';
  return 'over';
}

/** Eficiencia = estimado ÷ real × 100 (más de 100 % = terminó antes). */
export function efficiencyPct(estimated: number | null | undefined, real: number): number | null {
  if (!estimated || estimated <= 0 || real <= 0) return null;
  return Math.round((estimated / real) * 1000) / 10;
}
