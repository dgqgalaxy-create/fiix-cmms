/**
 * Prueba de integración AISLADA de la seguridad de sesión contra el servidor real:
 *  A) Login desde la app → cookie httpOnly SameSite=Lax, sin token en el cuerpo.
 *     Login de script → token en el cuerpo.
 *  B) CSRF: una mutación con solo cookie y sin X-Requested-With → 403.
 *  C) El token en la URL (?access_token) ya no se acepta.
 *  D) Renovación deslizante y tope de 7 días.
 *  E) «Cerrar sesión en los demás dispositivos» invalida las otras sesiones y conserva esta.
 *  F) Cambio de contraseña: cierra las demás sesiones y renueva la propia.
 *  G) Administrador: cerrar sesiones de otra persona y restablecer su contraseña.
 *  H) Bitácora: éxitos/fallos, aviso a admins tras 5 fallos, bloqueo por exceso, resumen.
 *  I) Migración de sesión antigua (token) a cookie y cierre de sesión.
 * Base temporal fiix_cmms_test_session. Nunca toca la base operativa.
 */
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import prisma from '../src/config/prisma';

const BASE = process.env.SESSION_TEST_BASE ?? '';
const PASS = 'Sesion2026*';
const APP = { 'X-Requested-With': 'XMLHttpRequest' };

type Resp = { status: number; body: any; setCookie: string | null };

async function call(
  method: string,
  path: string,
  opts: { cookie?: string | null; bearer?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<Resp> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.cookie) headers.Cookie = opts.cookie;
  if (opts.bearer) headers.Authorization = `Bearer ${opts.bearer}`;
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await r.text();
  let body: any = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* texto */
  }
  return { status: r.status, body, setCookie: r.headers.get('set-cookie') };
}

/** «gtz_session=…» a partir del Set-Cookie. */
const cookieOf = (setCookie: string | null) => {
  const m = setCookie?.match(/gtz_session=([^;]*)/);
  return m && m[1] ? `gtz_session=${m[1]}` : null;
};

async function loginApp(email: string, password = PASS) {
  const r = await call('POST', '/api/auth/login', { body: { email, password }, headers: APP });
  assert.equal(r.status, 200, `login ${email}: ${JSON.stringify(r.body)}`);
  const cookie = cookieOf(r.setCookie);
  assert.ok(cookie, 'el login debe emitir la cookie');
  return { cookie: cookie!, setCookie: r.setCookie!, body: r.body };
}

