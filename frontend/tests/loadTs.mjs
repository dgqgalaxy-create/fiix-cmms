/**
 * Carga un módulo .ts de src/ para las pruebas: lo transpila y resuelve sus importaciones
 * relativas (también de otras carpetas, como ../i18n) y los paquetes de node_modules.
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const cache = new Map();

export function moduleUrl(url) {
  if (cache.has(url.href)) return cache.get(url.href);
  let code = ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  code = code.replace(/(from |import\()'([^']+)'/g, (whole, prefix, spec) => {
    if (spec.startsWith('.')) return `${prefix}'${moduleUrl(new URL(`${spec}.ts`, url))}'`;
    return `${prefix}'${import.meta.resolve(spec)}'`;
  });
  const dataUrl = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
  cache.set(url.href, dataUrl);
  return dataUrl;
}

/** `loadTs('utils/weeklyReport')` → el módulo ya importado. */
export const loadTs = (path) => import(moduleUrl(new URL(`../src/${path}.ts`, import.meta.url)));
