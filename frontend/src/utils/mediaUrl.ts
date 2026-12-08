import { BACKEND_URL } from '../api/axios';

/**
 * URL absoluta para /uploads (y otros paths relativos).
 * Los archivos están protegidos por la cookie de sesión, que el navegador envía solo;
 * ya no se pone el token en la URL (quedaba en historiales y registros).
 */
export function mediaUrl(path?: string | null): string {
  if (!path) return '';
  if (/^https?:\/\//i.test(path) || path.startsWith('data:') || path.startsWith('blob:')) {
    return path;
  }
  const rel = path.startsWith('/') ? path : `/${path}`;
  return `${BACKEND_URL}${rel}`;
}
