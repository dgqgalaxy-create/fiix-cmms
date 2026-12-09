/**
 * Migración ÚNICA del nombre interno anterior del producto (versiones ≤ 1.136.x).
 *
 * Cada navegador guarda preferencias (localStorage/sessionStorage) y, sobre todo, la cola de
 * cambios SIN CONEXIÓN de los técnicos (IndexedDB) bajo el prefijo antiguo. Al abrir la app
 * con la versión nueva se copian al prefijo nuevo y se borra lo viejo, sin perder nada.
 *
 * Es el único lugar del código con el nombre anterior. Se puede borrar este archivo (y sus
 * llamadas) cuando todos los equipos hayan abierto la app al menos una vez con v1.137.0+.
 */
import { deleteDB, openDB, type IDBPDatabase } from 'idb';

const LEGACY_PREFIX = 'fiix';
export const STORAGE_PREFIX = 'manvik';

/** Copia claves `<anterior>…` a `manvik…` (sin pisar las nuevas) y borra las viejas. */
export function migrateLegacyWebStorage(): void {
  for (const store of [safeStorage('local'), safeStorage('session')]) {
    if (!store) continue;
    try {
      const legacyKeys: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (key && key.toLowerCase().startsWith(LEGACY_PREFIX)) legacyKeys.push(key);
      }
      for (const key of legacyKeys) {
        const newKey = STORAGE_PREFIX + key.slice(LEGACY_PREFIX.length);
        const value = store.getItem(key);
        if (value !== null && store.getItem(newKey) === null) store.setItem(newKey, value);
        store.removeItem(key);
      }
    } catch {
      /* almacenamiento bloqueado (modo privado): no hay nada que migrar */
    }
  }
}

function safeStorage(kind: 'local' | 'session'): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Pasa los registros de la base IndexedDB antigua (`<anterior>-…`) a la nueva (`manvik-…`)
 * y borra la antigua. Si algo falla, la antigua se conserva para reintentar en la próxima apertura.
 */
export async function migrateLegacyIndexedDb<T>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  target: IDBPDatabase<any>,
  newName: string,
  storeName: string,
  transform: (value: T) => T = (v) => v
): Promise<void> {
  if (typeof indexedDB === 'undefined' || !newName.startsWith(STORAGE_PREFIX)) return;
  const oldName = LEGACY_PREFIX + newName.slice(STORAGE_PREFIX.length);
  try {
    if (typeof indexedDB.databases === 'function') {
      const all = await indexedDB.databases();
      if (!all.some((d) => d.name === oldName)) return;
    }
    const old = await openDB(oldName);
    try {
      if (old.objectStoreNames.contains(storeName)) {
        const rows = (await old.getAll(storeName)) as T[];
        if (rows.length) {
          const tx = target.transaction(storeName, 'readwrite');
          for (const row of rows) await tx.store.put(transform(row));
          await tx.done;
        }
      }
    } finally {
      old.close();
    }
    await deleteDB(oldName);
  } catch {
    /* se reintenta la próxima vez que se abra la app */
  }
}

/** Marca de cuerpo multipart en la cola sin conexión (antes con el nombre anterior). */
export function upgradeLegacyMultipartFlag<T>(entry: T): T {
  const legacyFlag = `__${LEGACY_PREFIX}Multipart`;
  const body = (entry as { body?: Record<string, unknown> })?.body;
  if (body && typeof body === 'object' && body[legacyFlag] === true) {
    const next: Record<string, unknown> = { ...body, __offlineMultipart: true };
    delete next[legacyFlag];
    return { ...entry, body: next };
  }
  return entry;
}
