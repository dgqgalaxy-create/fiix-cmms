import axios, { type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';
import { addOfflineRequest } from '../utils/offlineQueue';
import { rememberRead, recallRead, OFFLINE_CACHE_EVENT } from '../utils/offlineReadCache';
import { clearCachedSession, readLegacyToken, LEGACY_TOKEN_KEY } from '../utils/sessionStore';

/**
 * Dev (Vite :5173) → API en :3000 del mismo host.
 * Producción / nginx (:80) / Tailscale HTTPS (mismo origen) → origin actual.
 * Puerto vacío, 80 o 443 = mismo origen (no añadir :3000).
 */
export const resolveBackendUrl = (): string => {
  if (typeof window === 'undefined') return 'http://localhost:3000';
  const { protocol, hostname, port } = window.location;
  const isViteDev = port === '5173' || import.meta.env.DEV;
  if (isViteDev) {
    return `${protocol}//${hostname}:3000`;
  }
  // nginx en :80, HTTPS en :443 o URL sin puerto explícito → same-origin
  const isDefaultPort = !port || port === '80' || port === '443';
  return `${protocol}//${hostname}${isDefaultPort ? '' : `:${port}`}`;
};

export const BACKEND_URL = resolveBackendUrl();

/** Timeout por defecto: evita spinners eternos si el servidor cae pero el Wi‑Fi sigue “online”. */
const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * La sesión viaja en una cookie httpOnly (withCredentials). El encabezado X-Requested-With
 * marca la petición como de la app: el servidor rechaza cambios hechos con la cookie que no
 * lo traigan (protección contra CSRF).
 */
export const APP_HEADERS = { 'X-Requested-With': 'XMLHttpRequest' } as const;

const api: AxiosInstance = axios.create({
  baseURL: `${BACKEND_URL}/api`,
  timeout: DEFAULT_TIMEOUT_MS,
  withCredentials: true,
  headers: { ...APP_HEADERS },
});

/** Cliente sin interceptores offline: para sync de cola y llamadas internas. */
export const bareAxios: AxiosInstance = axios.create({
  timeout: DEFAULT_TIMEOUT_MS,
  withCredentials: true,
  headers: { ...APP_HEADERS },
});

let legacyMigration: Promise<boolean> | null = null;

/**
 * Versiones ≤ 1.128 guardaban el token en localStorage. La primera vez que abre la app
 * actualizada se cambia por la cookie httpOnly y se borra; todas las peticiones esperan a
 * que termine (si no, llegarían sin sesión y mandarían al usuario al login).
 * Devuelve false si el token ya no valía.
 */
export function ensureLegacySessionMigrated(): Promise<boolean> {
  if (!legacyMigration) {
    const legacy = readLegacyToken();
    legacyMigration = !legacy
      ? Promise.resolve(true)
      : bareAxios
          .post(`${BACKEND_URL}/api/auth/upgrade-session`, null, { headers: { Authorization: `Bearer ${legacy}` } })
          .then(() => true)
          .catch(() => {
            clearCachedSession();
            return false;
          })
          .finally(() => {
            try { localStorage.removeItem(LEGACY_TOKEN_KEY); } catch { /* ignore */ }
          });
  }
  return legacyMigration;
}

/**
 * Rutas que nunca se guardan para enviar después: sesión, seguridad y sistema, y la marca de
 * «orden vista» (no es un cambio del técnico; encolada, aparecería como «cambio en espera»).
 */
export const NEVER_QUEUE = /\/api\/(auth|dev|security|system)(\/|$)|\/seen\/?$/;

const OFFLINE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const isMutatingMethod = (method?: string) =>
  OFFLINE_METHODS.has((method || 'GET').toUpperCase());

const queueIfOffline = async (config: {
  url?: string;
  method?: string;
  headers?: unknown;
  data?: unknown;
  baseURL?: string;
}) => {
  const method = (config.method || 'GET').toUpperCase();
  if (!isMutatingMethod(method)) return false;

  const path = config.url || '';
  if (!path) return false;

  const absolute =
    path.startsWith('http')
      ? path
      : `${config.baseURL || `${BACKEND_URL}/api`}${path.startsWith('/') ? '' : '/'}${path}`;

  // No encolar URLs relativas rotas ni endpoints sin host.
  if (!absolute.startsWith('http')) return false;
  // Reproducir un «Salir» hecho sin red cerraría después la sesión nueva.
  if (NEVER_QUEUE.test(absolute)) return false;

  const headers: Record<string, string> = {};
  const raw = config.headers as Record<string, unknown> | undefined;
  if (raw) {
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === 'string') headers[k] = v;
    }
  }
  // La autenticación la pone la cookie al reenviar; no se guarda ningún token en la cola.
  delete headers.Authorization;

  let body = config.data;
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    // FormData no se serializa bien en IDB.
    return false;
  }
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      /* keep string */
    }
  }

  await addOfflineRequest(absolute, method, headers, body);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('manvik-offline-sync-done'));
  }
  return true;
};

