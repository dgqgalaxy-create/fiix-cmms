const assert = require('node:assert/strict');
const { test } = require('node:test');
const prisma = require('../src/config/prisma').default;
const {
  buildInventoryComplianceReport,
  classifyCompliance,
  DEFAULT_COMPLIANCE_RULES,
} = require('../src/services/inventoryComplianceService');
const { getInventoryCompliance, resolveCompliancePeriod } = require('../src/controllers/inventoryComplianceController');

const FROM = new Date('2026-11-01T00:00:00Z');
const TO = new Date('2026-11-30T23:59:59Z');
const EMPTY_ROSTER = { patterns: [], exceptions: [], shifts: [] };

let seq = 0;
const order = (techs, consumers = [], extra = {}) => ({
  id: `wo-${++seq}`,
  folio: seq,
  title: `OT ${seq}`,
  completed_at: new Date('2026-11-10T15:00:00Z'),
  maintenance_type: 'CORRECTIVO',
  asset_name: 'Compresor',
  technician_ids: techs,
  consumer_ids: consumers,
  ...extra,
});
const out = (user, extra = {}) => ({
  id: `tx-${++seq}`,
  user_id: user,
  amount: -2,
  unit_cost: 50,
  reason: 'Consumo',
  created_at: new Date('2026-11-10T15:00:00Z'),
  imported: false,
  item_code: 'MTTO-0001',
  item_name: 'Rodamiento',
  work_order_id: null,
  work_order_folio: null,
  work_order_technician_ids: [],
  ...extra,
});
const build = (overrides) =>
  buildInventoryComplianceReport({
    from: FROM,
    to: TO,
    people: [],
    orders: [],
    movements: [],
    lastActivity: {},
    users: [],
    roster: EMPTY_ROSTER,
    hoursByCode: {},
    shiftEndByCode: {},
    ...overrides,
  });
const rowOf = (report, id) => report.rows.find((row) => row.user_id === id);

test('rojo: cerró varias OT y no registró ninguna salida; verde: registra como el equipo', () => {
  const people = [
    { id: 'ana', name: 'Ana', role: 'TECNICO' },
    { id: 'beto', name: 'Beto', role: 'TECNICO' },
  ];
  const orders = [
    ...Array.from({ length: 4 }, () => order(['ana'], ['ana'])),
    ...Array.from({ length: 4 }, () => order(['beto'])),
  ];
  const report = build({ people, orders, movements: [out('ana'), out('ana')] });

  assert.equal(report.summary.team_coverage_pct, 50);
  const ana = rowOf(report, 'ana');
  const beto = rowOf(report, 'beto');
  assert.equal(ana.status, 'green');
  assert.equal(ana.coverage_pct, 100);
  assert.equal(beto.status, 'red');
  assert.equal(beto.orders_without_outs, 4);
  assert.equal(beto.missing_orders.length, 4);
  assert.match(beto.status_reason, /4 OT cerradas y ninguna con salida/);
  // Los rojos van primero.
  assert.equal(report.rows[0].user_id, 'beto');
});

test('ámbar y rojo relativos a la cobertura del equipo', () => {
  const rules = DEFAULT_COMPLIANCE_RULES;
  const base = { orders_closed: 10, outs: 3, outs_without_order: 0, days_worked: 20, days_absent: 0, absences: {} };
  // Equipo 60 %: 30 % es la mitad → rojo (< 0.5); 42 % es 0.7 → ámbar; 54 % es 0.9 → verde.
  assert.equal(classifyCompliance({ ...base, orders_with_outs: 2, orders_without_outs: 8, coverage_pct: 20 }, 60, rules).status, 'red');
  assert.equal(classifyCompliance({ ...base, orders_with_outs: 4, orders_without_outs: 6, coverage_pct: 42 }, 60, rules).status, 'amber');
  assert.equal(classifyCompliance({ ...base, orders_with_outs: 5, orders_without_outs: 5, coverage_pct: 54 }, 60, rules).status, 'green');
});

