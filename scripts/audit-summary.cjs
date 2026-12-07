#!/usr/bin/env node
// Lee la salida de «npm audit --json» por stdin y decide si bloquea el despliegue.
// Uso: npm audit --omit=dev --json | node scripts/audit-summary.cjs critical
// Sale con 1 solo si hay vulnerabilidades del nivel indicado o mayor; si npm no pudo
// consultar el registro (sin red), avisa y sale con 0 para no bloquear por eso.
const LEVELS = ['info', 'low', 'moderate', 'high', 'critical'];
const threshold = process.argv[2] || 'critical';
const minIndex = Math.max(0, LEVELS.indexOf(threshold));

let raw = '';
process.stdin.on('data', (chunk) => (raw += chunk));
process.stdin.on('end', () => {
  let report;
  try {
    report = JSON.parse(raw || '{}');
  } catch {
    console.log('AVISO: no se pudo leer la respuesta de npm audit; no se bloquea.');
    process.exit(0);
  }
  if (report.error) {
    const msg = report.error.summary || report.error.code || 'error desconocido';
    console.log(`AVISO: npm audit no se pudo consultar (${msg}); no se bloquea.`);
    process.exit(0);
  }
  const counts = (report.metadata && report.metadata.vulnerabilities) || {};
  const summary = LEVELS.slice()
    .reverse()
    .filter((level) => counts[level])
    .map((level) => `${counts[level]} ${level}`)
    .join(', ');
  const blocking = LEVELS.slice(minIndex).reduce((sum, level) => sum + (counts[level] || 0), 0);
  if (blocking > 0) {
    const names = Object.entries(report.vulnerabilities || {})
      .filter(([, v]) => LEVELS.indexOf(v.severity) >= minIndex)
      .map(([name, v]) => `${name} (${v.severity})`)
      .slice(0, 15);
    console.log(`Vulnerabilidades: ${summary}. Bloqueantes: ${names.join(', ')}`);
    process.exit(1);
  }
  console.log(summary ? `sin bloqueantes (${summary})` : 'sin vulnerabilidades conocidas');
});
