/**
 * Datos NO sensibles de la sesión guardados en el navegador.
 *
 * Desde la v1.129 la sesión vive en una cookie httpOnly que JavaScript no puede leer: un
 * script malicioso ya no puede robarla. Aquí solo se guarda quién es el usuario (id, rol,
 * nombre) para pintar la app al instante y separar la cola sin conexión por persona.
 * Quien decide si la sesión vale es siempre el servidor.
 */
export interface CachedUser {
  userId: string;
  id?: string;
  role: string;
  name?: string;
  email?: string;
}

const USER_KEY = 'gtz_user';
/** Clave de versiones ≤ 1.128 (JWT en localStorage). Solo se lee para migrarla. */
export const LEGACY_TOKEN_KEY = 'token';

export function readCachedUser(): CachedUser | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedUser>;
    if (!parsed || typeof parsed.userId !== 'string' || typeof parsed.role !== 'string') return null;
    return parsed as CachedUser;
  } catch {
    return null;
  }
}

export function writeCachedUser(user: CachedUser): void {
  try {
    const { userId, id, role, name, email } = user;
    localStorage.setItem(USER_KEY, JSON.stringify({ userId, id, role, name, email }));
  } catch {
    /* modo privado sin almacenamiento */
  }
}

/** Olvida la sesión local (incluido el token antiguo si quedaba). */
export function clearCachedSession(): void {
  try {
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(LEGACY_TOKEN_KEY);
    localStorage.removeItem('lastActivity');
  } catch {
    /* ignore */
  }
}

/** ¿Hay (aparentemente) una sesión iniciada en este navegador? */
export function hasSession(): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    return Boolean(localStorage.getItem(USER_KEY) || localStorage.getItem(LEGACY_TOKEN_KEY));
  } catch {
    return false;
  }
}

/** Token de una versión anterior pendiente de migrar a cookie. */
export function readLegacyToken(): string | null {
  try {
    return localStorage.getItem(LEGACY_TOKEN_KEY);
  } catch {
    return null;
  }
}

/** Id del usuario actual (para la cola sin conexión). */
export function currentUserId(): string | null {
  return readCachedUser()?.userId ?? null;
}
