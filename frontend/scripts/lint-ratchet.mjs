#!/usr/bin/env node
/**
 * Trinquete de lint: el código heredado tiene errores de ESLint (sobre todo `any` y setState en
 * efectos) que se van corrigiendo por módulos. Este script impide que aumenten:
 *
 *   - Compara, por archivo y por regla, los errores actuales con lint-baseline.json.
 *   - Falla si algún archivo tiene MÁS errores de una regla que en la línea base, o si un
 *     archivo nuevo trae errores (el código nuevo debe salir limpio).
 *   - Si bajaron, lo dice y pide actualizar la línea base para que no vuelvan a subir.
 *
 * Uso:  node scripts/lint-ratchet.mjs            (comprobar; lo usa scripts/ci-gate.sh)
 *       node scripts/lint-ratchet.mjs --update   (guardar el estado actual como línea base)
 */
import { ESLint } from 'eslint';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = resolve(ROOT, 'lint-baseline.json');

const eslint = new ESLint({ cwd: ROOT });
const results = await eslint.lintFiles(['.']);

/** { 'src/x.tsx': { 'regla': n } } solo con errores (los avisos no cuentan). */
const current = {};
let total = 0;
for (const r of results) {
  for (const m of r.messages) {
    if (m.severity !== 2) continue;
    const file = relative(ROOT, r.filePath).split('\\').join('/');
    const rule = m.ruleId || 'parse-error';
    current[file] ??= {};
    current[file][rule] = (current[file][rule] || 0) + 1;
    total += 1;
  }
}

const sortObj = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, typeof o[k] === 'object' ? sortObj(o[k]) : o[k]]));

if (process.argv.includes('--update')) {
  writeFileSync(BASELINE, `${JSON.stringify(sortObj(current), null, 2)}\n`);
  console.log(`Línea base guardada: ${total} errores en ${Object.keys(current).length} archivos.`);
  process.exit(0);
}

if (!existsSync(BASELINE)) {
  console.error('Falta lint-baseline.json. Créalo con: node scripts/lint-ratchet.mjs --update');
  process.exit(1);
}
const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));

const worse = [];
let baseTotal = 0;
for (const counts of Object.values(baseline)) for (const n of Object.values(counts)) baseTotal += n;
for (const [file, rules] of Object.entries(current)) {
  for (const [rule, n] of Object.entries(rules)) {
    const allowed = baseline[file]?.[rule] ?? 0;
    if (n > allowed) worse.push(`  ${file}: ${rule} ${allowed} → ${n}`);
  }
}

if (worse.length) {
  console.error('Lint: hay errores nuevos (el código nuevo o tocado no debe agregar errores):');
  console.error(worse.join('\n'));
  console.error('Corrígelos (npx eslint <archivo>). Detalle en docs/calidad-codigo.md.');
  process.exit(1);
}

if (total < baseTotal) {
  console.log(`Lint: ${baseTotal} → ${total} errores. Bien. Actualiza la línea base para fijar la mejora:`);
  console.log('  cd frontend && node scripts/lint-ratchet.mjs --update');
} else {
  console.log(`Lint: sin errores nuevos (${total} heredados en la línea base).`);
}
