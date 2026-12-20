// A throwaway server with a made-up teacher and class, for trying the screens. Everything is erased when it stops.
//   node dev/demo-server.mjs      then open http://127.0.0.1:8198/
// Fake logins:  teacher  teacher@demo.example / demo-teacher-pass
//               students are printed below (made fresh each start)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { startTestServer, root } from './test-lib.mjs';

const port = Number(process.argv[2]) || 8198;
// Scanned books are read by the OCR service. It starts with the demo if its packages are installed (cd ocr && npm install).
const ocrPort = port + 1;
const ocrKey = 'demo-ocr-key-0123456789abcdef0123456789abcdef';
const haveOcr = fs.existsSync(path.join(root, 'ocr', 'node_modules'));
// A pretend Claude API, so the AI clean-up can be tried without a key. It only fixes a few common reading mistakes.
const aiPort = port + 2;
const fakeAi = http.createServer((req, res) => {
  let raw = '';
  req.on('data', d => { raw += d; });
  req.on('end', () => {
    const request = JSON.parse(raw);
    if (request.output_config.format.schema.properties.chapters) {        // finding chapter breaks: pick out lines that start Part/Chapter
      const rows = String(request.messages[0].content).split('\n').filter(l => /^\d+\|\d+\|/.test(l)).map(l => { const [i, w, ...t] = l.split('|'); return { i: Number(i), t: t.join('|') }; });
      const chapters = rows.filter(r => /^(part|chapter) \S+/i.test(r.t)).map(r => ({ start: r.i, body: r.i + 1, title: r.t, story: true }));
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ chapters: chapters }) }] }));
    }
    const content = request.messages[0].content;
    res.setHeader('content-type', 'application/json');
    if (Array.isArray(content)) {                                   // a page picture: answer with made-up page text
      const n = Number(/Page (\d+) of/.exec(content.find(c => c.type === 'text').text)[1]);
      const page = n % 3 === 2
        ? { blocks: [{ kind: 'heading', text: 'PLACE ' + n }, { kind: 'heading', text: 'PART ' + ['I', 'II', 'III', 'IV', 'V'][Math.floor(n / 3)] }], continues_previous: false, continues_next: false }
        : { blocks: [{ kind: 'paragraph', text: 'Made-up demo text for page ' + n + '. '.repeat(1) + 'The harbour was quiet and the gulls were counted twice before breakfast, as they always were. '.repeat(6) }], continues_previous: false, continues_next: false };
      return res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(page) }], usage: { input_tokens: 2500, output_tokens: 300 } }));
    }
    const paras = JSON.parse(content);
    const fix = p => p.replace(/\bChaptcr\b/g, 'Chapter').replace(/\brn(?=orning)/g, 'm').replace(/\bPart l\b/g, 'Part 1');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ paragraphs: paras.map(fix) }) }] }));
  });
});
await new Promise(r => fakeAi.listen(aiPort, '127.0.0.1', r));
const audioKey = 'demo-audio-key-0123456789abcdef0123456789abcdef';
const audioPort = port + 3;
const srv = await startTestServer(port, null, { env: Object.assign({ RA_AUDIO_KEY: audioKey, RA_AUDIO_URL: 'http://127.0.0.1:' + audioPort, RA_AI_KEY: 'demo-ai-key-0123456789abcdef0123456789', RA_AI_URL: 'http://127.0.0.1:' + aiPort }, haveOcr ? { RA_OCR_KEY: ocrKey, RA_OCR_URL: 'http://127.0.0.1:' + ocrPort } : {}) });
const ocr = haveOcr ? spawn('node', [path.join(root, 'ocr', 'server.mjs')], {
  stdio: 'inherit',
  env: Object.assign({}, process.env, { OCR_PORT: String(ocrPort), OCR_KEY: ocrKey, OCR_ALLOWED: srv.data, OCR_JOBS: fs.mkdtempSync(path.join(os.tmpdir(), 'ra-demo-ocr-')) }),
}) : null;
// The audiobook listener, with a pretend speech model (no GPU needed): a recording named chN.wav "hears" the demo chapter N.
const audio = spawn('node', [path.join(root, 'audio', 'server.mjs')], {
  stdio: 'inherit',
  env: Object.assign({}, process.env, { AUDIO_PORT: String(audioPort), AUDIO_KEY: audioKey, AUDIO_ALLOWED: srv.data, AUDIO_CACHE: fs.mkdtempSync(path.join(os.tmpdir(), 'ra-demo-audio-')), AUDIO_WORKER: JSON.stringify(['node', path.join(root, 'dev', 'fake-audio-worker.mjs')]) }),
});
await srv.admin('/api/collections/teachers/records', { name: 'Demo Teacher', email: 'teacher@demo.example', password: 'demo-teacher-pass', passwordConfirm: 'demo-teacher-pass' });
const teacher = await srv.signIn('teachers', 'teacher@demo.example', 'demo-teacher-pass');
const must = async (name, ...args) => {
  const r = await srv.rpc(teacher, name, ...args);
  if (r.status !== 200) throw new Error(name + ' ' + JSON.stringify(r.data));
  return r.data.result;
};
const cls = await must('apiTeacherAddClass', 'Demo 6A');
const logins = await must('apiTeacherAddStudents', cls.id, 'Test Ann\nTest Bo');
const { demoChapter } = await import('./demo-chapter.mjs');
await must('apiTeacherSaveBook', { title: 'The Harbour Book (made up)', author: 'Demo' }, [1, 2, 3].map(c => ({ title: 'Chapter ' + c, passages: [demoChapter(c)] })));
console.log('Demo server ready on ' + srv.base + '   (class code ' + cls.code + ')');
logins.forEach(l => console.log(l.name + ': ' + l.username + ' / ' + l.password + '   (one-time password: you choose a new one at first sign in)'));
if (!haveOcr) console.log('(Scanned books are off in this demo: run  cd ocr && npm install  first.)');
process.on('SIGINT', () => { audio.kill(); if (ocr) ocr.kill(); fakeAi.close(); srv.stop(); setTimeout(() => process.exit(0), 700); });
