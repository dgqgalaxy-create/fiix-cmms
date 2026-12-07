const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  MAX_ASSET_DEPTH,
  buildParentMap,
  buildChildrenMap,
  ancestorsOf,
  descendantsOf,
  subtreeHeight,
  validateParentChange,
  parseParentInput,
} = require('../src/utils/assetHierarchy');

// Línea: prensa → (motor → rodamiento), (bomba); compresor suelto.
const nodes = [
  { id: 'prensa', parent_id: null },
  { id: 'motor', parent_id: 'prensa' },
  { id: 'rodamiento', parent_id: 'motor' },
  { id: 'bomba', parent_id: 'prensa' },
  { id: 'compresor', parent_id: null },
];

test('ancestros y descendientes', () => {
  assert.deepEqual(ancestorsOf('rodamiento', buildParentMap(nodes)), ['motor', 'prensa']);
  assert.deepEqual(ancestorsOf('prensa', buildParentMap(nodes)), []);
  assert.deepEqual(descendantsOf('prensa', buildChildrenMap(nodes)).sort(), ['bomba', 'motor', 'rodamiento']);
  assert.deepEqual(descendantsOf('compresor', buildChildrenMap(nodes)), []);
  assert.equal(subtreeHeight('prensa', buildChildrenMap(nodes)), 3);
  assert.equal(subtreeHeight('bomba', buildChildrenMap(nodes)), 1);
});

test('datos cíclicos existentes no cuelgan el cálculo', () => {
  const loop = [
    { id: 'a', parent_id: 'b' },
    { id: 'b', parent_id: 'a' },
  ];
  assert.deepEqual(ancestorsOf('a', buildParentMap(loop)), ['b']);
  assert.deepEqual(descendantsOf('a', buildChildrenMap(loop)), ['b']);
});

test('no permite ciclos ni pertenecer a sí mismo', () => {
  assert.equal(validateParentChange('prensa', 'prensa', nodes).ok, false);
  const cycle = validateParentChange('prensa', 'rodamiento', nodes);
  assert.equal(cycle.ok, false);
  assert.match(cycle.error, /ciclo/);
  assert.equal(validateParentChange('motor', 'compresor', nodes).ok, true);
  assert.equal(validateParentChange('motor', null, nodes).ok, true);
  assert.equal(validateParentChange('motor', 'no-existe', nodes).ok, false);
  // Alta de un activo nuevo bajo el rodamiento (nivel 4).
  assert.equal(validateParentChange(null, 'rodamiento', nodes).ok, true);
});

test('respeta la profundidad máxima contando el subárbol que se mueve', () => {
  const chain = [];
  for (let i = 1; i <= MAX_ASSET_DEPTH; i += 1) chain.push({ id: `n${i}`, parent_id: i === 1 ? null : `n${i - 1}` });
  chain.push({ id: 'x', parent_id: null }, { id: 'x-hijo', parent_id: 'x' });
  // Un activo nuevo bajo el último nivel pasaría del máximo.
  assert.equal(validateParentChange(null, `n${MAX_ASSET_DEPTH}`, chain).ok, false);
  assert.equal(validateParentChange(null, `n${MAX_ASSET_DEPTH - 1}`, chain).ok, true);
  // Mover «x» (2 niveles) bajo n4 da 6 niveles → no; bajo n3 da 5 → sí.
  assert.equal(validateParentChange('x', 'n4', chain).ok, false);
  assert.equal(validateParentChange('x', 'n3', chain).ok, true);
});

test('normaliza el campo del formulario', () => {
  assert.equal(parseParentInput(undefined), undefined);
  assert.equal(parseParentInput(''), null);
  assert.equal(parseParentInput('null'), null);
  assert.equal(parseParentInput(null), null);
  assert.equal(parseParentInput(' abc '), 'abc');
});
