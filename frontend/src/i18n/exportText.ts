/**
 * Traducción de lo que la app genera fuera de la pantalla: PDF (jsPDF) y Excel.
 *
 * El traductor del DOM no los alcanza, así que aquí se pasa cada texto por el mismo
 * diccionario cuando la interfaz está en inglés. En español no se toca nada.
 */
import type { jsPDF } from 'jspdf';
import { translateText } from './domTranslate';
import { uiLanguage } from './locale';

export const isEnglish = () => uiLanguage() === 'en';

/** Texto suelto (título, nombre de hoja, encabezado). */
export function tx(value: string): string {
  return isEnglish() ? translateText(value) : value;
}

type TextArg = string | string[];
const translateArg = (value: TextArg): TextArg =>
  Array.isArray(value) ? value.map((line) => translateText(line)) : translateText(value);

/**
 * Hace que `doc.text` y `doc.splitTextToSize` traduzcan lo que reciben. Se traduce antes
 * de partir en líneas: una frase partida ya no coincidiría con el diccionario.
 */
export function localizePdf<T extends jsPDF>(doc: T): T {
  if (!isEnglish()) return doc;
  const originalText = doc.text.bind(doc) as (...args: unknown[]) => T;
  const originalSplit = doc.splitTextToSize.bind(doc) as (...args: unknown[]) => string[];
  (doc as unknown as { text: (...args: unknown[]) => T }).text = (value: unknown, ...rest: unknown[]) =>
    originalText(typeof value === 'string' || Array.isArray(value) ? translateArg(value as TextArg) : value, ...rest);
  (doc as unknown as { splitTextToSize: (...args: unknown[]) => string[] }).splitTextToSize = (value: unknown, ...rest: unknown[]) =>
    originalSplit(typeof value === 'string' ? translateText(value) : value, ...rest);
  return doc;
}

/** Filas para Excel: traduce encabezados (claves) y valores de texto. */
export function localizeRows<T extends Record<string, unknown>>(rows: T[]): Record<string, unknown>[] {
  if (!isEnglish()) return rows;
  return rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      out[translateText(key)] = typeof value === 'string' ? translateText(value) : value;
    }
    return out;
  });
}
