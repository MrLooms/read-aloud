// Checks reading a scanned book by sight: PocketBase -> reader service -> a pretend Claude API (no key, no cost).
//   cd ocr && npm install   (once)        then      node dev/test-vision.mjs
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { startTestServer, root } from './test-lib.mjs';

const Ingest = createRequire(import.meta.url)('../pb_public/ingest.js');
const OCR_KEY = 'test-ocr-key-0123456789abcdef0123456789abcdef';
const AI_KEY = 'test-ai-key-0123456789abcdef0123456789';
const OCR_PORT = 8222, FAKE_PORT = 8223, PB_PORT = 8221, OFF_PORT = 8224;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ra-vision-'));
let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const pdf = path.join(scratch, 'parts.pdf');
execFileSync('node', [path.join(root, 'dev', 'make-scanned-pdf.mjs'), pdf, '9', 'good', 'parts'], { stdio: 'pipe' });
const bytes = fs.readFileSync(pdf);

// The pretend API. It never looks at the picture; it answers from the page number in the request.
const para = (n) => 'Mira walked toward the old mill and counted ' + n + ' gulls on the rail, because counting helped when the wind grew loud and the harbour went grey.';
const script = {
  1: { blocks: [{ kind: 'heading', text: 'The Harbour Counters' }], continues_previous: false, continues_next: false },
  2: { blocks: [{ kind: 'heading', text: 'THE HARBOUR, MORNING' }, { kind: 'heading', text: 'PART I' }], continues_previous: false, continues_next: false },
  3: { blocks: [{ kind: 'paragraph', text: para(1) }, { kind: 'paragraph', text: para(2) + ' It was cut at the bottom of the' }], continues_previous: false, continues_next: true },
  4: { blocks: [{ kind: 'paragraph', text: 'page and carried on here.' }, { kind: 'paragraph', text: para(3) }], continues_previous: true, continues_next: false },
  5: { blocks: [{ kind: 'heading', text: 'FIVE YEARS LATER' }, { kind: 'heading', text: 'PART II' }], continues_previous: false, continues_next: false },
  6: { blocks: [{ kind: 'paragraph', text: para(4) }], continues_previous: false, continues_next: false },
  // page 7 always fails
  8: { blocks: [{ kind: 'heading', text: 'THE LONG WAY HOME' }, { kind: 'heading', text: 'PART III' }], continues_previous: false, continues_next: false },
  9: { blocks: [{ kind: 'paragraph', text: para(5) }], continues_previous: false, continues_next: false },
  10: { blocks: [], continues_previous: false, continues_next: false },
};
const seen = [];
const fake = http.createServer((req, res) => {
  let raw = '';
  req.on('data', d => { raw += d; });
  req.on('end', () => {
    const body = JSON.parse(raw);
    const content = body.messages[0].content;
    const image = content.find(c => c.type === 'image');
    const n = Number(/Page (\d+) of/.exec(content.find(c => c.type === 'text').text)[1]);
    seen.push({ key: req.headers['x-api-key'], model: body.model, image: image && image.source.data.slice(0, 4), n: n, body: body });
    res.setHeader('content-type', 'application/json');
    if (req.headers['x-api-key'] !== AI_KEY) { res.statusCode = 401; return res.end('{}'); }
    if (n === 7) { res.statusCode = 500; return res.end('{}'); }
    res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(script[n]) }], usage: { input_tokens: 3000, output_tokens: 200 } }));
  });
});
await new Promise(r => fake.listen(FAKE_PORT, '127.0.0.1', r));

const env = { RA_OCR_KEY: OCR_KEY, RA_OCR_URL: 'http://127.0.0.1:' + OCR_PORT, RA_AI_KEY: AI_KEY, RA_AI_URL: 'http://127.0.0.1:' + FAKE_PORT };
const srv = await startTestServer(PB_PORT, null, { env: env });
const noai = await startTestServer(OFF_PORT, null, { env: { RA_OCR_KEY: OCR_KEY, RA_OCR_URL: 'http://127.0.0.1:' + OCR_PORT } });
const badkey = await startTestServer(8225, null, { env: Object.assign({}, env, { RA_AI_KEY: 'wrong-key-0123456789abcdef0123456789' }) });
let ocr = null;
const upload = async (server, token, mode, model) => {
  const form = new FormData();
  if (mode) form.append('mode', mode);
  if (model) form.append('model', model);
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), 'parts.pdf');
  const res = await fetch(server.base + '/api/ra-ocr', { method: 'POST', headers: { Authorization: token }, body: form });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const waitDone = async (server, token, job, seconds = 120) => {
  for (let i = 0; i < seconds * 2; i++) {
    const r = await server.rpc(token, 'apiTeacherOcrStatus', job);
    if (r.status === 200 && (r.data.result.state === 'done' || r.data.result.state === 'failed')) return r.data.result;
    await sleep(500);
  }
  return { state: 'timeout' };
};