async function main() {
  assert.ok(BASE.startsWith('http://127.0.0.1:'), 'SESSION_TEST_BASE inválida');
  const url = process.env.DATABASE_URL ?? '';
  assert.ok(url.includes('fiix_cmms_test_session'), `Negado: DATABASE_URL no es de prueba (${url})`);

  const hash = await bcrypt.hash(PASS, 10);
  const admin = await prisma.user.create({
    data: { name: 'Admin Sesión', email: 'admin@sesion.test', password_hash: hash, role: 'ADMINISTRADOR' },
  });
  const tech = await prisma.user.create({
    data: { name: 'Técnico Sesión', email: 'tec@sesion.test', password_hash: hash, role: 'TECNICO' },
  });

  // A) cookie de la app
  const a = await loginApp(admin.email);
  assert.match(a.setCookie, /HttpOnly/i);
  assert.match(a.setCookie, /SameSite=Lax/i);
  assert.doesNotMatch(a.setCookie, /Secure/i, 'por HTTP plano no se marca Secure');
  assert.equal(a.body.token, undefined, 'la app no recibe el token');
  const me = await call('GET', '/api/users/me', { cookie: a.cookie });
  assert.equal(me.status, 200);
  assert.equal(me.body.email, admin.email);
  const script = await call('POST', '/api/auth/login', { body: { email: admin.email, password: PASS } });
  assert.equal(typeof script.body.token, 'string', 'un script recibe el token');
  const httpsLogin = await call('POST', '/api/auth/login', {
    body: { email: admin.email, password: PASS },
    headers: { ...APP, 'X-Forwarded-Proto': 'https' },
  });
  assert.match(httpsLogin.setCookie ?? '', /Secure/i, 'detrás de HTTPS la cookie es Secure');
  console.log('✔ A) login con cookie httpOnly (app) y con token (scripts)');

  // B) CSRF
  const noHeader = await call('PUT', '/api/users/me/preferences', { cookie: a.cookie, body: { preferences: {} } });
  assert.equal(noHeader.status, 403, 'mutación por cookie sin encabezado debe rechazarse');
  const withHeader = await call('PUT', '/api/users/me/preferences', {
    cookie: a.cookie,
    body: { preferences: {} },
    headers: APP,
  });
  assert.notEqual(withHeader.status, 403);
  const bearerMut = await call('PUT', '/api/users/me/preferences', { bearer: script.body.token, body: { preferences: {} } });
  assert.notEqual(bearerMut.status, 403, 'con Bearer no aplica (no lo envía el navegador solo)');
  console.log('✔ B) protección CSRF');

  // C) token en la URL
  const viaQuery = await call('GET', `/api/users/me?access_token=${encodeURIComponent(script.body.token)}`);
  assert.equal(viaQuery.status, 401);
  const uploadQuery = await call('GET', `/uploads/nada.png?access_token=${encodeURIComponent(script.body.token)}`);
  assert.equal(uploadQuery.status, 401);
  const uploadCookie = await call('GET', '/uploads/nada.png', { cookie: a.cookie });
  assert.equal(uploadCookie.status, 404, 'con cookie pasa la autenticación (el archivo no existe)');
  console.log('✔ C) el token en la URL ya no sirve; /uploads acepta la cookie');

  // D) renovación
  const secret = process.env.JWT_SECRET!;
  const sign = (exp: number, at: number) =>
    jwt.sign({ userId: admin.id, role: admin.role, tv: 0, at, exp: Math.floor(exp / 1000) }, secret);
  const now = Date.now();
  const soon = await call('GET', '/api/users/me', { cookie: `gtz_session=${sign(now + 3_600_000, now - 20 * 3_600_000)}` });
  assert.equal(soon.status, 200);
  assert.ok(cookieOf(soon.setCookie), 'con menos de 12 h se renueva');
  const fresh = await call('GET', '/api/users/me', { cookie: `gtz_session=${sign(now + 20 * 3_600_000, now)}` });
  assert.equal(cookieOf(fresh.setCookie), null, 'con más de 12 h no se renueva');
  const old = await call('GET', '/api/users/me', {
    cookie: `gtz_session=${sign(now + 3_600_000, now - 8 * 24 * 3_600_000)}`,
  });
  assert.equal(old.status, 200);
  assert.equal(cookieOf(old.setCookie), null, 'pasados 7 días no se renueva: caduca');
  console.log('✔ D) renovación deslizante con tope de 7 días');

  // E) cerrar en los demás dispositivos
  const phone = await loginApp(tech.email);
  const pc = await loginApp(tech.email);
  const others = await call('POST', '/api/auth/logout-others', { cookie: pc.cookie, headers: APP });
  assert.equal(others.status, 200);
  const pcNew = cookieOf(others.setCookie);
  assert.ok(pcNew, 'este navegador recibe una cookie nueva');
  assert.equal((await call('GET', '/api/users/me', { cookie: phone.cookie })).status, 401, 'el teléfono queda fuera');
  assert.equal((await call('GET', '/api/users/me', { cookie: pcNew })).status, 200, 'este sigue dentro');
  console.log('✔ E) cerrar sesión en los demás dispositivos');

  // F) cambio de contraseña
  const tablet = await loginApp(tech.email);
  const changed = await call('POST', '/api/auth/change-password', {
    cookie: pcNew,
    headers: APP,
    body: { currentPassword: PASS, newPassword: 'Nueva2026*' },
  });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  const afterChange = cookieOf(changed.setCookie);
  assert.ok(afterChange);
  assert.equal((await call('GET', '/api/users/me', { cookie: tablet.cookie })).status, 401);
  assert.equal((await call('GET', '/api/users/me', { cookie: afterChange })).status, 200);
  console.log('✔ F) cambiar la contraseña cierra las demás sesiones');

  // G) administrador
  const techSession = await loginApp(tech.email, 'Nueva2026*');
  const forbidden = await call('POST', `/api/security/users/${admin.id}/revoke-sessions`, {
    cookie: techSession.cookie,
    headers: APP,
  });
  assert.equal(forbidden.status, 403, 'solo administradores');
  const revoke = await call('POST', `/api/security/users/${tech.id}/revoke-sessions`, { cookie: a.cookie, headers: APP });
  assert.equal(revoke.status, 200, JSON.stringify(revoke.body));
  assert.equal((await call('GET', '/api/users/me', { cookie: techSession.cookie })).status, 401);
  const techAgain = await loginApp(tech.email, 'Nueva2026*');
  const reset = await call('PUT', `/api/users/${tech.id}`, {
    cookie: a.cookie,
    headers: APP,
    body: { name: tech.name, email: tech.email, role: tech.role, password: PASS },
  });
  assert.equal(reset.status, 200, JSON.stringify(reset.body));
  assert.equal((await call('GET', '/api/users/me', { cookie: techAgain.cookie })).status, 401, 'reset de contraseña');
  const techLast = await loginApp(tech.email);
  const editName = await call('PUT', `/api/users/${tech.id}`, {
    cookie: a.cookie,
    headers: APP,
    body: { name: 'Técnico Sesión 2', email: tech.email, role: tech.role },
  });
  assert.equal(editName.status, 200);
  assert.equal(
    (await call('GET', '/api/users/me', { cookie: techLast.cookie })).status,
    200,
    'editar otros datos no cierra la sesión'
  );
  console.log('✔ G) el administrador puede cerrar sesiones y restablecer contraseñas');

  // H) bitácora y aviso
  for (let i = 0; i < 5; i++) {
    const bad = await call('POST', '/api/auth/login', { body: { email: admin.email, password: 'mal' }, headers: APP });
    assert.equal(bad.status, 401);
  }
  await call('POST', '/api/auth/login', { body: { email: 'nadie@sesion.test', password: 'x' }, headers: APP });
  await new Promise((r) => setTimeout(r, 400)); // el aviso se manda en segundo plano
  const failures = await prisma.loginEvent.count({ where: { user_id: admin.id, event: 'BAD_PASSWORD' } });
  assert.equal(failures, 5);
  const unknown = await prisma.loginEvent.findFirst({ where: { event: 'UNKNOWN_USER' } });
  assert.equal(unknown?.identifier, 'nadie@sesion.test');
  const alert = await prisma.appNotification.findFirst({
    where: { user_id: admin.id, title: { contains: 'Intentos fallidos' } },
  });
  assert.ok(alert, 'tras 5 fallos se avisa a los administradores');
  assert.match(alert!.message, /5 intentos fallidos/);

  for (let i = 0; i < 11; i++) {
    await call('POST', '/api/auth/login', { body: { email: 'bloqueo@sesion.test', password: 'x' }, headers: APP });
  }
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(
    await prisma.loginEvent.findFirst({ where: { event: 'RATE_LIMITED', identifier: 'bloqueo@sesion.test' } }),
    'los bloqueos por exceso quedan registrados'
  );

  const list = await call('GET', '/api/security/login-events?days=1', { cookie: a.cookie });
  assert.equal(list.status, 200);
  assert.ok(list.body.summary.logins >= 8);
  assert.ok(list.body.summary.failed >= 7);
  assert.equal(list.body.summary.topFailed[0].userId, admin.id);
  const onlyFailed = await call('GET', '/api/security/login-events?days=1&onlyFailed=1', { cookie: a.cookie });
  assert.ok(onlyFailed.body.events.every((e: { success: boolean }) => !e.success));
  const mine = await call('GET', '/api/auth/my-logins', { cookie: techLast.cookie });
  assert.equal(mine.status, 200);
  assert.ok(mine.body.some((e: { event: string }) => e.event === 'SESSIONS_REVOKED'));
  assert.equal((await call('GET', '/api/security/login-events', { cookie: techLast.cookie })).status, 403);
  console.log('✔ H) bitácora, aviso por intentos fallidos y bloqueos registrados');

  // I) migración y cierre de sesión
  const legacy = jwt.sign({ userId: admin.id, role: admin.role }, secret, { expiresIn: '1d' }); // sin tv (≤1.128)
  const up = await call('POST', '/api/auth/upgrade-session', { bearer: legacy });
  assert.equal(up.status, 200);
  const upCookie = cookieOf(up.setCookie);
  assert.ok(upCookie);
  assert.equal((await call('GET', '/api/users/me', { cookie: upCookie })).status, 200);
  const out = await call('POST', '/api/auth/logout', { cookie: upCookie, headers: APP });
  assert.equal(out.status, 200);
  assert.match(out.setCookie ?? '', /gtz_session=;/, 'borra la cookie');
  assert.match(out.setCookie ?? '', /Expires=Thu, 01 Jan 1970/i);
  assert.ok(await prisma.loginEvent.findFirst({ where: { user_id: admin.id, event: 'LOGOUT' } }));
  console.log('✔ I) migración de sesiones antiguas y cierre de sesión');

  console.log('\nSeguridad de sesión: todo OK ✔');
}

main()
  .catch((err) => {
    console.error('✘', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
