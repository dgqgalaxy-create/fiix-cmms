import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadTs } from './loadTs.mjs';

const { translatePattern } = await loadTs('i18n/en-patterns');
const { enApp } = await loadTs('i18n/en-app');

test('las plantillas conservan la parte variable', () => {
  assert.equal(translatePattern('Hace 12 días'), '12 days ago');
  assert.equal(translatePattern('Tienes la v1.140.0.'), 'You have v1.140.0.');
  assert.equal(translatePattern('Hora de planta: 14:05:09'), 'Plant time: 14:05:09');
  assert.equal(
    translatePattern('Hay 7 repuestos descontinuados que coinciden con tu búsqueda.'),
    'There are 7 discontinued parts that match your search.',
  );
});

test('gana la plantilla más específica', () => {
  assert.equal(translatePattern('Eliminar movimiento MOV-12'), 'Delete movement MOV-12');
  assert.equal(translatePattern('Eliminar Bomba 3'), 'Delete Bomba 3');
});

test('los marcadores numéricos no atrapan texto', () => {
  assert.equal(translatePattern('Crear OT'), null, '«{#0} OT» solo acepta números');
  assert.equal(translatePattern('3 OT'), '3 WOs');
});

test('una parte variable que está en el diccionario también se traduce', () => {
  const status = Object.keys(enApp).find((key) => key === 'Finalizada');
  assert.ok(status, 'el diccionario tiene «Finalizada»');
  assert.equal(translatePattern('Estado: Finalizada'), `Status: ${enApp.Finalizada}`);
});

test('sin coincidencia devuelve null', () => {
  assert.equal(translatePattern('Bomba centrífuga'), null);
});

test('el diccionario no tiene claves vacías ni traducciones vacías', () => {
  for (const [key, value] of Object.entries(enApp)) {
    assert.ok(key.trim(), 'clave vacía');
    assert.ok(String(value).trim(), `traducción vacía para «${key}»`);
  }
});

test('el PDF del informe semanal sale en inglés cuando la interfaz está en inglés', async () => {
  const { buildWeeklyReportPdf } = await loadTs('utils/weeklyReportPdf');
  const base = { monday: '2026-09-21', today: '2026-09-24', updatedAt: '2026-09-24T18:00:00Z', now: Date.parse('2026-09-24T18:00:00Z'), orders: [], completed: [] };
  const spanish = buildWeeklyReportPdf(base).output();
  globalThis.document = { documentElement: { lang: 'en' } };
  try {
    const english = buildWeeklyReportPdf(base).output();
    assert.ok(spanish.includes('2026-09-21 al 2026-09-27'));
    assert.ok(english.includes('2026-09-21 to 2026-09-27'), 'encabezado traducido con su plantilla');
    assert.ok(!english.includes('Sin solicitudes levantadas'), 'textos fijos traducidos');
  } finally {
    delete globalThis.document;
  }
});