api.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  await ensureLegacySessionMigrated();

  // Solo encolar si el navegador reporta offline. GET nunca se encola.
  if (!navigator.onLine && isMutatingMethod(config.method)) {
    const queued = await queueIfOffline({
      url: config.url,
      method: config.method,
      headers: config.headers,
      data: config.data,
      baseURL: config.baseURL,
    });
    if (queued) {
      return Promise.reject({ isOfflineHandled: true, message: 'Guardado offline', config });
    }
  }
  return config;
});

const isRead = (method?: string) => (method || 'GET').toUpperCase() === 'GET';

/** URL completa (con parámetros) de una petición, para guardar o buscar su copia sin conexión. */
const fullUrlOf = (config: InternalAxiosRequestConfig) => {
  try {
    return api.getUri(config);
  } catch {
    return '';
  }
};

api.interceptors.response.use(
  (response) => {
    // Copia para consultar sin conexión (solo lecturas de campo; ver offlineReadPolicy).
    if (response.config && isRead(response.config.method) && response.status === 200) {
      const url = fullUrlOf(response.config);
      if (url) void rememberRead(url, response.data);
    }
    return response;
  },
  async (error) => {
    if (error?.isOfflineHandled) {
      return {
        data: { success: true, offline: true },
        status: 200,
        statusText: 'OK',
        headers: {},
        config: error.config,
      };
    }

    if (error.response?.status === 401) {
      // No cerrar sesión / recargar por 401 de login (credenciales incorrectas)
      // ni de /dev/* (contraseña maestra ≠ token de sesión).
      // El backend ya usa 403 para contraseña de desarrollador incorrecta; esto es red de seguridad.
      const reqUrl = String(error.config?.url || '');
      if (reqUrl.includes('/auth/login') || reqUrl.includes('/auth/logout') || reqUrl.includes('/auth/upgrade-session') || reqUrl.includes('/dev/')) {
        return Promise.reject(error);
      }
      // Durante una restauración la BD se vacía/recrea y las peticiones concurrentes
      // pueden recibir 401 temporal: no desloguear; el flujo de restauración cierra
      // la sesión por su cuenta al terminar (con su aviso en el login).
      if (localStorage.getItem('manvik_restoring') === '1') {
        return Promise.reject(error);
      }
      clearCachedSession();
      if (!window.location.pathname.startsWith('/login')) {
        window.location.href = '/login';
      }
      return Promise.reject(error);
    }

    // Lectura sin respuesta (sin red, servidor caído, tiempo agotado): mostrar la última copia
    // guardada en lugar de una pantalla vacía. La app avisa de su antigüedad (OfflineBanner).
    if (!error.response && error.config && isRead(error.config.method) && !axios.isCancel(error) && error.code !== 'ERR_CANCELED') {
      const url = fullUrlOf(error.config);
      const cached = url ? await recallRead(url) : null;
      if (cached) {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent(OFFLINE_CACHE_EVENT, { detail: { savedAt: cached.savedAt } }));
        }
        return {
          data: cached.data,
          status: 200,
          statusText: 'OK (copia sin conexión)',
          headers: { 'x-gtz-offline-copy': String(cached.savedAt) },
          config: error.config,
        };
      }
    }

    // Solo si seguimos offline y no hubo respuesta HTTP (caída a mitad de la petición).
    // Nunca encolar por 4xx/5xx ni por "Network Error" estando online (evita falsos positivos).
    if (
      !navigator.onLine &&
      !error.response &&
      error.config &&
      isMutatingMethod(error.config.method)
    ) {
      const queued = await queueIfOffline({
        url: error.config.url,
        method: error.config.method,
        headers: error.config.headers,
        data: error.config.data,
        baseURL: error.config.baseURL,
      });
      if (queued) {
        return {
          data: { success: true, offline: true },
          status: 200,
          statusText: 'OK',
          headers: {},
          config: error.config,
        };
      }
    }

    return Promise.reject(error);
  }
);

export default api;
