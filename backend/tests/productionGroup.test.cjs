const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseProductionGroup } = require('../src/utils/productionGroup');

test('grupos válidos de la hoja', () => {
  for (const [raw, want] of [
    ['GRUPO A', 'A'], ['GRUPO B', 'B'], ['GRUPO C', 'C'], ['GRUPO D', 'D'],
    ['grupo a', 'A'], ['  Grupo   c ', 'C'], ['GPO. B', 'B'], ['G-D', 'D'], ['A', 'A'], ['d', 'D'],
  ]) assert.equal(parseProductionGroup(raw), want, raw);
});

test('«N/A» y similares son sin grupo (antes contaban como grupo A)', () => {
  for (const raw of ['N/A', 'n/a', 'NA', 'N.A.', 'SIN GRUPO', 'NINGUNO', 'ADMINISTRACIÓN', '', '   ', null, undefined]) {
    assert.equal(parseProductionGroup(raw), 'NA', String(raw));
  }
});
