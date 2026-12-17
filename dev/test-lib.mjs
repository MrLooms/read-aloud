// Starts a throwaway PocketBase for tests. Never touches pb_data.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function startTestServer(port, restoredData, options = {}) {
  // If something already answers here, the tests would talk to that server instead of the throwaway one.
  const busy = await fetch('http://127.0.0.1:' + port + '/api/health').then(() => true, () => false);
  if (busy) throw new Error('Port ' + port + ' is already in use (is a demo or test still running?). Stop it first.');
  const data = restoredData || fs.mkdtempSync(path.join(os.tmpdir(), 'ra-test-'));
  const exe = path.join(root, 'pocketbase.exe');
  const flags = ['--dir=' + data, '--migrationsDir=' + path.join(root, 'pb_migrations'), '--hooksDir=' + path.join(root, 'pb_hooks'), '--publicDir=' + path.join(root, 'pb_public')];
  const password = 'test-only-admin-password';
  if (!restoredData) execFileSync(exe, ['superuser', 'upsert', 'admin@test.example', password, ...flags], { stdio: 'pipe' });
  const child = spawn(exe, ['serve', '--http=127.0.0.1:' + port, '--hooksWatch=false', ...flags], { stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, options.env || {}) });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  const base = 'http://127.0.0.1:' + port;
  const stop = keepData => {
    child.kill();
    if (keepData) return;
    setTimeout(() => { try { fs.rmSync(data, { recursive: true, force: true }); } catch (e) { /* still locked, the temp folder can wait */ } }, 500);
  };

  const rest = async (token, url, body, method) => {
    const res = await fetch(base + url, {
      method: method || (body ? 'POST' : 'GET'),
      headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: token } : {}),
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i > 100) { stop(); throw new Error('The test server did not start.\n' + log); }
    try { if ((await rest('', '/api/health')).status === 200) break; } catch (e) { /* not up yet */ }
    await new Promise(r => setTimeout(r, 100));
  }

  const signIn = async (collection, identity, pass) => {
    const r = await rest('', `/api/collections/${collection}/auth-with-password`, { identity, password: pass });
    if (r.status !== 200) throw new Error('Sign in failed: ' + r.status);
    return r.data.token;
  };
  const adminToken = await signIn('_superusers', 'admin@test.example', password);
  const admin = async (url, body) => {
    const r = await rest(adminToken, url, body);
    if (r.status >= 300) throw new Error(url + ' -> ' + r.status + ' ' + JSON.stringify(r.data));
    return r.data;
  };
  const rpc = (token, name, ...args) => rest(token, '/api/ra/' + name, { args });
  // A student's first sign in with the one-time password on the card: choose a password, then sign in with it.
  // login.password is updated to the chosen one.
  const firstSignIn = async login => {
    const temporary = await signIn('students', login.username, login.password);
    const chosen = 'chosen-' + login.username;
    const r = await rpc(temporary, 'apiStudentSetPassword', chosen, '');
    if (r.status !== 200) throw new Error('Could not choose a password: ' + JSON.stringify(r.data));
    login.password = chosen;
    return signIn('students', login.username, chosen);
  };
  return { base, data, rest, rpc, admin, signIn, firstSignIn, stop, log: () => log };
}
