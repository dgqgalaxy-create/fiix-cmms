/**
 * Prueba de integración AISLADA de los indicadores (KPIs):
 *
 *  1) Disponibilidad = MTBF ÷ (MTBF + MTTR) × 100 (fórmula vigente) y sin fallas
 *     queda sin dato.
 *  2) Más correctivas en el periodo → MTBF proporcionalmente menor y menor disponibilidad.
 *  3) Los límites de periodo (THIS_MONTH / CUSTOM) son los del calendario de PLANTA
 *     (America/Mexico_City), no los del TZ del proceso.
 *
 * Base temporal fiix_cmms_test_*; NUNCA toca la operativa.
 * Ejecutar desde backend/: bash scripts/run-kpi-periods-test.sh
 */
import assert from 'node:assert/strict';
import prisma from '../src/config/prisma';
import { getKPIs } from '../src/controllers/kpiController';
import {
  plantDateParts,
  plantWallClockToDate,
  plantStartOfMonth,
} from '../src/utils/plantTimezone';

// Disponibilidad calendario: denominador de 24 h, sin factor productivo estimado.
const PRODUCTIVE_FACTOR = 1;
const clip = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function makeRes() {
  const res: any = { _status: 0, _body: undefined };
  res.status = (code: number) => {
    res._status = code;
    return res;
  };
  res.json = (body: unknown) => {
    if (res._status === 0) res._status = 200;
    res._body = body;
    return res;
  };
  return res;
}

async function callGetKpis(period: string, startDate?: string, endDate?: string) {
  const res = makeRes();
  const query: Record<string, string> = { period };
  if (startDate) query.startDate = startDate;
  if (endDate) query.endDate = endDate;
  const req: any = { query };
  await getKPIs(req, res);
  assert.equal(res._status, 200, `getKPIs respondió ${res._status}`);
  return res._body;
}

const ymd = (d: Date) => {
  const p = plantDateParts(d);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
};

/** Instante UTC de una hora de pared de planta hace `daysAgo` días. */
function plantWallDaysAgo(daysAgo: number, hour: number, minute = 0): Date {
  const p = plantDateParts(new Date(Date.now() - daysAgo * 86_400_000));
  return plantWallClockToDate(p.year, p.month, p.day, hour, minute) ?? new Date();
}

