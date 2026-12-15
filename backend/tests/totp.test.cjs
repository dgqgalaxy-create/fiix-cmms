const assert = require('node:assert/strict');
const { test } = require('node:test');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prueba-secreto-largo-para-tests-1234567890';
const t = require('../src/utils/totp');

// RFC 6238, apéndice B (SHA-1): clave ASCII «12345678901234567890».
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

test('base32 ida y vuelta', () => {
  assert.equal(t.base32Encode(Buffer.from('12345678901234567890')), RFC_SECRET);
  assert.equal(t.base32Decode(RFC_SECRET).toString(), '12345678901234567890');
  assert.equal(t.base32Decode('gezd gnbv-gy3t qojq gezd gnbv gy3t qojq').toString(), '12345678901234567890');
});

test('códigos de los vectores del RFC 6238 (6 dígitos)', () => {
  const cases = [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037']];
  for (const [seconds, code] of cases) {
    assert.equal(t.hotp(RFC_SECRET, Math.floor(seconds / 30)), code, `T=${seconds}`);
    assert.notEqual(t.verifyTotp(RFC_SECRET, code, { nowMs: seconds * 1000 }), null);
  }
});

test('ventana de ±30 s y no se acepta un código ya usado', () => {
  const now = 1234567890 * 1000;
  const step = t.totpStep(now);
  const prev = t.hotp(RFC_SECRET, step - 1);
  const next = t.hotp(RFC_SECRET, step + 1);
  const old = t.hotp(RFC_SECRET, step - 3);
  assert.equal(t.verifyTotp(RFC_SECRET, prev, { nowMs: now }), step - 1);
  assert.equal(t.verifyTotp(RFC_SECRET, next, { nowMs: now }), step + 1);
  assert.equal(t.verifyTotp(RFC_SECRET, old, { nowMs: now }), null);
  assert.equal(t.verifyTotp(RFC_SECRET, prev, { nowMs: now, lastStep: step - 1 }), null);
  assert.equal(t.verifyTotp(RFC_SECRET, 'abc123', { nowMs: now }), null);
  assert.equal(t.verifyTotp(RFC_SECRET, '12345', { nowMs: now }), null);
});

test('códigos de recuperación: un solo uso', () => {
  const codes = t.generateRecoveryCodes();
  assert.equal(codes.length, 8);
  assert.match(codes[0], /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const stored = codes.map(t.hashRecoveryCode);
  const rest = t.consumeRecoveryCode(stored, codes[2].toLowerCase().replace('-', ' '));
  assert.equal(rest.length, 7);
  assert.equal(t.consumeRecoveryCode(rest, codes[2]), null);
  assert.equal(t.consumeRecoveryCode(stored, 'AAAA-AAAA'), null);
});

test('pase del segundo paso: solo sirve para eso y caduca', () => {
  const challenge = t.issueTwoFactorChallenge('u1', 3);
  assert.deepEqual(t.readTwoFactorChallenge(challenge), { userId: 'u1', tv: 3 });
  assert.equal(t.readTwoFactorChallenge(challenge + 'x'), null);
  // Un token de sesión (otra clave) no sirve como pase.
  const { generateToken } = require('../src/utils/auth');
  assert.equal(t.readTwoFactorChallenge(generateToken('u1', 'ADMINISTRADOR')), null);
});

test('dirección otpauth para el QR', () => {
  const uri = t.otpauthUri(RFC_SECRET, 'ana@planta.mx', 'Manvik');
  assert.equal(uri, `otpauth://totp/Manvik%3Aana%40planta.mx?secret=${RFC_SECRET}&issuer=Manvik&algorithm=SHA1&digits=6&period=30`);
});
