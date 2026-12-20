// The audiobook listener. Listens on this computer only (127.0.0.1), never through the tunnel.
// PocketBase is the only caller: it sends the secret from audio-key.txt in the X-Audio-Key header.
//   node audio/server.mjs                     (the Windows task ReadAloudAudio runs this)
// It hands each recording to a long-running Python worker (audio/transcribe.py --serve, the speech model stays loaded) one at a time,
// and keeps what the worker heard (words with times) until PocketBase collects it. Matching to the book happens in the teacher's browser.
// Settings (environment variables):
//   AUDIO_PORT 8093    AUDIO_KEY / AUDIO_KEY_FILE (default ../audio-key.txt)    AUDIO_ALLOWED (default ../pb_data)
//   AUDIO_CACHE (default ./cache)    AUDIO_WORKER = a JSON list: the command that runs the worker (default: the .venv Python)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
// the speech model is kept inside the project folder, so the background task (which is not you) finds the same copy
if (!env.HF_HOME) env.HF_HOME = path.join(here, '.cache', 'hf');
const PORT = Number(env.AUDIO_PORT) || 8093;
const ALLOWED = path.resolve(env.AUDIO_ALLOWED || path.join(here, '..', 'pb_data'));
const CACHE = path.resolve(env.AUDIO_CACHE || path.join(here, 'cache'));
const KEEP_MS = 24 * 60 * 60 * 1000;
const MAX_QUEUE = 400;
const MAX_FILE = 250 * 1024 * 1024;

let KEY = String(env.AUDIO_KEY || '').trim();
if (!KEY) { try { KEY = fs.readFileSync(env.AUDIO_KEY_FILE || path.join(here, '..', 'audio-key.txt'), 'utf8').trim(); } catch (e) { /* none */ } }
if (KEY.length < 32) {
  console.error('No secret key (audio-key.txt, at least 32 letters). Make it with:  node dev/make-audio-key.mjs');
  process.exit(1);
}
fs.mkdirSync(CACHE, { recursive: true });

const workerCommand = () => {
  if (env.AUDIO_WORKER) return JSON.parse(env.AUDIO_WORKER);
  return [path.join(here, '.venv', 'Scripts', 'python.exe'), path.join(here, 'transcribe.py'), '--serve'];
};

const keyOk = given => {
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(KEY).digest();
  return crypto.timingSafeEqual(a, b);
};

const jobs = new Map();           // id -> { id, state: queued|running|done|failed, message, file, startedAt, finishedAt }
const queue = [];
const resultFile = id => path.join(CACHE, id + '.json');
const inside = file => { const full = path.resolve(file); return full.startsWith(ALLOWED + path.sep) ? full : ''; };

/* ---------- the worker ---------- */

let worker = null, pending = null, lines = null;

function startWorker() {
  const [cmd, ...args] = workerCommand();
  const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  worker = child;
  lines = readline.createInterface({ input: child.stdout });
  lines.on('line', line => {
    let msg; try { msg = JSON.parse(line); } catch (e) { return; }      // the worker may print other things
    if (pending && msg.id === pending.job.id) pending.done(msg);
  });
  const end = why => {
    if (worker === child) worker = null;
    if (pending) pending.done({ id: pending.job.id, ok: false, error: why });
  };
  child.on('error', e => end('The speech listener could not start (' + e.message + '). Run dev\\install-audio.ps1.'));
  child.on('exit', code => end('The speech listener stopped (code ' + code + ').'));
}

const ask = job => new Promise(resolve => {
  pending = { job: job, done: msg => { pending = null; resolve(msg); } };
  if (!worker) startWorker();
  worker.stdin.write(JSON.stringify({ id: job.id, file: job.file, out: resultFile(job.id) }) + '\n');
});