async function main() {
  const dbName = process.env.DATABASE_URL ?? '';
  if (!dbName.includes('fiix_cmms_test')) {
    throw new Error(`Negado: DATABASE_URL no apunta a una base de prueba (${dbName})`);
  }

  const admin = await prisma.user.create({
    data: { name: 'Admin', email: `admin-kpi-${Date.now()}@test.local`, password_hash: 'x', role: 'ADMINISTRADOR' },
  });
  const l1 = await prisma.zone.create({ data: { name: 'L1-TEST' } });
  const l2 = await prisma.zone.create({ data: { name: 'L2-TEST' } });
  const mkAsset = async (code: string, zoneId: string) =>
    prisma.asset.create({
      data: { internal_code: code, name: code, brand: 'B', model: 'M', status: 'OPERATIVO', zone_id: zoneId },
    });
  const a1 = await mkAsset('KPI-A1', l1.id);
  const a2 = await mkAsset('KPI-A2', l2.id);

  const H = 3_600_000;
  const mkCorrective = async (assetId: string, from: Date, repairHours: number) =>
    prisma.workOrder.create({
      data: {
        title: 'Falla KPI',
        asset_id: assetId,
        zone_id: assetId === a1.id ? l1.id : l2.id,
        created_by_id: admin.id,
        status: 'FINALIZADO',
        maintenance_type: 'CORRECTIVO',
        machine_stopped: true,
        created_at: from,
        started_at: from,
        completed_at: new Date(from.getTime() + repairHours * H),
        accumulated_time_ms: BigInt(Math.round(repairHours * H)),
      },
    });

  const clearWos = () => prisma.workOrder.deleteMany({ where: { created_by_id: admin.id } });

  // Ventana CUSTOM de 2 días (anteayer → ayer) en hora de planta.
  const dayBeforeYesterday = plantWallDaysAgo(2, 0);
  const yesterday = plantWallDaysAgo(1, 0);
  const startDate = ymd(dayBeforeYesterday);
  const endDate = ymd(yesterday);
  const pStart = plantDateParts(dayBeforeYesterday);
  const periodStart = plantWallClockToDate(pStart.year, pStart.month, pStart.day) ?? new Date();

  // Disponibilidad vigente: MTBF ÷ (MTBF + MTTR) × 100, con
  // MTBF = horas del periodo × zonas / correctivas levantadas y MTTR = promedio de reparación.
  const expectAvailability = (kpi: any, label: string) => {
    const mtbf = kpi.metrics.MTBF.value;
    const mttr = kpi.metrics.MTTR.value;
    const avail = kpi.metrics.ASSET_AVAILABILITY.value;
    const expected = clip((mtbf / (mtbf + mttr)) * 100, 0, 100);
    assert.ok(Math.abs(avail - expected) <= 0.1, `${label}: disponibilidad ${avail}% ≠ MTBF/(MTBF+MTTR) ${expected.toFixed(1)}%`);
    return avail;
  };

  // ---- Escenario A: sin correctivas → disponibilidad sin dato (no 0 ni 100 inventado) ----
  await clearWos();
  const kpiEmpty = await callGetKpis('CUSTOM', startDate, endDate);
  assert.equal(kpiEmpty.metrics.ASSET_AVAILABILITY.isNull, true, 'sin fallas la disponibilidad debe quedar sin dato');

  // ---- Escenario B: una correctiva de 3 h ----
  await mkCorrective(a1.id, plantWallDaysAgo(2, 10), 3);
  const kpiB = await callGetKpis('CUSTOM', startDate, endDate);
  assert.ok(Math.abs(kpiB.metrics.MTTR.value - 3) <= 0.01, `MTTR esperado 3 h, obtenido ${kpiB.metrics.MTTR.value}`);
  const availB = expectAvailability(kpiB, 'B');
  assert.ok(availB < 100 && availB > 0, `una falla con reparación debe bajar la disponibilidad (${availB})`);
  console.log(`  ✓ 1: disponibilidad = MTBF ÷ (MTBF + MTTR) con una falla (${availB}%)`);

  // ---- Escenario C: otra falla en otra línea → MTBF baja a la mitad, disponibilidad baja ----
  await mkCorrective(a2.id, plantWallDaysAgo(2, 10), 3);
  const kpiC = await callGetKpis('CUSTOM', startDate, endDate);
  const availC = expectAvailability(kpiC, 'C');
  assert.ok(
    Math.abs(kpiC.metrics.MTBF.value * 2 - kpiB.metrics.MTBF.value) <= 0.05,
    `con el doble de fallas el MTBF debe ser la mitad (${kpiC.metrics.MTBF.value} vs ${kpiB.metrics.MTBF.value})`
  );
  assert.ok(availC < availB, `dos fallas deben bajar más la disponibilidad (${availC} < ${availB})`);
  console.log(`  ✓ 2: más fallas → menor MTBF y menor disponibilidad (${availC}%)`);

  // ---- Escenario 3: límites de periodo en hora de planta ----
  const now = new Date();
  const body = await callGetKpis('THIS_MONTH');
  const expectedStart = plantStartOfMonth(now.getTime());
  const gotStart = new Date(body.period.start);
  assert.equal(
    gotStart.getTime(),
    expectedStart.getTime(),
    `THIS_MONTH debe iniciar en la medianoche de planta (${expectedStart.toISOString()}), recibí ${gotStart.toISOString()}`
  );

  const custom = await callGetKpis('CUSTOM', startDate, startDate);
  const customStart = new Date(custom.period.start);
  assert.equal(
    customStart.getTime(),
    periodStart.getTime(),
    `CUSTOM debe iniciar en la fecha civil de planta, recibí ${customStart.toISOString()}`
  );
  console.log('  ✓ 3: periodos KPI fijos en hora de planta (America/Mexico_City)');

  console.log('\nTodas las comprobaciones de KPIs pasaron ✔');
}

main()
  .then(async () => {
    await prisma.$disconnect();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect().catch(() => undefined);
    process.exit(1);
  });
