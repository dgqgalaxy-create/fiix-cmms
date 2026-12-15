import { Request, Response } from 'express';
import prisma from '../config/prisma';
import { DEFAULT_SLA_POLICY, mergeSlaPolicy } from '../services/SlaService';
import { emitRefresh } from '../utils/socket';
import { invalidateImportTimeoutCache } from '../utils/importCancel';
import { clearFeatureCache } from '../utils/features';
import { mergePortalConfig } from '../utils/portalConfig';
import { BUILT_IN_FIELDS, clearFieldConfigCache, getFieldConfig, sanitizeFieldConfig } from '../utils/fieldConfig';

export const getSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    let settings = await prisma.systemSettings.findFirst();
    if (!settings) {
      settings = await prisma.systemSettings.create({
        data: {
          email_enabled: false,
          sla_enabled: true,
          sla_policy: DEFAULT_SLA_POLICY,
        },
      });
    }
    res.json({
      ...settings,
      sla_policy: mergeSlaPolicy(settings.sla_policy),
      portal_config: mergePortalConfig(settings.portal_config),
    });
  } catch (error) {
    console.error('Error fetching settings:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
};

export const updateSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email_enabled, sla_enabled, sla_policy, checklist_column_count, technician_mobile_ui, features, portal_config, time_zone, date_format, time_format, language, import_timeout_min } = req.body;
    // Preferencias de fecha y hora (validadas contra catálogos cerrados).
    const ALLOWED_DATE_FORMATS = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'];
    const ALLOWED_TIME_FORMATS = ['12', '24'];
    const nextTimeZone = typeof time_zone === 'string' && time_zone.trim() ? time_zone.trim() : undefined;
    if (nextTimeZone) {
      try {
        new Intl.DateTimeFormat('es-MX', { timeZone: nextTimeZone });
      } catch {
        res.status(400).json({ error: 'La zona horaria no es válida.' });
        return;
      }
    }
    const nextDateFormat = ALLOWED_DATE_FORMATS.includes(String(date_format))
      ? String(date_format)
      : undefined;
    const nextTimeFormat = ALLOWED_TIME_FORMATS.includes(String(time_format))
      ? String(time_format)
      : undefined;
    const nextLanguage = ['es', 'en'].includes(String(language)) ? String(language) : undefined;
    let settings = await prisma.systemSettings.findFirst();

    const nextPolicy =
      sla_policy !== undefined ? mergeSlaPolicy(sla_policy) : undefined;

    const nextColumnCount =
      checklist_column_count !== undefined
        ? Math.min(12, Math.max(1, Math.round(Number(checklist_column_count))))
        : undefined;

    const nextImportTimeout =
      import_timeout_min !== undefined && Number.isFinite(Number(import_timeout_min))
        ? Math.min(1440, Math.max(1, Math.round(Number(import_timeout_min))))
        : undefined;

    if (!settings) {
      settings = await prisma.systemSettings.create({
        data: {
          email_enabled: email_enabled ?? false,
          sla_enabled: sla_enabled ?? true,
          sla_policy: nextPolicy ?? DEFAULT_SLA_POLICY,
          technician_mobile_ui: technician_mobile_ui ?? true,
          ...(features && typeof features === 'object' ? { features } : {}),
          ...(portal_config && typeof portal_config === 'object' ? { portal_config: mergePortalConfig(portal_config) as unknown as object } : {}),
          ...(nextTimeZone ? { time_zone: nextTimeZone } : {}),
          ...(nextDateFormat ? { date_format: nextDateFormat } : {}),
          ...(nextTimeFormat ? { time_format: nextTimeFormat } : {}),
          ...(nextLanguage ? { language: nextLanguage } : {}),
          ...(nextColumnCount !== undefined ? { checklist_column_count: nextColumnCount } : {}),
          ...(nextImportTimeout !== undefined ? { import_timeout_min: nextImportTimeout } : {}),
        },
      });
    } else {
      settings = await prisma.systemSettings.update({
        where: { id: settings.id },
        data: {
          email_enabled: email_enabled ?? settings.email_enabled,
          sla_enabled: sla_enabled ?? settings.sla_enabled,
          ...(typeof req.body.inventory_show_discontinued === 'boolean'
            ? { inventory_show_discontinued: req.body.inventory_show_discontinued }
            : {}),
          ...(technician_mobile_ui !== undefined ? { technician_mobile_ui: Boolean(technician_mobile_ui) } : {}),
          ...(nextPolicy ? { sla_policy: nextPolicy } : {}),
          ...(features && typeof features === 'object' ? { features } : {}),
          ...(portal_config && typeof portal_config === 'object' ? { portal_config: mergePortalConfig(portal_config) as unknown as object } : {}),
          ...(nextTimeZone ? { time_zone: nextTimeZone } : {}),
          ...(nextDateFormat ? { date_format: nextDateFormat } : {}),
          ...(nextTimeFormat ? { time_format: nextTimeFormat } : {}),
          ...(nextLanguage ? { language: nextLanguage } : {}),
          ...(nextColumnCount !== undefined ? { checklist_column_count: nextColumnCount } : {}),
          ...(nextImportTimeout !== undefined ? { import_timeout_min: nextImportTimeout } : {}),
        },
      });
    }
    clearFeatureCache();
    if (nextImportTimeout !== undefined) invalidateImportTimeoutCache();
    emitRefresh('refresh_settings');
    // Si cambió sla_enabled, refrescar listados de OT en las pestañas abiertas
    // (los badges «En riesgo / Vencido» aparecen o desaparecen al instante).
    if (sla_enabled !== undefined) {
      emitRefresh('refresh_work_orders');
    }
    res.json({
      ...settings,
      sla_policy: mergeSlaPolicy(settings.sla_policy),
      portal_config: mergePortalConfig(settings.portal_config),
    });
  } catch (error) {
    console.error('Error updating settings:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
};

export const getUoms = async (req: Request, res: Response) => {
  try {
    const uoms = await prisma.unitOfMeasure.findMany({
      orderBy: { name: 'asc' }
    });
    res.json(uoms);
  } catch (error) {
    res.status(500).json({ error: 'Internal Server Error' });
  }
};

export const createUom = async (req: Request, res: Response) => {
  try {
    const { name, default_qty_mode } = req.body;
    if (!name || typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'El nombre es obligatorio' });
      return;
    }
    const mode =
      default_qty_mode === 'DECIMAL' || default_qty_mode === 'INTEGER'
        ? default_qty_mode
        : 'INTEGER';
    const uom = await prisma.unitOfMeasure.create({
      data: {
        name: name.trim().toUpperCase(),
        default_qty_mode: mode,
      },
    });
    clearFeatureCache();
    emitRefresh('refresh_settings');
    emitRefresh('refresh_inventory');
    res.json(uom);
  } catch (error: any) {
    if (error?.code === 'P2002') {
      res.status(400).json({ error: 'Esa unidad de medida ya existe' });
      return;
    }
    res.status(500).json({ error: 'Internal Server Error' });
  }
};

