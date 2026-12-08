/** ¿`isoDate` cae dentro del rango YYYY-MM-DD (inclusive)? */
export function isInDateRange(isoDate: string, startDate: string, endDate: string): boolean {
  const t = new Date(isoDate).getTime();
  if (Number.isNaN(t)) return false;
  if (startDate) {
    const [y, m, d] = startDate.split('-').map(Number);
    if (y && m && d) {
      const s = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
      if (t < s) return false;
    }
  }
  if (endDate) {
    const [y, m, d] = endDate.split('-').map(Number);
    if (y && m && d) {
      const e = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
      if (t > e) return false;
    }
  }
  return true;
}

/** Primer día del mes actual en YYYY-MM-DD (local). */
export function firstDayOfMonthYmd(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}-01`;
}

/** Hoy en YYYY-MM-DD (local). */
export function todayYmd(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
