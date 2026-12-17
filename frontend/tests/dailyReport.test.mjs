import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadTs } from './loadTs.mjs';

const { groupByZone, sortByZone, buildWhatsappText } = await loadTs('utils/dailyReport');

test('groupByZone sorts zones alphabetically with «Sin zona» last and keeps the order inside each zone', () => {
  const rows = [
    { id: 1, zone: 'Zona 10' }, { id: 2, zone: null }, { id: 3, zone: 'Zona 2' },
    { id: 4, zone: 'Zona 10' }, { id: 5, zone: 'almacén' }, { id: 6, zone: '  ' },
  ];
  const groups = groupByZone(rows);
  assert.deepEqual(groups.map((g) => g.label), ['almacén', 'Zona 2', 'Zona 10', 'Sin zona']);
  assert.deepEqual(groups[2].rows.map((r) => r.id), [1, 4]);
  assert.deepEqual(groups[3].rows.map((r) => r.id), [2, 6]);
  assert.deepEqual(sortByZone(rows).map((r) => r.id), [5, 3, 1, 4, 2, 6]);
});

test('WhatsApp text lists pending orders under their zone', () => {
  const order = (folio, zone) => ({
    id: String(folio), folio, title: `OT ${folio}`, status: 'PENDIENTE', priority: 'NORMAL', maintenance_type: 'CORRECTIVO',
    machine_stopped: false, hold_reason: null, resolution_notes: null, created_at: '2026-12-17T12:00:00Z', completed_at: null,
    asset: { id: 'a', name: 'Bomba', code: 'EQ-1' }, zone, problem: null, cause: null, remedy: null, technicians: [],
    created_shift: 'DIA', completed_shift: null, response_min: null, work_min: 0, open_days: 0,
  });
  const report = {
    date: '2026-12-17', window: { start: '2026-12-16T13:00:00Z', mid: '2026-12-17T01:00:00Z', end: '2026-12-17T13:00:00Z' },
    shifts: { DIA: '07:00–19:00', NOCHE: '19:00–07:00' }, in_progress: false, generated_at: '2026-12-17T14:00:00Z',
    summary: {
      failures: 0, failures_by_shift: { DIA: 0, NOCHE: 0 }, failures_machine_stopped: 0, failures_still_open: 0,
      completed: 0, completed_by_shift: { DIA: 0, NOCHE: 0 }, completed_by_type: { CORRECTIVO: 0, PREVENTIVO: 0, SERVICIO: 0 },
      downtime_events: 0, downtime_minutes: 0, still_down: 0, pending: 3,
    },
    failures: [], completed: [], downtimes: [], parts: null, note: null,
    pending: [order(1, 'Planta 2'), order(2, null), order(3, 'Planta 1')],
  };
  const text = buildWhatsappText(report);
  const p1 = text.indexOf('📍 Planta 1 (1)');
  const p2 = text.indexOf('📍 Planta 2 (1)');
  const none = text.indexOf('📍 Sin zona (1)');
  assert.ok(p1 > 0 && p2 > p1 && none > p2, text);
  assert.ok(text.indexOf('OT-3') > p1 || text.indexOf('3 ·') > p1);
});
