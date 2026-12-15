const assert = require('node:assert/strict');
const { test, afterEach } = require('node:test');
const prisma = require('../src/config/prisma').default;
const {
  addDaysKey,
  isDayKey,
  projectPlanOccurrences,
  buildPlanningDays,
  partsForecast,
} = require('../src/utils/planningForecast');

const restore = [];
const mock = (object, key, fn) => {
  const original = object[key];
  restore.push(() => { object[key] = original; });
  object[key] = fn;
};
afterEach(() => { while (restore.length) restore.pop()(); });

// Mediodía de planta (UTC−6) del día.
const noon = (key) => new Date(`${key}T18:00:00Z`);
const NOW = new Date('2026-12-15T16:00:00Z'); // martes 15/12/2026, 10:00 planta

const plan = (over = {}) => ({
  id: 'p1', title: 'Lubricación', asset_id: 'a1', frequency_type: 'SEMANAS', frequency_value: 1,
  next_due_date: noon('2026-12-18'), days_in_advance: 2, estimated_hours: 3, schedule_mode: 'FIJO',
  asset: { name: 'Inyectora', internal_code: 'EQ-1' },
  required_items: [{ quantity_required: 4, item: { id: 'i1', name: 'Grasa', internal_code: 'G-1', uom: 'KG' } }],
  ...over,
});

test('claves de día: suma de días y validación', () => {
  assert.equal(addDaysKey('2026-12-31', 1), '2027-01-01');
  assert.equal(addDaysKey('2026-03-01', -1), '2026-02-28');
  assert.ok(isDayKey('2026-12-15'));
  assert.ok(!isDayKey('15/12/2026'));
  assert.ok(!isDayKey(undefined));
});

test('plan con fechas fijas: una fecha por frecuencia dentro del rango', async () => {
  mock(prisma.maintenancePlan, 'findMany', async () => [plan()]);
  mock(prisma.workOrder, 'findMany', async () => []);
  const occ = await projectPlanOccurrences('2026-12-15', '2027-01-05', NOW);
  assert.deepEqual(occ.map((o) => o.date), ['2026-12-18', '2026-12-25', '2027-01-01']);
  assert.equal(occ[0].generates_on, '2026-12-16');
  assert.equal(occ[0].items[0].quantity, 4);
});

test('plan «desde el cierre» con orden abierta: la siguiente se cuenta desde hoy', async () => {
  mock(prisma.maintenancePlan, 'findMany', async () => [plan({ schedule_mode: 'DESDE_CIERRE' })]);
  mock(prisma.workOrder, 'findMany', async () => [{ maintenance_plan_id: 'p1' }]);
  const occ = await projectPlanOccurrences('2026-12-15', '2026-12-31', NOW);
  assert.deepEqual(occ.map((o) => o.date), ['2026-12-22', '2026-12-29']);
  assert.ok(occ.every((o) => o.after_open_order));
});

test('carga y cobertura por día según Horarios', async () => {
  const users = [{ id: 'u1', name: 'Ana' }, { id: 'u2', name: 'Beto' }];
  // Los dos con patrón mixto (lun–sáb); el jueves 17 los dos de vacaciones.
  mock(prisma.systemSettings, 'findFirst', async () => null);
  mock(prisma.user, 'findMany', async () => users);
  mock(prisma.technicianPattern, 'findMany', async () =>
    users.map((u) => ({ user_id: u.id, pattern_type: 'MIXTO', start_date: noon('2026-11-01'), end_date: null })));
  mock(prisma.technicianException, 'findMany', async () => []);
  mock(prisma.technicianShift, 'findMany', async () =>
    users.map((u) => ({ user_id: u.id, date: new Date('2026-12-17T00:00:00Z'), shift_code: 'V' })));
  mock(prisma.workOrder, 'findMany', async () => [
    { scheduled_date: noon('2026-12-16'), estimated_hours: 5, status: 'PENDIENTE', accumulated_time_ms: 0n, last_resumed_at: null, started_at: null },
    { scheduled_date: noon('2026-12-16'), estimated_hours: null, status: 'PENDIENTE', accumulated_time_ms: 0n, last_resumed_at: null, started_at: null },
  ]);
  mock(prisma.holiday, 'findMany', async () => []);

  const projected = [{ date: '2026-12-16', estimated_hours: 3 }];
  const days = await buildPlanningDays('2026-12-15', '2026-12-20', projected, NOW);
  const byKey = Object.fromEntries(days.map((d) => [d.date, d]));

  assert.equal(byKey['2026-12-16'].capacity_hours, 18); // 2 × 9 h
  assert.equal(byKey['2026-12-16'].load_hours, 8); // 5 h de orden + 3 h estimadas
  assert.equal(byKey['2026-12-16'].unestimated_orders, 1);
  assert.equal(byKey['2026-12-16'].load_pct, 44);
  assert.equal(byKey['2026-12-17'].coverage, 'none'); // todos de vacaciones
  assert.equal(byKey['2026-12-19'].capacity_hours, 10); // sábado 2 × 5 h
  assert.equal(byKey['2026-12-20'].coverage, 'rest'); // domingo: la planta descansa
  assert.equal(byKey['2026-12-15'].coverage, 'ok');
});

test('repuestos de preventivos: resta lo surtido y compara contra stock y compras', async () => {
  mock(prisma.maintenancePlan, 'findMany', async () => [plan()]);
  mock(prisma.workOrder, 'findMany', async (args) => {
    if (args.where?.maintenance_plan_id?.not === null) {
      return [{
        id: 'wo1', folio: 7, scheduled_date: noon('2026-12-16'), created_at: NOW,
        maintenance_plan: { id: 'p1', title: 'Lubricación', required_items: plan().required_items },
      }];
    }
    return [];
  });
  mock(prisma.inventoryTransaction, 'groupBy', async () => [{ work_order_id: 'wo1', item_id: 'i1', _sum: { amount: -1 } }]);
  mock(prisma.item, 'findMany', async () => [{ id: 'i1', stock: 5 }]);
  mock(prisma.purchaseOrderItem, 'findMany', async () => [
    { item_id: 'i1', quantity: 2, received_quantity: 0, purchase_order: { id: 'po', folio: 1, status: 'ENVIADA', expected_date: null } },
  ]);

  const [need] = await partsForecast(7, NOW);
  // Orden abierta: 4 − 1 surtido = 3; preventivo estimado del 18: 4 → 7 requeridos.
  assert.equal(need.required, 7);
  assert.equal(need.stock, 5);
  assert.equal(need.missing, 2);
  assert.equal(need.on_order, 2);
  assert.equal(need.missing_after_orders, 0);
  assert.equal(need.first_date, '2026-12-16');
  assert.deepEqual(need.uses.map((u) => u.folio), [7, null]);
});
