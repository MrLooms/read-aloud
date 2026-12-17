// One-time settings for the LIVE server. Run on the server computer after the first start:
//   node dev/server-setup.mjs https://read.learningwithloomer.ca
// Reads dev/server-admin.txt (line 1 = admin email, line 2 = admin password; never committed).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const publicUrl = (process.argv[2] || '').replace(/\/+$/, '');
const BASE = process.env.PB_URL || 'http://127.0.0.1:8094';
if (!/^https:\/\//.test(publicUrl)) {
  console.error('Give the public address, for example:  node dev/server-setup.mjs https://read.learningwithloomer.ca');
  process.exit(1);
}
const [email, password] = readFileSync(join(here, 'server-admin.txt'), 'utf8').split(/\r?\n/).map(s => s.trim());

async function api(url, method, body, token) {
  const res = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${JSON.stringify(data)}`);
  return data;
}

const auth = await api('/api/collections/_superusers/auth-with-password', 'POST', { identity: email, password });
await api('/api/settings', 'PATCH', {
  meta: { appName: 'Read-Aloud', appURL: publicUrl },
  backups: { cron: '0 3 * * *', cronMaxKeep: 14 },
  trustedProxy: { headers: ['CF-Connecting-IP'], useLeftmostIP: false },
  logs: { maxDays: 5, minLevel: 0, logIP: false, logAuthId: false },
  // A whole class shares one internet address, so these limits are generous.
  rateLimits: { enabled: true, rules: [
    { label: '*:auth', audience: '', duration: 60, maxRequests: 150 },
    { label: '/api/', audience: '', duration: 10, maxRequests: 5000 },
  ] },
}, auth.token);
console.log('Done: address, nightly backups (keeps 14), rate limits, and no visitor addresses in the logs.');
