import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
const source = readFileSync(new URL('../src/utils/workOrderListExport.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ES2022 } }).outputText;
const X = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

// Miércoles 9 de diciembre de 2026, hora local.
const NOW = new Date(2026, 11, 9, 15, 0, 0);
const fmt = { folio: (f) => `FOL-${String(f).padStart(4, '0')}`, date: (s) => s.slice(0, 10), dateTime: (s) => s.replace('T', ' ').slice(0, 16) };

test('rango de fechas de cada filtro', () => {
  assert.deepEqual(X.dateFilterRange('ALL', {}, NOW), {});
  assert.deepEqual(X.dateFilterRange('TODAY', {}, NOW), { startDate: '2026-12-09', endDate: '2026-12-09' });
  assert.deepEqual(X.dateFilterRange('THIS_WEEK', {}, NOW), { startDate: '2026-12-06', endDate: '2026-12-09' });
  assert.deepEqual(X.dateFilterRange('LAST_WEEK', {}, NOW), { startDate: '2026-11-29', endDate: '2026-12-05' });
  assert.deepEqual(X.dateFilterRange('THIS_MONTH', {}, NOW), { startDate: '2026-12-01', endDate: '2026-12-09' });
  assert.deepEqual(X.dateFilterRange('LAST_MONTH', {}, NOW), { startDate: '2026-11-01', endDate: '2026-11-30' });
  assert.deepEqual(X.dateFilterRange('LAST_MONTH', {}, new Date(2027, 0, 15)), { startDate: '2026-12-01', endDate: '2026-12-31' });
  assert.deepEqual(X.dateFilterRange('CUSTOM', { start: '2026-01-01', end: '' }, NOW), { startDate: '2026-01-01', endDate: undefined });
});

const wo = {
  folio: 47, title: 'Alinear motor', description: '  Vibra "mucho", revisar  ', asset: { name: 'Motor, principal' }, zone: null,
  requester_name: 'Ana', maintenance_type: 'CORRECTIVO', machine_stopped: true, priority: 'URGENTE', status: 'EN_PROCESO',
  created_at: '2026-12-08T10:30:00Z', assigned_technicians: [{ name: 'Ana' }, { name: 'Beto' }],
};

test('CSV: comillas duplicadas, comas dentro de comillas y encabezados', () => {
  const lines = X.workOrdersCsv([wo, { ...wo, description: '', title: 'Solo título', machine_stopped: false }], fmt).split('\n');
  assert.equal(lines[0], 'Folio,Falla,Equipo,Zona,Solicitante,Tipo,Paro maquina,Prioridad,Estado,Fecha Creacion');
  assert.equal(lines[1], 'FOL-0047,"Vibra ""mucho"", revisar","Motor, principal","","Ana",CORRECTIVO,Si,URGENTE,EN_PROCESO,2026-12-08');
  assert.match(lines[2], /^FOL-0047,"Solo título",.*,No,/);
});

test('Excel: técnicos unidos y fecha con hora', () => {
  const [row] = X.workOrdersExcelRows([wo], fmt);
  assert.equal(row.Técnicos, 'Ana, Beto');
  assert.equal(row['Fecha creación'], '2026-12-08 10:30');
  assert.equal(row['Paro máquina'], 'Sí');
  assert.equal(row.Falla, 'Vibra "mucho", revisar');
});

test('Nombres configurados de campos en encabezados (M-4)', () => {
  const labels = { requester: 'Reportó', priority: 'Urgencia', assigned_technicians: 'Cuadrilla' };
  const lines = X.workOrdersCsv([wo], fmt, labels).split('\n');
  assert.equal(lines[0], 'Folio,Falla,Equipo,Zona,Reportó,Tipo,Paro maquina,Urgencia,Estado,Fecha Creacion');
  const [row] = X.workOrdersExcelRows([wo], fmt, labels);
  assert.equal(row.Reportó, 'Ana');
  assert.equal(row.Urgencia, 'URGENTE');
  assert.equal(row.Cuadrilla, 'Ana, Beto');
  assert.equal(row.Solicitante, undefined);
});

test('Un nombre configurado que choca con otra columna no la pisa', () => {
  const [row] = X.workOrdersExcelRows([wo], fmt, { requester: 'Equipo', priority: 'Valor, con coma' });
  assert.equal(row.Equipo, 'Motor, principal');
  assert.equal(row['Equipo (2)'], 'Ana');
  assert.match(X.workOrdersCsv([wo], fmt, { priority: 'Valor, con coma' }).split('\n')[0], /,"Valor, con coma",/);
});