export const deleteUom = async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    await prisma.unitOfMeasure.delete({ where: { id } });
    clearFeatureCache();
    emitRefresh('refresh_settings');
    emitRefresh('refresh_inventory');
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Internal Server Error' });
  }
};

export const updateUom = async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const { name, default_qty_mode } = req.body;
    const data: { name?: string; default_qty_mode?: 'INTEGER' | 'DECIMAL' } = {};

    if (typeof name === 'string' && name.trim()) {
      data.name = name.trim().toUpperCase();
    }
    if (default_qty_mode === 'DECIMAL' || default_qty_mode === 'INTEGER') {
      data.default_qty_mode = default_qty_mode;
    }
    if (Object.keys(data).length === 0) {
      res.status(400).json({ error: 'Nada que actualizar' });
      return;
    }

    const uom = await prisma.unitOfMeasure.update({
      where: { id },
      data,
    });
    clearFeatureCache();
    emitRefresh('refresh_settings');
    emitRefresh('refresh_inventory');
    res.json(uom);
  } catch (error: any) {
    if (error?.code === 'P2002') {
      res.status(400).json({ error: 'Esa unidad de medida ya existe' });
      return;
    }
    if (error?.code === 'P2025') {
      res.status(404).json({ error: 'Unidad no encontrada' });
      return;
    }
    res.status(500).json({ error: 'Internal Server Error' });
  }
};

/**
 * GET /api/settings/features — módulos activos para cualquier usuario.
 * Se usa en el menú lateral para ocultar los módulos deshabilitados.
 */
export const getFeatures = async (_req: Request, res: Response): Promise<void> => {
  try {
    const settings = await prisma.systemSettings.findFirst();
    res.json((settings?.features as Record<string, boolean>) ?? {});
  } catch (error) {
    console.error('Error obteniendo características:', error);
    res.status(500).json({ error: 'No se pudieron obtener las características' });
  }
};
/**
 * GET /api/settings/preferences — zona horaria y formatos de fecha/hora.
 * Disponible para cualquier usuario autenticado (lo usa el frontend para
 * formatear fechas y horas en toda la aplicación).
 */
