import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';

async function freePort() {
  const s = createServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const port = s.address().port;
  await new Promise(resolve => s.close(resolve));
  return port;
}
const hashPassword = password => {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
};
async function start(db, config) {
  const port = await freePort();
  const origin = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port),
      VERCEL: '', TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', GOOGLE_SERVICE_ACCOUNT_JSON: '',
      DB_PATH: db, APP_ORIGIN: origin, ADMIN_EMAIL: 'admin@example.test', ADMIN_PASSWORD_HASH: '',
      ADMIN_PASSWORD: '', ...config },
    stdio: 'ignore',
  });
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
  }
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(origin + '/api/health')).ok) return { origin, stop }; } catch {}
    if (child.exitCode !== null) break;
    await new Promise(r => setTimeout(r, 100));
  }
  await stop();
  throw Error('Isolated test server failed to start');
}
const login = (origin, password) => fetch(origin + '/api/admin/session', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
  body: JSON.stringify({ email: 'admin@example.test', password }),
});
const session = (origin, cookie, method = 'GET') => fetch(origin + '/api/admin/session', { method, headers: { Cookie: cookie, Origin: origin } });

test('real admin API fails closed, logs in with a hash, revokes on logout and invalidates on rotation', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'notes-admin-test-'));
  const db = join(dir, 'isolated.sqlite');
  let app;
  t.after(async () => { await app?.stop(); await rm(dir, { recursive: true, force: true }); });
  const password = 'isolated-test-password-first';
  const nextPassword = 'isolated-test-password-next';
  app = await start(db, { ADMIN_PASSWORD: password });
  assert.equal((await login(app.origin, password)).status, 503, 'plaintext-only configuration fails closed');
  await app.stop();
  app = await start(db, { ADMIN_PASSWORD_HASH: hashPassword(password) });
  assert.equal((await login(app.origin, 'wrong')).status, 401);
  const response = await login(app.origin, password);
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
  const first = cookie.split(';')[0];
  assert.equal((await session(app.origin, first)).status, 200);
  assert.equal((await session(app.origin, first, 'DELETE')).status, 200);
  assert.equal((await session(app.origin, first)).status, 401);
  const issued = await login(app.origin, password);
  assert.equal(issued.status, 200);
  const old = issued.headers.get('set-cookie').split(';')[0];
  await app.stop();
  app = await start(db, { ADMIN_PASSWORD_HASH: hashPassword(nextPassword) });
  assert.equal((await session(app.origin, old)).status, 401);
  assert.equal((await login(app.origin, password)).status, 401);
  assert.equal((await login(app.origin, nextPassword)).status, 200);
});
