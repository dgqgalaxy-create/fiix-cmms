/** Detecta fallo de red / timeout de axios (servidor caído con Wi‑Fi “online”). */
export function isLikelyServerUnreachable(error: unknown): boolean {
  const ax = error as { code?: string; message?: string; response?: unknown };
  if (ax?.response) return false;
  const code = ax?.code || '';
  const msg = (ax?.message || '').toLowerCase();
  return (
    code === 'ECONNABORTED' ||
    code === 'ERR_NETWORK' ||
    code === 'ETIMEDOUT' ||
    msg.includes('timeout') ||
    msg.includes('network error')
  );
}