let busy = false;
async function work() {
  if (busy) return;
  const job = queue.shift();
  if (!job) return;
  busy = true;
  job.state = 'running';
  job.startedAt = Date.now();
  try {
    const msg = await ask(job);
    if (msg.ok) { job.state = 'done'; job.finishedAt = Date.now(); }
    else { job.state = 'failed'; job.message = String(msg.error || 'Could not listen to that file.').slice(0, 300); job.finishedAt = Date.now(); }
  } catch (e) {
    job.state = 'failed'; job.message = String(e && e.message || e).slice(0, 300); job.finishedAt = Date.now();
  } finally {
    busy = false;
    setImmediate(work);
  }
}

function forget(id) {
  jobs.delete(id);
  try { fs.rmSync(resultFile(id), { force: true }); } catch (e) { /* none */ }
}
function sweep() {
  const now = Date.now();
  jobs.forEach((job, id) => { if ((job.state === 'done' || job.state === 'failed') && now - (job.finishedAt || now) > KEEP_MS) forget(id); });
  fs.readdirSync(CACHE).forEach(name => { const f = path.join(CACHE, name); try { if (now - fs.statSync(f).mtimeMs > KEEP_MS * 2) fs.rmSync(f); } catch (e) { /* gone */ } });
}
setInterval(sweep, 60 * 60 * 1000).unref();
sweep();

/* ---------- the doorway ---------- */

const send = (res, status, body) => {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store' });
  res.end(text);
};
const readBody = req => new Promise((resolve, reject) => {
  let size = 0; const parts = [];
  req.on('data', c => { size += c.length; if (size > 10000) { reject(new Error('too big')); req.destroy(); } else parts.push(c); });
  req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString() || '{}')); } catch (e) { reject(e); } });
  req.on('error', reject);
});
const publicState = job => ({ state: job.state, message: job.message || '', elapsed: job.startedAt ? Math.round((Date.now() - job.startedAt) / 1000) : 0, ahead: Math.max(0, queue.indexOf(job)) });

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true, queued: queue.length, busy: busy });
    if (!keyOk(req.headers['x-audio-key'])) return send(res, 404, { message: 'Not found.' });
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'jobs') return send(res, 404, { message: 'Not found.' });

    if (req.method === 'POST' && parts.length === 1) {
      const body = await readBody(req);
      const id = String(body.id || '');
      if (!/^[a-z0-9]{6,40}$/i.test(id)) return send(res, 400, { message: 'Bad job id.' });
      if (jobs.has(id)) return send(res, 200, publicState(jobs.get(id)));
      const file = inside(String(body.file || ''));
      if (!file || !fs.existsSync(file)) return send(res, 400, { message: 'That file is not there.' });
      if (fs.statSync(file).size > MAX_FILE) return send(res, 400, { message: 'That file is too big.' });
      if (queue.length >= MAX_QUEUE) return send(res, 429, { message: 'The listener has too many waiting. Try again later.' });
      const job = { id: id, state: 'queued', message: '', file: file };
      jobs.set(id, job);
      queue.push(job);
      setImmediate(work);
      return send(res, 202, publicState(job));
    }

    const job = jobs.get(parts[1] || '');
    if (!job) return send(res, 404, { message: 'No such job.' });
    if (req.method === 'GET' && parts.length === 2) return send(res, 200, publicState(job));
    if (req.method === 'GET' && parts[2] === 'result') {
      if (job.state !== 'done') return send(res, 409, { message: 'Not finished.' });
      const text = fs.readFileSync(resultFile(job.id));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': text.length, 'Cache-Control': 'no-store' });
      return res.end(text);
    }
    if (req.method === 'DELETE' && parts.length === 2) {
      const at = queue.indexOf(job);
      if (at >= 0) queue.splice(at, 1);
      if (job.state !== 'running') forget(job.id);
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { message: 'Not found.' });
  } catch (e) {
    return send(res, 400, { message: 'Bad request.' });
  }
});
server.requestTimeout = 60000;
server.listen(PORT, '127.0.0.1', () => console.log('Audiobook listener on 127.0.0.1:' + PORT));
process.on('exit', () => { if (worker) worker.kill(); });
