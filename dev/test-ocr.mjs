// Checks reading a scanned book on the server: the PDF goes to PocketBase, the OCR service reads it, the browser collects lines.
//   cd ocr && npm install     (once)        then      node dev/test-ocr.mjs      (takes about a minute)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { startTestServer, root } from './test-lib.mjs';
import { story } from './sample-story.mjs';

const Ingest = createRequire(import.meta.url)('../pb_public/ingest.js');
const KEY = 'test-ocr-key-0123456789abcdef0123456789abcdef';
const OCR_PORT = 8200;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ra-ocr-'));
let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const pdf = path.join(scratch, 'scan.pdf');
execFileSync('node', [path.join(root, 'dev', 'make-scanned-pdf.mjs'), pdf, '9'], { stdio: 'pipe' });
const bytes = fs.readFileSync(pdf);

const srv = await startTestServer(8199, null, { env: { RA_OCR_KEY: KEY, RA_OCR_URL: 'http://127.0.0.1:' + OCR_PORT } });
const off = await startTestServer(8201);                       // a server with no key: scanned books are off
let ocr = null;
const upload = async (server, token, data, name, type) => {
  const form = new FormData();
  form.append('file', new Blob([data], { type: type || 'application/pdf' }), name || 'book.pdf');
  const res = await fetch(server.base + '/api/ra-ocr', { method: 'POST', headers: token ? { Authorization: token } : {}, body: form });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const call = (token, name, ...args) => srv.rpc(token, name, ...args);
const count = async (collection) => (await srv.admin('/api/collections/' + collection + '/records?perPage=1')).totalItems;
const waitDone = async (token, job, seconds = 150) => {
  for (let i = 0; i < seconds; i++) {
    const r = await call(token, 'apiTeacherOcrStatus', job);
    if (r.status === 200 && (r.data.result.state === 'done' || r.data.result.state === 'failed')) return r.data.result;
    await sleep(1000);
  }
  return { state: 'timeout' };
};

try {
  for (const s of [srv, off]) {
    await s.admin('/api/collections/teachers/records', { name: 'Owner T', email: 'owner@test.example', password: 'owner-pass-1', passwordConfirm: 'owner-pass-1' });
  }
  const t1 = await srv.signIn('teachers', 'owner@test.example', 'owner-pass-1');
  await srv.admin('/api/collections/teachers/records', { name: 'Other T', email: 'other@test.example', password: 'other-pass-1', passwordConfirm: 'other-pass-1' });
  const t2 = await srv.signIn('teachers', 'other@test.example', 'other-pass-1');
  const cls = (await call(t1, 'apiTeacherAddClass', 'Period 1')).data.result;
  const student = await srv.firstSignIn((await call(t1, 'apiTeacherAddStudents', cls.id, 'Alex Wahl')).data.result[0]);
  const offToken = await off.signIn('teachers', 'owner@test.example', 'owner-pass-1');

  // --- off, and who may use it
  const nokey = await upload(off, offToken, bytes);
  check('with no key the upload says scanned books are off', nokey.status === 503 && /not set up/.test(nokey.data.message), nokey);
  check('a student cannot upload', [401, 403].includes((await upload(srv, student, bytes)).status));
  check('signed-out upload is refused', [401, 403].includes((await upload(srv, '', bytes)).status));

  // --- the service must be running
  const down = await upload(srv, t1, bytes);
  check('with the reader not running the upload says so, and nothing is kept', down.status === 503 && /not running/.test(down.data.message) && (await count('ocr_jobs')) === 0, down);

  ocr = spawn('node', [path.join(root, 'ocr', 'server.mjs')], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { OCR_PORT: String(OCR_PORT), OCR_KEY: KEY, OCR_ALLOWED: srv.data, OCR_JOBS: path.join(scratch, 'jobs') }),
  });
  let ocrLog = '';
  ocr.stdout.on('data', d => { ocrLog += d; });
  ocr.stderr.on('data', d => { ocrLog += d; });
  for (let i = 0; i < 100; i++) {
    if (await fetch('http://127.0.0.1:' + OCR_PORT + '/health').then(r => r.ok, () => false)) break;
    await sleep(100);
  }
  const direct = (p, method, key, body) => fetch('http://127.0.0.1:' + OCR_PORT + p, { method: method || 'GET', headers: { 'X-Ocr-Key': key === undefined ? KEY : key, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  check('the reader answers its health check', (await direct('/health', 'GET', '')).status === 200);
  check('the reader refuses a wrong key', (await direct('/jobs/abc123', 'GET', 'wrong')).status === 404);
  const outside = path.join(scratch, 'outside.pdf'); fs.writeFileSync(outside, bytes);
  check('the reader refuses a file outside PocketBase\'s folder', (await direct('/jobs', 'POST', KEY, { id: 'abcdef12', file: outside })).status === 400);

  // --- not a PDF
  const text = await upload(srv, t1, Buffer.from('just some text, not a pdf'), 'book.pdf', 'text/plain');
  check('a file that is not a PDF is refused', text.status === 400, text);

  // --- a PDF that cannot be read
  const junk = await upload(srv, t1, Buffer.from('%PDF-1.4\nthis is not really a pdf\n'), 'junk.pdf');
  check('a broken PDF is accepted for reading', junk.status === 200, junk);
  const junkResult = await waitDone(t1, junk.data.job, 30);
  check('a broken PDF ends as failed with a plain message', junkResult.state === 'failed' && /could not be read/.test(junkResult.message), junkResult);
  const junk2 = await upload(srv, t1, Buffer.from('%PDF-1.4\nnot a pdf either\n'), 'junk2.pdf');
  const third = await upload(srv, t1, Buffer.from('%PDF-1.4\nnor this\n'), 'junk3.pdf');
  check('a teacher cannot have more than 2 scans waiting', junk2.status === 200 && third.status === 429, [junk2.status, third.status]);
  for (const j of [junk.data.job, junk2.data.job]) await call(t1, 'apiTeacherOcrCancel', j);
  check('cancelling removes the PDF from the server', (await count('ocr_jobs')) === 0);

  // --- a real scan
  const up = await upload(srv, t1, bytes, 'scan.pdf');
  check('the scanned book is accepted', up.status === 200 && up.data.job, up);
  const job = up.data.job;
  const stored = path.join(srv.data, 'storage');
  check('another teacher cannot see the scan', (await call(t2, 'apiTeacherOcrStatus', job)).status === 404);
  check('another teacher cannot collect the scan', (await call(t2, 'apiTeacherOcrResult', job)).status === 404);
  check('a student cannot ask about a scan', (await call(student, 'apiTeacherOcrStatus', job)).status === 403);
  const early = await call(t1, 'apiTeacherOcrResult', job);
  check('collecting before it is finished is refused or already done', early.status === 409 || early.status === 200 || early.status === 503, early.status);
  const first = early.status === 200 ? early : null;
  const done = first ? { state: 'done', pages: 0 } : await waitDone(t1, job);
  check('the reader finishes the book', done.state === 'done', done);
  check('it reports the page count', first || done.pages === 7, done);
  const got = first || await call(t1, 'apiTeacherOcrResult', job);
  check('the result holds a page of lines per page', got.status === 200 && got.data.result.pages.length === 7 && got.data.result.pages.slice(1).every(p => p.lines.length > 5), got.status);

  const pages = got.data.result.pages;
  const paras = Ingest.paragraphsFromPages(Ingest.stripRunning(pages));
  const draft = Ingest.buildDraft(paras, 300);
  check('chapters are found in the scan', draft.found && draft.chapters.filter(c => /^Chapter \d/.test(c.title)).length === 3, draft.chapters.map(c => c.title));
  check('chapter titles are read', draft.chapters.some(c => /The Lighthouse/.test(c.title)), draft.chapters.map(c => c.title));
  const expected = story(9).flatMap(c => c.paragraphs).join(' ').split(/\s+/);
  const readWords = draft.chapters.filter(c => c.include).flatMap(c => c.passages).join(' ').split(/\s+/);
  const bag = new Map();
  readWords.forEach(w => bag.set(w, (bag.get(w) || 0) + 1));
  let hit = 0;
  expected.forEach(w => { if (bag.get(w) > 0) { bag.set(w, bag.get(w) - 1); hit++; } });
  check('at least 97% of the words are read right', hit / expected.length >= 0.97, { hit, total: expected.length });
  check('running titles and page numbers are removed', !draft.chapters.some(c => c.passages.some(p => /Harbour Counters/.test(p))));

  // --- cleaned up
  check('the PDF record is gone after collecting', (await count('ocr_jobs')) === 0);
  const leftovers = fs.existsSync(stored) ? fs.readdirSync(stored, { recursive: true }).filter(f => /\.pdf$/i.test(f)) : [];
  check('the PDF file is gone from PocketBase\'s storage', leftovers.length === 0, leftovers);
  // --- chapters marked by picture pages ("PART I" in white letters on a grey band over a textured picture)
  {
    const partsPdf = path.join(scratch, 'parts.pdf');
    execFileSync('node', [path.join(root, 'dev', 'make-scanned-pdf.mjs'), partsPdf, '9', 'good', 'parts'], { stdio: 'pipe' });
    const { ocrPdf } = await import('../ocr/ocr-lib.mjs');
    const read = await ocrPdf(partsPdf);
    const d = Ingest.buildDraft(Ingest.paragraphsFromPages(Ingest.stripRunning(read.pages)), 0);
    const titles = d.chapters.map(c => c.title);
    check('divider pictures give three Part chapters', d.found && titles.length === 3 && titles.every(t => /^Part /.test(t)), titles);
    check('the line above each Part belongs to that Part', /Harbour/i.test(titles[0]) && /Later/i.test(titles[1]), titles);
    check('each Part holds its own story text', d.chapters.every(c => Ingest.words(c.passages.join(' ')) > 900), d.chapters.map(c => Ingest.words(c.passages.join(' '))));
  }
  check('collecting twice does not work', (await call(t1, 'apiTeacherOcrResult', job)).status === 404);
  check('the reader forgot the result', (await direct('/jobs/' + job)).status === 404);
} catch (e) {
  console.log('FAIL test crashed: ' + (e.stack || e));
  failed++;
} finally {
  if (ocr) ocr.kill();
  srv.stop(); off.stop();
  setTimeout(() => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) { /* later */ } }, 1500);
}
console.log(failed ? '\n' + failed + ' check(s) failed' : '\nAll checks passed');
process.exit(failed ? 1 : 0);
