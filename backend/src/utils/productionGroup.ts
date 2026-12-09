/**
 * Convierte el texto de la columna «Grupo:» de Sheets/AppSheet en el grupo de producción.
 *
 * Acepta «GRUPO A», «Grupo b», «GPO. C», «G-D» o solo la letra. Todo lo demás
 * («N/A», «NA», vacío, «SIN GRUPO»…) es sin grupo. Antes se buscaba la letra dentro
 * del texto y «N/A» contaba como grupo A.
 */
export type ProductionGroupCode = 'A' | 'B' | 'C' | 'D' | 'NA';

export function parseProductionGroup(raw: string | null | undefined): ProductionGroupCode {
  const text = String(raw ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toUpperCase();
  const match = text.match(/^(?:GRUPO|GPO\.?|G)?\s*-?\s*([ABCD])$/);
  return match ? (match[1] as ProductionGroupCode) : 'NA';
}
