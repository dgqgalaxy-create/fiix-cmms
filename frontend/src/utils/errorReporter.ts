import { BACKEND_URL, APP_HEADERS } from '../api/axios';
import { APP_VERSION } from '../version';

/**
 * Envía al servidor los errores de la app en el navegador para que el Administrador los vea en
 * «Configuración → Errores del sistema». Así se sabe de un fallo aunque nadie lo reporte.
 *
 * Cuidados: no repite el mismo error en la misma pestaña, como mucho 10 por sesión de página,
 * y nunca lanza (un error al reportar no debe causar otro).
 */
export type ClientErrorKind = 'window_error' | 'unhandled_rejection' | 'react_render';

const MAX_PER_PAGE = 10;
const sent = new Set<string>();
let count = 0;

export function reportClientError(kind: ClientErrorKind, error: unknown, extraStack?: string | null): void {
  try {
    const err = error instanceof Error ? error : null;
    const message = err ? `${err.name}: ${err.message}` : String(error ?? 'Error desconocido');
    const stack = [err?.stack, extraStack].filter(Boolean).join('\nComponentes:') || null;
    const key = `${kind}|${message}`;
    if (sent.has(key) || count >= MAX_PER_PAGE) return;
    sent.add(key);
    count += 1;
    void fetch(`${BACKEND_URL}/api/system/client-errors`, {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', ...APP_HEADERS },
      body: JSON.stringify({
        kind,
        message: message.slice(0, 500),
        stack: stack ? stack.slice(0, 4000) : null,
        path: window.location.pathname,
        release: APP_VERSION,
      }),
    }).catch(() => {});
  } catch {
    /* nunca romper la app por reportar */
  }
}

let installed = false;

/** Escucha errores no capturados y promesas rechazadas sin catch (una sola vez). */
export function installGlobalErrorReporting(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (event) => {
    // Errores al cargar <img>/<script> llegan sin `error`: no son fallos de la app.
    if (!event.error && !event.message) return;
    reportClientError('window_error', event.error ?? event.message);
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    // Errores de red/HTTP de axios: ya los maneja cada pantalla (y los 5xx los registra el servidor).
    if (reason && typeof reason === 'object' && ('isAxiosError' in reason || 'isOfflineHandled' in reason)) return;
    reportClientError('unhandled_rejection', reason);
  });
}

/** Solo para pruebas. */
export function _resetErrorReporter(): void {
  sent.clear();
  count = 0;
}
