const assert = require('node:assert/strict');
const { test } = require('node:test');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-para-pruebas-unitarias-123';
const {
  readCookie, readRequestToken, isSecureRequest, shouldRenew, clientIp,
  SESSION_COOKIE, SESSION_MAX_AGE_MS,
} = require('../src/utils/session');
const { failsCsrfCheck } = require('../src/middlewares/authMiddleware');
const { describeUserAgent, FAILED_EVENTS } = require('../src/utils/loginEvents');

const req = (o = {}) => ({ headers: {}, method: 'GET', secure: false, socket: {}, ...o });
const H = 3_600_000;

test('readCookie encuentra la cookie entre varias y decodifica', () => {
  assert.equal(readCookie('a=1; gtz_session=abc%2Edef; b=2', 'gtz_session'), 'abc.def');
  assert.equal(readCookie('a=1', 'gtz_session'), null);
  assert.equal(readCookie(undefined, 'gtz_session'), null);
  assert.equal(readCookie('xgtz_session=1', 'gtz_session'), null);
});

test('readRequestToken: Bearer tiene prioridad sobre la cookie', () => {
  const both = req({ headers: { authorization: 'Bearer TB', cookie: `${SESSION_COOKIE}=TC` } });
  assert.deepEqual(readRequestToken(both), { token: 'TB', source: 'bearer' });
  const cookieOnly = req({ headers: { cookie: `${SESSION_COOKIE}=TC` } });
  assert.deepEqual(readRequestToken(cookieOnly), { token: 'TC', source: 'cookie' });
  assert.equal(readRequestToken(req()), null);
});

test('ya no se acepta el token en la URL (?access_token)', () => {
  assert.equal(readRequestToken(req({ query: { access_token: 'X' } })), null);
});

test('isSecureRequest detecta HTTPS directo o detrás de un proxy', () => {
  assert.equal(isSecureRequest(req()), false);
  assert.equal(isSecureRequest(req({ secure: true })), true);
  assert.equal(isSecureRequest(req({ headers: { 'x-forwarded-proto': 'https' } })), true);
  assert.equal(isSecureRequest(req({ headers: { 'x-forwarded-proto': 'http' } })), false);
});

test('shouldRenew: renueva con menos de 12 h y nunca más allá de 7 días', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const exp = (h) => Math.floor((now + h * H) / 1000);
  assert.equal(shouldRenew({ exp: exp(20), at: now - 4 * H }, now), false, 'quedan 20 h');
  assert.equal(shouldRenew({ exp: exp(6), at: now - 18 * H }, now), true, 'quedan 6 h');
  assert.equal(shouldRenew({ exp: exp(6), at: now - SESSION_MAX_AGE_MS - H }, now), false, 'pasó el tope');
  assert.equal(shouldRenew({}, now), false, 'sin exp');
});

test('CSRF: solo exige el encabezado a mutaciones autenticadas por cookie', () => {
  assert.equal(failsCsrfCheck(req({ method: 'POST' }), 'cookie'), true);
  assert.equal(failsCsrfCheck(req({ method: 'POST', headers: { 'x-requested-with': 'XMLHttpRequest' } }), 'cookie'), false);
  assert.equal(failsCsrfCheck(req({ method: 'GET' }), 'cookie'), false);
  assert.equal(failsCsrfCheck(req({ method: 'DELETE' }), 'bearer'), false);
});

test('clientIp usa X-Forwarded-For si existe', () => {
  assert.equal(clientIp(req({ headers: { 'x-forwarded-for': '10.0.0.5, 172.16.0.1' } })), '10.0.0.5');
  assert.equal(clientIp(req({ socket: { remoteAddress: '::1' } })), '::1');
});

test('describeUserAgent da un nombre legible', () => {
  assert.equal(describeUserAgent('Mozilla/5.0 (Linux; Android 14; SM) AppleWebKit Chrome/120 Mobile Safari/537'), 'Chrome · Android');
  assert.equal(describeUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit Version/17 Mobile Safari/604'), 'Safari · iPhone');
  assert.equal(describeUserAgent('Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari Edg/120'), 'Edge · Windows');
  assert.equal(describeUserAgent(null), 'Desconocido');
  assert.equal(describeUserAgent('curl/8.0'), 'Cliente de API · Computadora');
});

test('los eventos fallidos son los de intento rechazado', () => {
  assert.deepEqual([...FAILED_EVENTS].sort(), ['BAD_2FA_CODE', 'BAD_PASSWORD', 'INACTIVE', 'RATE_LIMITED', 'UNKNOWN_USER']);
});
