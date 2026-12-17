const assert = require('node:assert/strict');
const { test } = require('node:test');
const { granularityFor, bucketKey, stats } = require('../src/controllers/ordersOverviewController');

test('agrupación según la duración del periodo', () => {
  assert.equal(granularityFor(30), 'day');
  assert.equal(granularityFor(62), 'day');
  assert.equal(granularityFor(90), 'week');
  assert.equal(granularityFor(365), 'month');
});

test('llave de semana (lunes) y de mes', () => {
  assert.equal(bucketKey('2026-12-17', 'week'), '2026-12-14'); // jueves → lunes 14
  assert.equal(bucketKey('2026-12-14', 'week'), '2026-12-14');
  assert.equal(bucketKey('2026-12-20', 'week'), '2026-12-14'); // domingo
  assert.equal(bucketKey('2026-12-17', 'month'), '2026-12-01');
  assert.equal(bucketKey('2026-12-17', 'day'), '2026-12-17');
});

test('promedio y mediana', () => {
  assert.deepEqual(stats([]), { count: 0, avg: null, median: null });
  assert.deepEqual(stats([10, 20, 60]), { count: 3, avg: 30, median: 20 });
  assert.deepEqual(stats([10, 20, 30, 40]), { count: 4, avg: 25, median: 25 });
  assert.deepEqual(stats([5, -1, NaN]), { count: 1, avg: 5, median: 5 });
});
