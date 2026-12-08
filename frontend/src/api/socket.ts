import { io, Socket } from 'socket.io-client';
import { BACKEND_URL } from './axios';
import { hasSession, readCachedUser, readLegacyToken } from '../utils/sessionStore';

let socketInstance: Socket | null = null;

/**
 * La cookie de sesión viaja en el handshake (withCredentials); no se manda ningún token.
 */
function createSocket(connectNow: boolean): Socket {
  return io(BACKEND_URL, {
    autoConnect: connectNow,
    withCredentials: true,
    reconnection: true,
    // Móvil: el SO corta el WebSocket al suspender; no agotar intentos
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 8000,
  });
}

/** Singleton; call setSocketAuth after login/logout. */
export const socket: Socket = (() => {
  // Con un token antiguo pendiente de migrar aún no hay cookie: conecta AuthContext al terminar.
  socketInstance = createSocket(readCachedUser() !== null && !readLegacyToken());
  return socketInstance;
})();

export function setSocketAuth(signedIn: boolean) {
  if (!socketInstance) return;
  if (signedIn) {
    if (socketInstance.connected) {
      socketInstance.disconnect();
    }
    socketInstance.connect();
  } else {
    socketInstance.disconnect();
  }
}

/** Reconectar si hay sesión y el socket está caído (vuelta a la app / red). */
export function ensureSocketConnected() {
  if (!socketInstance) return;
  if (!hasSession()) return;
  if (!socketInstance.connected) {
    socketInstance.connect();
  }
}

if (typeof window !== 'undefined') {
  const wake = () => {
    if (document.visibilityState === 'visible') ensureSocketConnected();
  };
  window.addEventListener('online', () => ensureSocketConnected());
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('pageshow', () => ensureSocketConnected());
}

socket.on('connect_error', (err) => {
  if (err.message === 'Unauthorized' || /unauthorized/i.test(err.message)) {
    // Token missing/invalid — stay disconnected until login
  }
});
