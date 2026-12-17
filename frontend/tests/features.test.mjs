import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadTs } from './loadTs.mjs';

const { moduleForPath, isFeatureEnabled, MODULE_FEATURES } = await loadTs('api/features');

test('cada ruta pertenece al módulo correcto, incluidas las subpáginas', () => {
  assert.equal(moduleForPath('/contractors')?.key, 'contractors');
  assert.equal(moduleForPath('/inventory/compliance')?.key, 'inventory');
  assert.equal(moduleForPath('/stats/kpis')?.key, 'stats');
  assert.equal(moduleForPath('/checklists/abc')?.key, 'checklists');
  // Rutas que solo empiezan igual no se confunden con el módulo.
  assert.equal(moduleForPath('/requests-history'), null);
  assert.equal(moduleForPath('/dashboard'), null);
});

test('un módulo apagado deja de estar habilitado; sin registro sigue activo', () => {
  assert.equal(isFeatureEnabled({ contractors: false }, '/contractors'), false);
  assert.equal(isFeatureEnabled({}, '/contractors'), true);
  // Kits depende de Inventario: se apaga con él.
  assert.equal(isFeatureEnabled({ inventory: false }, '/kits'), false);
  assert.equal(isFeatureEnabled({ kits: false }, '/inventory'), true);
  assert.ok(MODULE_FEATURES.some((module) => module.key === 'contractors'));
});
