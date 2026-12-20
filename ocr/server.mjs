// The scanned-book reader. Listens on this computer only (127.0.0.1), never through the tunnel.
// PocketBase is the only caller: it sends the secret from ocr-key.txt in the X-Ocr-Key header.
//   node ocr/server.mjs                       (the Windows task ReadAloudOcr runs this)
// Settings (environment variables or flags):
//   OCR_PORT      8095
//   OCR_KEY       the secret itself, or OCR_KEY_FILE = a file holding it (default ../ocr-key.txt)
//   OCR_ALLOWED   the only folder PDFs may be read from: PocketBase's data folder (default ../pb_data)
//   OCR_JOBS      where finished results wait to be collected (default ./jobs); results are deleted after 6 hours
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ocrPdf } from './ocr-lib.mjs';
import { visionPdf } from './vision-lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const PORT = Number(env.OCR_PORT) || 8095;
const ALLOWED = path.resolve(env.OCR_ALLOWED || path.join(here, '..', 'pb_data'));
const JOBS = path.resolve(env.OCR_JOBS || path.join(here, 'jobs'));
const KEEP_MS = 6 * 60 * 60 * 1000;
const MAX_QUEUE = 4;
const MAX_FILE = 120 * 1024 * 1024;

let KEY = String(env.OCR_KEY || '').trim();
if (!KEY) { try { KEY = fs.readFileSync(env.OCR_KEY_FILE || path.join(here, '..', 'ocr-key.txt'), 'utf8').trim(); } catch (e) { /* none */ } }
if (KEY.length < 32) {
  console.error('No secret key (ocr-key.txt, at least 32 letters). Make it with:  node dev/make-ocr-key.mjs');
  process.exit(1);
}
fs.mkdirSync(JOBS, { recursive: true });

const keyOk = (given) => {
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(KEY).digest();
  return crypto.timingSafeEqual(a, b);
};

const jobs = new Map();           // id -> { id, state: queued|running|done|failed, done, pages, message, file, cancelled, startedAt }
const queue = [];
let running = false;
const resultFile = id => path.join(JOBS, id + '.json');

function inside(file) {
  const full = path.resolve(file);
  return full.startsWith(ALLOWED + path.sep) ? full : '';
}

async function work() {
  if (running) return;
  const job = queue.shift();
  if (!job) return;
  running = true;
  job.state = 'running';
  job.startedAt = Date.now();
  try {
    const hooks = { onProgress: p => { job.done = p.done; job.pages = p.pages; }, isCancelled: () => job.cancelled };
    // A "vision" job sends page pictures to the AI (key and model came with the job); otherwise the letters are read here.
    const result = job.vision ? await visionPdf(job.file, Object.assign({ vision: job.vision }, hooks)) : await ocrPdf(job.file, hooks);
    if (!job.cancelled) {
      fs.writeFileSync(resultFile(job.id), JSON.stringify(result));
      job.state = 'done';
      job.finishedAt = Date.now();
    }
  } catch (e) {
    job.state = 'failed';
    job.message = job.cancelled ? 'Cancelled.' : String(e && e.message || e).slice(0, 300);
    console.error('job ' + job.id + ' failed: ' + (e && e.stack || e));
  } finally {
    delete job.vision;                                   // the key is not kept
    running = false;
    setImmediate(work);
  }
}

function sweep() {
  const now = Date.now();
  jobs.forEach((job, id) => {
    if ((job.state === 'done' || job.state === 'failed') && now - (job.finishedAt || job.startedAt || now) > KEEP_MS) forget(id);
  });
  fs.readdirSync(JOBS).forEach(name => {
    const f = path.join(JOBS, name);
    try { if (now - fs.statSync(f).mtimeMs > KEEP_MS) fs.rmSync(f); } catch (e) { /* gone already */ }
  });
}
function forget(id) {
  jobs.delete(id);
  try { fs.rmSync(resultFile(id), { force: true }); } catch (e) { /* none */ }
}
setInterval(sweep, 30 * 60 * 1000).unref();
sweep();

const send = (res, status, body) => {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store' });
  res.end(text);
};
const readBody = (req) => new Promise((resolve, reject) => {
  let size = 0; const parts = [];
  req.on('data', c => { size += c.length; if (size > 10000) { reject(new Error('too big')); req.destroy(); } else parts.push(c); });
  req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString() || '{}')); } catch (e) { reject(e); } });
  req.on('error', reject);
});
const publicState = job => ({ state: job.state, done: job.done || 0, pages: job.pages || 0, message: job.message || '', elapsed: job.startedAt ? Math.round((Date.now() - job.startedAt) / 1000) : 0 });

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true });
    if (!keyOk(req.headers['x-ocr-key'])) return send(res, 404, { message: 'Not found.' });
    const parts = url.pathname.split('/').filter(Boolean);       // ['jobs', id, 'result']
    if (parts[0] !== 'jobs') return send(res, 404, { message: 'Not found.' });

    if (req.method === 'POST' && parts.length === 1) {
      const body = await readBody(req);
      const id = String(body.id || '');
      if (!/^[a-z0-9]{6,40}$/i.test(id)) return send(res, 400, { message: 'Bad job id.' });
      if (jobs.has(id)) return send(res, 200, publicState(jobs.get(id)));
      const file = inside(String(body.file || ''));
      if (!file || !fs.existsSync(file)) return send(res, 400, { message: 'That file is not there.' });
      if (fs.statSync(file).size > MAX_FILE) return send(res, 400, { message: 'That file is too big.' });
      if (queue.length >= MAX_QUEUE) return send(res, 429, { message: 'The reader is busy. Please try again in a few minutes.' });
      const v = body.vision;
      const vision = v && typeof v === 'object' ? { key: String(v.key || ''), url: String(v.url || ''), model: String(v.model || '') } : null;
      if (v && (!vision.key || !/^https?:\/\//.test(vision.url) || !vision.model)) return send(res, 400, { message: 'Bad AI settings.' });
      const job = { id: id, state: 'queued', done: 0, pages: 0, message: '', file: file, cancelled: false, vision: vision };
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
      job.cancelled = true;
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
server.listen(PORT, '127.0.0.1', () => console.log('Scanned-book reader listening on 127.0.0.1:' + PORT));