test('muestra pequeña: 1-2 OT sin salida es ámbar, no rojo', () => {
  const report = build({
    people: [{ id: 'caro', name: 'Caro', role: 'TECNICO' }],
    orders: [order(['caro']), order(['caro'])],
  });
  const caro = rowOf(report, 'caro');
  assert.equal(caro.status, 'amber');
  assert.equal(caro.small_sample, true);
});

test('vacaciones del roster: ausente en gris, no rojo; sin actividad = gris', () => {
  const exceptions = [];
  for (let day = 1; day <= 30; day += 1) {
    exceptions.push({ user_id: 'dani', date: new Date(Date.UTC(2026, 10, day)), exception_type: 'VACACIONES' });
  }
  const report = build({
    people: [
      { id: 'dani', name: 'Dani', role: 'TECNICO' },
      { id: 'eli', name: 'Eli', role: 'TECNICO' },
    ],
    roster: { patterns: [], exceptions, shifts: [] },
  });
  const dani = rowOf(report, 'dani');
  assert.equal(dani.status, 'absent');
  assert.equal(dani.days_absent, 30);
  assert.equal(dani.absences.V, 30);
  assert.match(dani.status_reason, /vacaciones 30 días/);
  assert.equal(rowOf(report, 'eli').status, 'idle');
  assert.equal(report.summary.absent, 1);
});

test('días trabajados salen del patrón del roster (4x4 fijo)', () => {
  const report = build({
    people: [{ id: 'fer', name: 'Fer', role: 'TECNICO' }],
    roster: {
      // Horarios guarda la fecha a mediodía de planta (18:00 UTC): el primer día debe contar.
      patterns: [{ user_id: 'fer', pattern_type: '4X4_FIJO', start_date: new Date('2026-11-01T18:00:00Z'), end_date: null }],
      exceptions: [],
      shifts: [],
    },
  });
  const fer = rowOf(report, 'fer');
  // 30 días de ciclo 4 trabajo / 4 descanso → 16 días trabajados.
  assert.equal(fer.days_worked, 16);
  assert.equal(fer.has_schedule, true);
});

test('si el supervisor capturó la salida, la OT del técnico cuenta como registrada', () => {
  const people = [
    { id: 'gabo', name: 'Gabo', role: 'TECNICO' },
    { id: 'sup', name: 'Supervisor', role: 'GESTIONADOR' },
  ];
  const orders = Array.from({ length: 3 }, () => order(['gabo'], ['sup']));
  const movements = orders.map((wo) =>
    out('sup', { work_order_id: wo.id, work_order_folio: wo.folio, work_order_technician_ids: ['gabo'] })
  );
  const report = build({ people, orders, movements });
  const gabo = rowOf(report, 'gabo');
  const sup = rowOf(report, 'sup');
  assert.equal(gabo.coverage_pct, 100);
  assert.equal(gabo.status, 'green');
  assert.equal(gabo.outs, 0);
  assert.equal(gabo.orders_covered_by_others, 3);
  assert.equal(sup.outs_for_others, 3);
  assert.equal(sup.outs_value, 300);
});

test('salidas sin OT ligada se reportan y no cubren OT', () => {
  const report = build({
    people: [{ id: 'hugo', name: 'Hugo', role: 'TECNICO' }],
    orders: Array.from({ length: 3 }, () => order(['hugo'])),
    movements: [out('hugo'), out('hugo', { imported: true })],
  });
  const hugo = rowOf(report, 'hugo');
  assert.equal(hugo.status, 'red');
  assert.equal(hugo.outs_without_order, 2);
  assert.equal(hugo.outs_imported, 1);
  assert.match(hugo.status_reason, /2 salidas sin OT ligada/);
  assert.equal(report.data_quality.outs_without_order_pct, 100);
});

