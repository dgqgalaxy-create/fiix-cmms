/** Días antes del vencimiento en que la garantía se marca «por vencer». */
export const WARRANTY_SOON_DAYS = 30;

export type WarrantyState = { kind: 'active' | 'soon' | 'expired'; until: string; days: number };

const plantTodayKey = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/** Estado de la garantía (fecha AAAA-MM-DD, último día cubierto). null si no tiene. */
export function warrantyState(until?: string | null): WarrantyState | null {
  if (!until) return null;
  const key = String(until).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const days = Math.round((Date.parse(`${key}T00:00:00Z`) - Date.parse(`${plantTodayKey()}T00:00:00Z`)) / 86_400_000);
  if (days < 0) return { kind: 'expired', until: key, days };
  return { kind: days <= WARRANTY_SOON_DAYS ? 'soon' : 'active', until: key, days };
}
