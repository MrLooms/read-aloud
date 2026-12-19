// A throwaway server with a made-up teacher and class, for trying the screens. Everything is erased when it stops.
//   node dev/demo-server.mjs      then open http://127.0.0.1:8198/
// Fake logins:  teacher  teacher@demo.example / demo-teacher-pass
//               students are printed below (made fresh each start)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { startTestServer, root } from './test-lib.mjs';

const port = Number(process.argv[2]) || 8198;
// Scanned books are read by the OCR service. It starts with the demo if its packages are installed (cd ocr && npm install).
const ocrPort = port + 1;
const ocrKey = 'demo-ocr-key-0123456789abcdef0123456789abcdef';
const haveOcr = fs.existsSync(path.join(root, 'ocr', 'node_modules'));
const srv = await startTestServer(port, null, haveOcr ? { env: { RA_OCR_KEY: ocrKey, RA_OCR_URL: 'http://127.0.0.1:' + ocrPort } } : {});
const ocr = haveOcr ? spawn('node', [path.join(root, 'ocr', 'server.mjs')], {
  stdio: 'inherit',
  env: Object.assign({}, process.env, { OCR_PORT: String(ocrPort), OCR_KEY: ocrKey, OCR_ALLOWED: srv.data, OCR_JOBS: fs.mkdtempSync(path.join(os.tmpdir(), 'ra-demo-ocr-')) }),
}) : null;
await srv.admin('/api/collections/teachers/records', { name: 'Demo Teacher', email: 'teacher@demo.example', password: 'demo-teacher-pass', passwordConfirm: 'demo-teacher-pass' });
const teacher = await srv.signIn('teachers', 'teacher@demo.example', 'demo-teacher-pass');
const must = async (name, ...args) => {
  const r = await srv.rpc(teacher, name, ...args);
  if (r.status !== 200) throw new Error(name + ' ' + JSON.stringify(r.data));
  return r.data.result;
};
const cls = await must('apiTeacherAddClass', 'Demo 6A');
const logins = await must('apiTeacherAddStudents', cls.id, 'Test Ann\nTest Bo');
console.log('Demo server ready on ' + srv.base + '   (class code ' + cls.code + ')');
logins.forEach(l => console.log(l.name + ': ' + l.username + ' / ' + l.password + '   (one-time password: you choose a new one at first sign in)'));
if (!haveOcr) console.log('(Scanned books are off in this demo: run  cd ocr && npm install  first.)');
process.on('SIGINT', () => { if (ocr) ocr.kill(); srv.stop(); setTimeout(() => process.exit(0), 700); });