test('calidad del dato: detecta usuarios creados por la importación', () => {
  const report = build({
    people: [{ id: 'ivan', name: 'Ivan', role: 'TECNICO' }],
    movements: [out('ghost', { imported: true }), out('ghost', { imported: true }), out('ivan')],
    users: [
      { id: 'ghost', name: 'jperez', email: 'jperez@planta.mx', role: 'TECNICO', is_active: false, must_change_password: true },
      { id: 'ivan', name: 'Ivan', email: 'ivan@planta.mx', role: 'TECNICO', is_active: true, must_change_password: false },
    ],
  });
  assert.equal(report.data_quality.outsiders.length, 1);
  const ghost = report.data_quality.outsiders[0];
  assert.equal(ghost.likely_auto_created, true);
  assert.equal(ghost.outs, 2);
  assert.equal(ghost.imported, 2);
  // Los movimientos del fantasma no se suman al equipo.
  assert.equal(report.summary.outs, 1);
});

test('periodo: valida rango y acota días', () => {
  const now = new Date('2026-12-07T12:00:00Z');
  const def = resolveCompliancePeriod({}, now);
  assert.equal(Math.round((def.to - def.from) / 86400000), 30);
  const tiny = resolveCompliancePeriod({ period: '1' }, now);
  assert.equal(Math.round((tiny.to - tiny.from) / 86400000), 7);
  assert.ok('error' in resolveCompliancePeriod({ from: '2026-12-10', to: '2026-12-01' }, now));
  assert.ok('error' in resolveCompliancePeriod({ from: '2024-01-01', to: '2026-12-01' }, now));
  const exact = resolveCompliancePeriod({ from: '2026-11-01', to: '2026-11-30' }, now);
  assert.ok(exact.to.getTime() > exact.from.getTime());
});

test('endpoint: arma el reporte con las consultas de Prisma', async () => {
  const restore = [];
  const mock = (object, key, fn) => {
    const original = object[key];
    restore.push(() => { object[key] = original; });
    object[key] = fn;
  };
  try {
    mock(prisma.user, 'findMany', async (args) =>
      args.where.is_active
        ? [{ id: 'u1', name: 'Uno', role: 'TECNICO' }]
        : [{ id: 'u1', name: 'Uno', email: 'u1@x.mx', role: 'TECNICO', is_active: true, must_change_password: false }]
    );
    mock(prisma.systemSettings, 'findFirst', async () => null);
    mock(prisma.technicianPattern, 'findMany', async () => []);
    mock(prisma.technicianException, 'findMany', async () => []);
    mock(prisma.technicianShift, 'findMany', async () => []);
    mock(prisma.workOrder, 'findMany', async () => [
      {
        id: 'w1', folio: 101, title: 'Fuga', completed_at: new Date(), maintenance_type: 'CORRECTIVO',
        asset: { name: 'Bomba' }, assigned_technicians: [{ id: 'u1' }], inventory_transactions: [{ user_id: 'u1' }],
      },
    ]);
    mock(prisma.inventoryTransaction, 'findMany', async () => [
      {
        id: 't1', user_id: 'u1', amount: -1, unit_cost: 10, reason: 'Consumo OT 101', created_at: new Date(),
        external_id: null, work_order_id: 'w1', item: { internal_code: 'MTTO-1', name: 'Sello' },
        work_order: { folio: 101, assigned_technicians: [{ id: 'u1' }] },
      },
    ]);
    mock(prisma.inventoryTransaction, 'groupBy', async () => [{ user_id: 'u1', _max: { created_at: new Date() } }]);

    const res = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await getInventoryCompliance({ query: { period: '30' } }, res);
    assert.equal(res.code, 200);
    const row = res.body.rows[0];
    assert.equal(row.orders_closed, 1);
    assert.equal(row.orders_with_outs, 1);
    assert.equal(row.outs, 1);
    assert.equal(row.recent_outs[0].work_order_folio, 101);
    assert.equal(row.days_since_last_out, 0);

    const bad = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await getInventoryCompliance({ query: { from: '2026-12-10', to: '2026-12-01' } }, bad);
    assert.equal(bad.code, 400);
  } finally {
    restore.reverse().forEach((fn) => fn());
  }
});
