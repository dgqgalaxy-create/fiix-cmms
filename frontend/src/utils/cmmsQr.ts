/**
 * Interpreta códigos QR del CMMS: `MANVIK-ASSET:…`, `MANVIK-ITEM:…`, `MANVIK-LOCATION:…`.
 * Las etiquetas ya impresas con prefijos de marcas anteriores (p. ej. `GTZ-ITEM:…`) se siguen
 * leyendo: se acepta cualquier prefijo de letras antes de -ASSET/-ITEM/-LOCATION.
 */

export type CmmsQrKind = 'asset' | 'item' | 'location' | 'unknown';

export interface ParsedCmmsQr {
  kind: CmmsQrKind;
  /** UUID o código interno (p. ej. E2-0, MTTO-…). */
  id: string;
  raw: string;
}

/** Prefijos que se imprimen en etiquetas nuevas. */
export const QR_PREFIX = {
  asset: 'MANVIK-ASSET:',
  item: 'MANVIK-ITEM:',
  location: 'MANVIK-LOCATION:',
} as const;

export const formatAssetQr = (id: string) => `${QR_PREFIX.asset}${id}`;
export const formatItemQr = (id: string) => `${QR_PREFIX.item}${id}`;
export const formatLocationQr = (id: string) => `${QR_PREFIX.location}${id}`;

/** `<MARCA>-ASSET:` / `<MARCA>-ITEM:` / `<MARCA>-LOCATION:` con cualquier marca de letras. */
export const QR_PREFIX_PATTERN = /^[A-Z]{2,12}-(ASSET|ITEM|LOCATION):/i;

const KIND_BY_WORD: Record<string, CmmsQrKind> = { ASSET: 'asset', ITEM: 'item', LOCATION: 'location' };

export const parseCmmsQr = (rawInput: string): ParsedCmmsQr => {
  const raw = (rawInput || '').trim();
  if (!raw) return { kind: 'unknown', id: '', raw };

  const m = raw.match(QR_PREFIX_PATTERN);
  if (m) {
    return { kind: KIND_BY_WORD[m[1].toUpperCase()], id: raw.slice(m[0].length).trim(), raw };
  }

  // Códigos sin prefijo (etiquetas antiguas o lectura parcial): se resuelven en la página destino.
  return { kind: 'unknown', id: raw, raw };
};
