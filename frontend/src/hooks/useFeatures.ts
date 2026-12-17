import { useEffect, useSyncExternalStore } from 'react';
import { getFeatures, isFeatureEnabled } from '../api/features';

/**
 * Características activas (Configuración → Características), compartidas por toda la app.
 * Se piden una vez cada 30 s; al cambiar un interruptor, Configuración publica el nuevo valor y
 * el menú y las pantallas abiertas se actualizan sin recargar.
 */
type FeatureState = { flags: Record<string, boolean>; loaded: boolean };

let state: FeatureState = { flags: {}, loaded: false };
let fetchedAt = 0;
let pending: Promise<void> | null = null;
const TTL_MS = 30_000;
const listeners = new Set<() => void>();

const setState = (next: FeatureState) => {
  state = next;
  listeners.forEach((listener) => listener());
};

const refresh = (): Promise<void> => {
  if (pending) return pending;
  fetchedAt = Date.now();
  pending = getFeatures()
    .then((flags) => setState({ flags, loaded: true }))
    .finally(() => {
      pending = null;
    });
  return pending;
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Configuración lo llama al guardar un interruptor. */
export const publishFeatureFlags = (flags: Record<string, boolean>) => {
  fetchedAt = Date.now();
  setState({ flags, loaded: true });
};

/** Mapa de módulos activos y si ya se cargó. Mientras carga, todo se considera activo. */
export const useFeatureFlags = (): FeatureState => {
  const current = useSyncExternalStore(subscribe, () => state);
  useEffect(() => {
    if (!state.loaded || Date.now() - fetchedAt > TTL_MS) void refresh();
  }, []);
  return current;
};

/** ¿Está activo el módulo `key` (p. ej. 'crews')? */
export const useModuleEnabled = (key: string): boolean => useFeatureFlags().flags[key] !== false;

/** ¿Está activo el módulo de esta ruta (p. ej. '/purchase-orders')? */
export const usePathEnabled = (path: string): boolean => isFeatureEnabled(useFeatureFlags().flags, path);