export const getDateTimePreferences = async (req: Request, res: Response): Promise<void> => {
  try {
    const settings = await prisma.systemSettings.findFirst({
      select: { time_zone: true, date_format: true, time_format: true, language: true, inventory_show_discontinued: true },
    });
    // Cada usuario puede elegir su idioma; si no eligió, sigue el del sistema.
    const userId = (req as any).user?.userId as string | undefined;
    const me = userId
      ? await prisma.user.findUnique({ where: { id: userId }, select: { preferences: true } })
      : null;
    const own = (me?.preferences as Record<string, unknown> | null)?.language;
    const userLanguage = own === 'es' || own === 'en' ? own : null;
    const systemLanguage = settings?.language ?? 'es';
    res.json({
      inventory_show_discontinued: settings?.inventory_show_discontinued ?? false,
      time_zone: settings?.time_zone ?? 'America/Mexico_City',
      date_format: settings?.date_format ?? 'DD/MM/YYYY',
      time_format: settings?.time_format ?? '24',
      language: userLanguage ?? systemLanguage,
      system_language: systemLanguage,
      user_language: userLanguage,
    });
  } catch (error) {
    console.error('Error obteniendo preferencias de fecha:', error);
    res.status(500).json({ error: 'No se pudieron obtener las preferencias' });
  }
};
/** GET /api/public/language — idioma del sistema (sin autenticación). */
export const getPublicLanguage = async (_req: Request, res: Response): Promise<void> => {
  try {
    const settings = await prisma.systemSettings.findFirst({ select: { language: true } });
    res.json({ language: settings?.language ?? 'es' });
  } catch (error) {
    console.error('Error obteniendo el idioma:', error);
    res.status(500).json({ error: 'No se pudo obtener el idioma' });
  }
};
/**
 * GET /api/settings/field-config — campos propios de Manvik ocultos, renombrados u obligatorios.
 * Cualquier usuario autenticado (los formularios lo necesitan); incluye el catálogo de campos.
 */
export const getFieldConfigHandler = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ fields: BUILT_IN_FIELDS, config: await getFieldConfig(true) });
  } catch (error) {
    console.error('Error obteniendo configuración de campos:', error);
    res.status(500).json({ error: 'No se pudo obtener la configuración de campos' });
  }
};

/** PUT /api/settings/field-config — guarda la configuración completa (solo Administrador). */
export const updateFieldConfigHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    const config = sanitizeFieldConfig(req.body?.config);
    const existing = await prisma.systemSettings.findFirst({ select: { id: true } });
    if (existing) {
      await prisma.systemSettings.update({ where: { id: existing.id }, data: { field_config: config } });
    } else {
      await prisma.systemSettings.create({
        data: { email_enabled: false, sla_enabled: true, sla_policy: DEFAULT_SLA_POLICY, field_config: config },
      });
    }
    clearFieldConfigCache();
    emitRefresh('refresh_settings');
    res.json({ fields: BUILT_IN_FIELDS, config });
  } catch (error) {
    console.error('Error guardando configuración de campos:', error);
    res.status(500).json({ error: 'No se pudo guardar la configuración de campos' });
  }
};

/**
 * M-5: botón de Compras hacia el sistema externo de la empresa (ERP, portal de compras).
 * Lectura: cualquier usuario autenticado (Compras lo muestra). Escritura: Administrador.
 */
const MAX_PURCHASE_LINK_URL = 300;
const MAX_PURCHASE_LINK_LABEL = 40;
export const DEFAULT_PURCHASE_LINK_LABEL = 'Sistema de compras';

export function sanitizePurchaseLink(rawUrl: unknown, rawLabel: unknown): { url: string | null; label: string | null } | { error: string } {
  const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  const label = typeof rawLabel === 'string' ? rawLabel.replace(/\s+/g, ' ').trim() : '';
  if (!url) return { url: null, label: null };
  if (url.length > MAX_PURCHASE_LINK_URL) return { error: `El enlace admite hasta ${MAX_PURCHASE_LINK_URL} caracteres.` };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { error: 'El enlace no es válido. Escríbelo completo, por ejemplo https://compras.miempresa.com' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: 'El enlace debe empezar con http:// o https://' };
  }
  if (label.length > MAX_PURCHASE_LINK_LABEL) return { error: `El texto del botón admite hasta ${MAX_PURCHASE_LINK_LABEL} caracteres.` };
  return { url, label: label || null };
}

const purchaseLinkPayload = (s: { purchase_link_url: string | null; purchase_link_label: string | null } | null) => ({
  url: s?.purchase_link_url || null,
  label: s?.purchase_link_url ? s.purchase_link_label || DEFAULT_PURCHASE_LINK_LABEL : null,
});

export const getPurchaseLink = async (_req: Request, res: Response): Promise<void> => {
  try {
    const s = await prisma.systemSettings.findFirst({ select: { purchase_link_url: true, purchase_link_label: true } });
    res.json(purchaseLinkPayload(s));
  } catch (error) {
    console.error('Error reading purchase link:', error);
    res.status(500).json({ error: 'No se pudo leer el enlace de compras.' });
  }
};

export const updatePurchaseLink = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = sanitizePurchaseLink(req.body?.url, req.body?.label);
    if ('error' in result) {
      res.status(400).json({ error: result.error });
      return;
    }
    const existing = await prisma.systemSettings.findFirst({ select: { id: true } });
    const data = { purchase_link_url: result.url, purchase_link_label: result.label };
    const saved = existing
      ? await prisma.systemSettings.update({ where: { id: existing.id }, data, select: { purchase_link_url: true, purchase_link_label: true } })
      : await prisma.systemSettings.create({ data, select: { purchase_link_url: true, purchase_link_label: true } });
    res.json(purchaseLinkPayload(saved));
  } catch (error) {
    console.error('Error saving purchase link:', error);
    res.status(500).json({ error: 'No se pudo guardar el enlace de compras.' });
  }
};
