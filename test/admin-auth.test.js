import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, scryptSync } from 'node:crypto';
import { readAdminConfig, verifyAdminCredentials, digestAdminToken, parseAdminCookie } from '../server/admin-auth.js';

const makeEnv = (password, email = 'admin@example.test') => {
  const salt = randomBytes(16).toString('hex');
  return { ADMIN_EMAIL: email, ADMIN_PASSWORD_HASH: salt + ':' + scryptSync(password, salt, 64).toString('hex') };
};

test('admin config requires a valid hash; plaintext and fallback are not accepted', () => {
  assert.equal(readAdminConfig({}), null);
  assert.equal(readAdminConfig({ ADMIN_EMAIL: 'admin@example.test', ADMIN_PASSWORD: 'test-only-string' }), null);
  assert.equal(readAdminConfig({ ADMIN_EMAIL: 'admin@example.test', ADMIN_PASSWORD_HASH: 'invalid' }), null);
  assert.equal(readAdminConfig({ ADMIN_PASSWORD_HASH: makeEnv('test-only-long-password').ADMIN_PASSWORD_HASH }), null);
});

test('hash verification uses the configured identity and rejects malformed inputs', async () => {
  const password = 'test-only-unique-password';
  const config = readAdminConfig(makeEnv(password));
  assert.equal(await verifyAdminCredentials(config, '  ADMIN@EXAMPLE.TEST ', password), true);
  assert.equal(await verifyAdminCredentials(config, 'admin@example.test', 'wrong'), false);
  assert.equal(await verifyAdminCredentials(config, 'other@example.test', password), false);
  assert.equal(await verifyAdminCredentials(config, null, password), false);
  assert.equal(await verifyAdminCredentials(config, 'admin@example.test', {}), false);
  assert.equal(await verifyAdminCredentials(config, 'admin@example.test', 'x'.repeat(1025)), false);
  assert.equal(await verifyAdminCredentials(null, 'admin@example.test', password), false);
});

test('token lookups are bound to the credential and invalidate legacy sessions', () => {
  const first = readAdminConfig(makeEnv('test-only-first-password'));
  const rotated = readAdminConfig(makeEnv('test-only-next-password'));
  const token = randomBytes(32).toString('base64url');
  assert.equal(digestAdminToken(first, token), digestAdminToken(first, token));
  assert.notEqual(digestAdminToken(first, token), digestAdminToken(rotated, token));
  assert.notEqual(digestAdminToken(first, token), createHash('sha256').update(token).digest('hex'));
});

test('cookie parsing accepts only a well-formed generated token', () => {
  const token = randomBytes(32).toString('base64url');
  assert.equal(parseAdminCookie('a=1; inuguration_admin=' + token), token);
  assert.equal(parseAdminCookie('inuguration_admin=%E0%A4%A'), '');
  assert.equal(parseAdminCookie('inuguration_admin=short'), '');
  assert.equal(parseAdminCookie(undefined), '');
});
