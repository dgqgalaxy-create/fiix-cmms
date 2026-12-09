import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { migrateLegacyIndexedDb } from './legacyStorage';
import { currentUserId } from './sessionStore';
import {
  isCacheableRead,
  isFreshRead,
  keysToEvict,
  readCacheKey,
  OFFLINE_READ_MAX_BYTES,
} from './offlineReadPolicy';

/**
 * Última copia de las lecturas que el técnico necesita en campo (sus órdenes, equipos,
 * repuestos, zonas), por usuario, en IndexedDB. Sin conexión, la app las muestra en lugar
 * de una pantalla vacía y avisa de su antigüedad. Se borra al cerrar sesión.
 */

const DB_NAME = 'manvik-offline-reads';
const STORE = 'responses';

type StoredRead = { key: string; userId: string; savedAt: number; data: unknown };

interface ReadsDB extends DBSchema {
  responses: { key: string; value: StoredRead };
}

let dbPromise: Promise<IDBPDatabase<ReadsDB>> | null = null;
let writesSincePrune = 0;

function getDB() {
  if (!dbPromise) {
    dbPromise = openDB<ReadsDB>(DB_NAME, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' });
      },
    }).then(async (db) => {
      await migrateLegacyIndexedDb(db, DB_NAME, STORE);
      return db;
    });
  }
  return dbPromise;
}

const available = () => typeof indexedDB !== 'undefined';

/** Guarda la respuesta de una lectura correcta (si es de las que sirven sin conexión). */
export async function rememberRead(fullUrl: string, data: unknown): Promise<void> {
  const userId = currentUserId();
  if (!userId || !available() || !isCacheableRead(fullUrl)) return;
  try {
    if (JSON.stringify(data).length > OFFLINE_READ_MAX_BYTES) return;
    const db = await getDB();
    await db.put(STORE, { key: readCacheKey(userId, fullUrl), userId, savedAt: Date.now(), data });
    writesSincePrune += 1;
    if (writesSincePrune >= 25) {
      writesSincePrune = 0;
      await pruneReads();
    }
  } catch {
    /* caché opcional: nunca rompe la petición */
  }
}

/** Copia guardada de una lectura del usuario actual, si existe y no es demasiado vieja. */
export async function recallRead(fullUrl: string): Promise<{ data: unknown; savedAt: number } | null> {
  const userId = currentUserId();
  if (!userId || !available() || !isCacheableRead(fullUrl)) return null;
  try {
    const db = await getDB();
    const hit = await db.get(STORE, readCacheKey(userId, fullUrl));
    if (!hit || hit.userId !== userId || !isFreshRead(hit.savedAt, Date.now())) return null;
    return { data: hit.data, savedAt: hit.savedAt };
  } catch {
    return null;
  }
}

export async function pruneReads(): Promise<number> {
  if (!available()) return 0;
  const db = await getDB();
  const all = await db.getAll(STORE);
  const evict = keysToEvict(all.map(({ key, userId, savedAt }) => ({ key, userId, savedAt })));
  const tx = db.transaction(STORE, 'readwrite');
  await Promise.all([...evict.map((k) => tx.store.delete(k)), tx.done]);
  return evict.length;
}

/** Cerrar sesión: no dejar datos de la planta en un dispositivo que puede ser compartido. */
export async function clearReadCache(): Promise<void> {
  if (!available()) return;
  try {
    const db = await getDB();
    await db.clear(STORE);
  } catch {
    /* ignore */
  }
}

/** Cuántas lecturas tiene guardadas el usuario actual y la más reciente (para la bandeja). */
export async function readCacheOverview(): Promise<{ entries: number; newest: number | null }> {
  const userId = currentUserId();
  if (!userId || !available()) return { entries: 0, newest: null };
  try {
    const all = (await (await getDB()).getAll(STORE)).filter((r) => r.userId === userId);
    return { entries: all.length, newest: all.length ? Math.max(...all.map((r) => r.savedAt)) : null };
  } catch {
    return { entries: 0, newest: null };
  }
}

export const OFFLINE_CACHE_EVENT = 'manvik-offline-cache-served';