try {
  const tokens = new Map();
  for (const s of [srv, noai, badkey]) {
    await s.admin('/api/collections/teachers/records', { name: 'T', email: 't@test.example', password: 'teacher-pass-1', passwordConfirm: 'teacher-pass-1' });
    tokens.set(s, await s.signIn('teachers', 't@test.example', 'teacher-pass-1'));
  }
  ocr = spawn('node', [path.join(root, 'ocr', 'server.mjs')], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { OCR_PORT: String(OCR_PORT), OCR_KEY: OCR_KEY, OCR_ALLOWED: srv.data, OCR_JOBS: path.join(scratch, 'jobs'), VISION_BACKOFF_MS: '10' }),
  });
  ocr.stderr.on('data', () => {});
  for (let i = 0; i < 100; i++) { if (await fetch('http://127.0.0.1:' + OCR_PORT + '/health').then(r => r.ok, () => false)) break; await sleep(100); }
  // the reader only reads inside one folder; the three test servers have three folders, so run each in turn with the right one
  const restartReader = async (allowed) => {
    ocr.kill(); await sleep(400);
    ocr = spawn('node', [path.join(root, 'ocr', 'server.mjs')], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: Object.assign({}, process.env, { OCR_PORT: String(OCR_PORT), OCR_KEY: OCR_KEY, OCR_ALLOWED: allowed, OCR_JOBS: path.join(scratch, 'jobs'), VISION_BACKOFF_MS: '10' }),
    });
    ocr.stderr.on('data', () => {});
    for (let i = 0; i < 100; i++) { if (await fetch('http://127.0.0.1:' + OCR_PORT + '/health').then(r => r.ok, () => false)) break; await sleep(100); }
  };
  await restartReader(srv.data);

  // --- the key must be set up
  const none = await upload(noai, tokens.get(noai), 'vision', 'haiku');
  check('with no AI key, AI reading is refused with a plain message', none.status === 503 && /not set up/.test(none.data.message), none);

  // --- a normal run with Haiku
  const up = await upload(srv, tokens.get(srv), 'vision', 'haiku');
  check('the scan is accepted for AI reading', up.status === 200 && up.data.job, up);
  const done = await waitDone(srv, tokens.get(srv), up.data.job);
  check('the AI reading finishes', done.state === 'done' && done.pages === 10, done);
  const got = await srv.rpc(tokens.get(srv), 'apiTeacherOcrResult', up.data.job);
  const r = got.data && got.data.result;
  check('the result says it was read by sight, with the model and the usage', r && r.mode === 'vision' && r.model === 'claude-haiku-5-5' && r.usage.input > 0 && r.usage.failed === 1, r && { mode: r.mode, model: r.model, usage: r.usage });
  check('every page picture was sent as a JPEG with the right key and model', seen.length >= 10 && seen.every(x => x.image === '/9j/' && x.key === AI_KEY && x.model === 'claude-haiku-5-5'), seen.map(x => [x.n, x.image, x.model]));
  check('the request asks for no thinking and a JSON schema, and sends no student or teacher details', seen[0].body.thinking.type === 'disabled' && seen[0].body.output_config.format.type === 'json_schema' && !/t@test|teacher/i.test(JSON.stringify(seen[0].body).replace(/data":"[^"]*"/g, '')));
  check('a page that kept failing was tried again, then marked failed', seen.filter(x => x.n === 7).length === 4 && r.pages[6].failed === true, seen.filter(x => x.n === 7).length);

  const paras = Ingest.parasFromVision(r.pages);
  const text = paras.map(p => p.t).join(' | ');
  check('a paragraph cut by a page break is joined', /cut at the bottom of the page and carried on here\./.test(text), text);
  check('the failed page leaves a note and is listed', /\[Page 7 could not be read/.test(text) && paras.failed.join() === '7', paras.failed);
  const d = Ingest.buildDraft(paras, 0);
  const titles = d.chapters.map(c => c.title);
  check('the picture dividers give Part I, II and III with their titles', titles.filter(t => /^Part /.test(t)).join('|') === 'Part I: The Harbour, Morning|Part II: Five Years Later|Part III: The Long Way Home', titles);
  check('the PDF is gone from the server after collecting', (await srv.admin('/api/collections/ocr_jobs/records?perPage=1')).totalItems === 0);

  // --- Sonnet is chosen when asked, and an unknown name falls back to Haiku
  seen.length = 0;
  const son = await upload(srv, tokens.get(srv), 'vision', 'sonnet');
  await waitDone(srv, tokens.get(srv), son.data.job);
  check('Sonnet is used when chosen', seen.length > 0 && seen.every(x => x.model === 'claude-sonnet-5-5'), seen.map(x => x.model));
  await srv.rpc(tokens.get(srv), 'apiTeacherOcrResult', son.data.job);
  seen.length = 0;
  const odd = await upload(srv, tokens.get(srv), 'vision', 'gpt-whatever');
  await waitDone(srv, tokens.get(srv), odd.data.job);
  check('an unknown model name cannot choose a model', seen.length > 0 && seen.every(x => x.model === 'claude-haiku-5-5'), seen.map(x => x.model));
  await srv.rpc(tokens.get(srv), 'apiTeacherOcrResult', odd.data.job);

  // --- a rejected key stops the book with a plain message
  await restartReader(badkey.data);
  const bad = await upload(badkey, tokens.get(badkey), 'vision', 'haiku');
  const badDone = await waitDone(badkey, tokens.get(badkey), bad.data.job);
  check('a rejected key ends the job with a message about ai-key.txt', badDone.state === 'failed' && /ai-key/.test(badDone.message), badDone);
} catch (e) {
  console.log('FAIL test crashed: ' + (e.stack || e));
  failed++;
} finally {
  if (ocr) ocr.kill();
  srv.stop(); noai.stop(); badkey.stop(); fake.close();
  setTimeout(() => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) { /* later */ } }, 1500);
}
console.log(failed ? '\n' + failed + ' check(s) failed' : '\nAll checks passed');
process.exit(failed ? 1 : 0);
