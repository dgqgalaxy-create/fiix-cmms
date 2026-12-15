import { useEffect, useState } from 'react';
import api from './axios';
import { useSocketRefresh } from '../hooks/useSocketRefresh';

/**
 * Campos propios de Manvik que cada empresa puede ocultar, renombrar o hacer obligatorios
 * (Configuración → Campos personalizados → Campos de Manvik). El catálogo vive en el servidor.
 */
export type FieldEntity = 'WORK_ORDER' | 'ASSET' | 'ITEM';

export type BuiltInFieldDef = {
  key: string;
  label: string;
  hideable: boolean;
  requirable: boolean;
  defaultRequired?: boolean;
};

export type FieldSetting = { hidden?: boolean; required?: boolean; label?: string };
export type FieldConfig = Record<FieldEntity, Record<string, FieldSetting>>;
export type FieldConfigPayload = { fields: Record<FieldEntity, BuiltInFieldDef[]>; config: FieldConfig };

const EMPTY: FieldConfigPayload = {
  fields: { WORK_ORDER: [], ASSET: [], ITEM: [] },
  config: { WORK_ORDER: {}, ASSET: {}, ITEM: {} },
};

let cached: FieldConfigPayload | null = null;
let inflight: Promise<FieldConfigPayload> | null = null;
const listeners = new Set<(payload: FieldConfigPayload) => void>();

export async function fetchFieldConfig(force = false): Promise<FieldConfigPayload> {
  if (cached && !force) return cached;
  if (!inflight || force) {
    inflight = api
      .get<FieldConfigPayload>('/settings/field-config')
      .then((res) => {
        cached = { ...EMPTY, ...res.data };
        listeners.forEach((fn) => fn(cached as FieldConfigPayload));
        return cached;
      })
      .catch(() => cached ?? EMPTY)
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export async function saveFieldConfig(config: FieldConfig): Promise<FieldConfigPayload> {
  const res = await api.put<FieldConfigPayload>('/settings/field-config', { config });
  cached = res.data;
  listeners.forEach((fn) => fn(res.data));
  return res.data;
}

export type FieldHelpers = {
  /** ¿Se muestra el campo? */
  show: (key: string) => boolean;
  /** Etiqueta configurada o la de fábrica (`fallback` si el catálogo aún no carga). */
  label: (key: string, fallback: string) => string;
  /** ¿Es obligatorio? `fallback` = comportamiento de fábrica del formulario. */
  required: (key: string, fallback?: boolean) => boolean;
};

export function fieldHelpers(payload: FieldConfigPayload, entity: FieldEntity): FieldHelpers {
  const config = payload.config[entity] ?? {};
  return {
    show: (key) => !config[key]?.hidden,
    label: (key, fallback) => config[key]?.label || fallback,
    required: (key, fallback = false) => {
      const s = config[key];
      if (s?.hidden) return false;
      return s?.required ?? fallback;
    },
  };
}

/**
 * Etiqueta configurada sin React (PDF, exportaciones). Usa lo que ya está en memoria; llama antes
 * a `fetchFieldConfig()` para asegurar que esté cargado.
 */
export function fieldLabel(entity: FieldEntity, key: string, fallback: string): string {
  return cached?.config[entity]?.[key]?.label?.trim() || fallback;
}

/** Etiquetas configuradas de una entidad (solo las que el administrador renombró). */
export async function configuredLabels(entity: FieldEntity): Promise<Record<string, string>> {
  const payload = await fetchFieldConfig();
  const out: Record<string, string> = {};
  for (const [key, s] of Object.entries(payload.config[entity] ?? {})) {
    if (s?.label?.trim()) out[key] = s.label.trim();
  }
  return out;
}

/** Configuración de campos de una entidad; se actualiza sola al guardarse en Configuración. */
export function useFieldConfig(entity: FieldEntity): FieldHelpers {
  const [payload, setPayload] = useState<FieldConfigPayload>(cached ?? EMPTY);
  useEffect(() => {
    listeners.add(setPayload);
    void fetchFieldConfig();
    return () => {
      listeners.delete(setPayload);
    };
  }, []);
  // Si un administrador cambia la configuración, los formularios abiertos se actualizan.
  useSocketRefresh('refresh_settings', () => {
    void fetchFieldConfig(true);
  });
  return fieldHelpers(payload, entity);
}
