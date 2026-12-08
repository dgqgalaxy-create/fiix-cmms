/**
 * Prueba de integración AISLADA del monitor de errores (base temporal fiix_cmms_test_errors):
 *  A) Agrupación: el mismo error repetido es una fila con contador y usuarios afectados.
 *  B) Avisos: solo al aparecer o reaparecer, con tope por hora; el ruido del navegador se ignora.
 *  C) Captura en Express: excepción (con pila), 500 tras console.error (pila del console.error)
 *     y 500 sin excepción; un 4xx o un 503 de mantenimiento no se registran.
 *  D) Errores del navegador por /client-errors y consulta/resolución del administrador.
 *  E) Limpieza de errores viejos.
 */
import assert from 'node:assert/strict';
import http from 'http';
import express, { Request, Response, NextFunction } from 'express';
import bcrypt from 'bcrypt';
import prisma from '../src/config/prisma';
import {
  captureError,
  resetErrorMonitorState,
  patchConsoleError,
  errorCaptureMiddleware,
  captureRequestException,
  pruneErrorEvents,
  MAX_ALERTS_PER_HOUR,
} from '../src/utils/errorMonitor';
import { generateToken } from '../src/utils/auth';
import systemRoutes from '../src/routes/systemRoutes';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alerts = () => prisma.appNotification.count({ where: { title: { contains: 'error', mode: 'insensitive' } } });

async function main() {
  const url = process.env.DATABASE_URL ?? '';
  assert.ok(url.includes('fiix_cmms_test_errors'), `Negado: DATABASE_URL no es de prueba (${url})`);
  const admin = await prisma.user.create({
    data: { name: 'Admin Errores', email: 'admin@errores.test', password_hash: await bcrypt.hash('x', 4), role: 'ADMINISTRADOR' },
  });
  const tech = await prisma.user.create({
    data: { name: 'Téc Errores', email: 'tec@errores.test', password_hash: await bcrypt.hash('x', 4), role: 'TECNICO' },
  });

  // A) agrupación
  resetErrorMonitorState();
  const stack = 'TypeError: x\n    at cerrarOT (/app/dist/controllers/workOrderController.js:10:5)';
  assert.equal(await captureError({ source: 'server', kind: 'exception', message: 'TypeError: falla OT 12', stack, userId: admin.id }), 'new');
  assert.equal(await captureError({ source: 'server', kind: 'exception', message: 'TypeError: falla OT 99', stack, userId: tech.id }), 'repeat');
  assert.equal(await captureError({ source: 'server', kind: 'exception', message: 'TypeError: falla OT 7', stack, userId: tech.id }), 'repeat');
  const grouped = await prisma.errorEvent.findMany();
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].count, 3);
  assert.deepEqual([...grouped[0].user_ids].sort(), [admin.id, tech.id].sort());
  assert.equal(grouped[0].message, 'TypeError: falla OT 7', 'guarda el último mensaje');
  console.log('✔ A) el mismo error se agrupa con contador y usuarios afectados');

  // B) avisos
  assert.equal(await alerts(), 1, 'un aviso por el error nuevo, ninguno por repeticiones');
  await prisma.errorEvent.update({ where: { id: grouped[0].id }, data: { resolved: true, resolved_at: new Date() } });
  assert.equal(await captureError({ source: 'server', kind: 'exception', message: 'TypeError: falla OT 1', stack }), 'reopened');
  assert.equal(await alerts(), 2, 'aviso al reaparecer');
  const reopened = await prisma.errorEvent.findUniqueOrThrow({ where: { id: grouped[0].id } });
  assert.equal(reopened.resolved, false);
  for (let i = 0; i < MAX_ALERTS_PER_HOUR + 3; i++) {
    await captureError({ source: 'server', kind: 'exception', message: `Error distinto ${'abcdefghij'[i]}`, stack: `E\n    at f${i} (/app/z.js:1:1)` });
  }
  assert.equal(await alerts(), MAX_ALERTS_PER_HOUR, `como máximo ${MAX_ALERTS_PER_HOUR} avisos por hora`);
  assert.equal(await captureError({ source: 'client', kind: 'window_error', message: 'ResizeObserver loop limit exceeded' }), 'skipped');
  await prisma.errorEvent.deleteMany();
  await prisma.appNotification.deleteMany();
  resetErrorMonitorState();
  console.log('✔ B) avisos solo al aparecer o reaparecer, con tope; el ruido se ignora');

  // C) captura en Express
  patchConsoleError();
  const app = express();
  app.use(express.json());
  app.use(errorCaptureMiddleware);
  app.get('/api/boom', () => {
    throw new Error('Explosión en ruta');
  });
  app.get('/api/handled/:id', async (_req, res) => {
    try {
      await Promise.reject(new RangeError('Fuera de rango en consulta'));
    } catch (error) {
      console.error('Error controlado:', error);
      res.status(500).json({ error: 'Error al consultar' });
    }
  });
  app.get('/api/plain', (_req, res) => {
    res.status(502).json({ error: 'Proveedor externo no respondió' });
  });
  app.get('/api/bad', (_req, res) => {
    res.status(400).json({ error: 'Dato inválido' });
  });
  app.get('/api/maint', (_req, res) => {
    res.status(503).json({ error: 'mantenimiento' });
  });
  app.use('/api/system', systemRoutes);
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    captureRequestException(err, req);
    res.status(500).json({ error: 'Error interno del servidor' });
  });
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;
  const get = (p: string) => fetch(base + p).then((r) => r.status);

  assert.equal(await get('/api/boom'), 500);
  assert.equal(await get('/api/handled/3f2b8c1e-1111-2222-3333-444455556666'), 500);
  assert.equal(await get('/api/handled/3f2b8c1e-1111-2222-3333-444455556667'), 500);
  assert.equal(await get('/api/plain'), 502);
  assert.equal(await get('/api/bad'), 400);
  assert.equal(await get('/api/maint'), 503);
  await sleep(400);
  const server_errors = await prisma.errorEvent.findMany({ orderBy: { first_seen: 'asc' } });
  assert.equal(server_errors.length, 3, server_errors.map((e) => e.message).join(' | '));
  const boom = server_errors.find((e) => e.message.includes('Explosión'))!;
  assert.ok(boom.stack?.includes('Explosión en ruta'));
  assert.equal(boom.count, 1, 'no se registra dos veces (manejador + fin de respuesta)');
  const handled = server_errors.find((e) => e.message.includes('RangeError'))!;
  assert.equal(handled.count, 2, 'misma ruta con ids distintos = mismo error');
  assert.equal(handled.path, '/api/handled/:id');
  assert.ok(handled.stack?.includes('Fuera de rango'), 'se guarda la pila del console.error');
  const plain = server_errors.find((e) => e.kind === 'http_500')!;
  assert.equal(plain.message, 'Proveedor externo no respondió');
  assert.equal(plain.status, 502);
  console.log('✔ C) excepciones, 500 controlados y 5xx sin excepción; 4xx y 503 se ignoran');

  // D) navegador + administrador
  const post = (body: unknown, cookie?: string) =>
    fetch(`${base}/api/system/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(body),
    }).then((r) => r.status);
  const techCookie = `gtz_session=${generateToken(tech.id, tech.role)}`;
  assert.equal(
    await post(
      {
        kind: 'react_render',
        message: "TypeError: Cannot read properties of undefined (reading 'map')",
        stack: 'TypeError\n    at Inventario (http://planta/assets/Inventario-Ab12Cd34.js:1:99)',
        path: '/inventory',
        release: '1.130.0',
      },
      techCookie
    ),
    204
  );
  assert.equal(await post({ message: '' }), 400);
  const client = await prisma.errorEvent.findFirstOrThrow({ where: { source: 'client' } });
  assert.equal(client.kind, 'react_render');
  assert.equal(client.last_user_id, tech.id);
  assert.equal(client.path, '/inventory');
  assert.equal(client.release, '1.130.0');

  const adminAuth = { Authorization: `Bearer ${generateToken(admin.id, admin.role)}`, 'X-Requested-With': 'XMLHttpRequest' };
  const listRes = await fetch(`${base}/api/system/errors?status=open`, { headers: adminAuth });
  assert.equal(listRes.status, 200);
  const list = await listRes.json();
  assert.equal(list.summary.open, 4);
  assert.equal(list.errors.length, 4);
  assert.equal(list.errors.find((e: { source: string }) => e.source === 'client').last_user_name, 'Téc Errores');
  const techList = await fetch(`${base}/api/system/errors`, {
    headers: { Authorization: `Bearer ${generateToken(tech.id, tech.role)}` },
  });
  assert.equal(techList.status, 403, 'solo administradores');
  const resolve = await fetch(`${base}/api/system/errors/${client.id}/resolve`, { method: 'POST', headers: adminAuth });
  assert.equal(resolve.status, 200);
  const openAfter = await (await fetch(`${base}/api/system/errors?status=open&source=client`, { headers: adminAuth })).json();
  assert.equal(openAfter.errors.length, 0);
  const all = await (await fetch(`${base}/api/system/errors/resolve-all`, { method: 'POST', headers: adminAuth })).json();
  assert.equal(all.count, 3);
  console.log('✔ D) errores del navegador, lista del administrador y resolver');

  // E) limpieza
  const old = new Date(Date.now() - 100 * 24 * 3_600_000);
  await prisma.errorEvent.updateMany({ where: { source: 'client' }, data: { last_seen: old } });
  assert.equal(await pruneErrorEvents(), 1, 'se borra el resuelto de más de 90 días');
  assert.equal(await prisma.errorEvent.count(), 3);
  console.log('✔ E) limpieza de errores viejos');

  server.close();
  console.log('\nMonitor de errores: todo OK ✔');
}

main()
  .catch((err) => {
    console.error('✘', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
