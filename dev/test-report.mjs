// Checks the class report: what each student did, added up right, within the chosen time, and only for their teacher.   node dev/test-report.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import { startTestServer } from './test-lib.mjs';

let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};
const srv = await startTestServer(8795);
const call = (who, name, ...args) => srv.rpc(who, name, ...args);
const out = async (who, name, ...args) => {
  const r = await call(who, name, ...args);
  if (r.status !== 200) throw new Error(name + ' ' + r.status + ' ' + JSON.stringify(r.data));
  return r.data.result;
};
const no = async (who, name, ...args) => [401, 403, 404].includes((await call(who, name, ...args)).status);

try {
  for (const n of [1, 2]) await srv.admin('/api/collections/teachers/records', { name: 'T' + n, email: 't' + n + '@test.example', password: 'teacher-pass-' + n, passwordConfirm: 'teacher-pass-' + n });
  const t1 = await srv.signIn('teachers', 't1@test.example', 'teacher-pass-1');
  const t2 = await srv.signIn('teachers', 't2@test.example', 'teacher-pass-2');
  const c1 = await out(t1, 'apiTeacherAddClass', 'Period 1');
  const add = async n => srv.firstSignIn((await out(t1, 'apiTeacherAddStudents', c1.id, n))[0]);
  const alex = await add('Alex W.'), cam = await add('Cam R.');
  const book = await out(t1, 'apiTeacherSaveBook', { title: 'Harbour' }, [{ title: 'One', passages: ['The gulls circled the reef and Anya counted them twice because counting helped when the wind grew loud.'] }]);
  const ch = (await out(t1, 'apiTeacherBook', book.id)).chapters[0];
  const mc = await out(t1, 'apiTeacherQuestionSave', book.id, ch.id, { kind: 'mc', prompt: 'What circled?', options: ['gulls', 'crows'], answer: 0 });
  const short = await out(t1, 'apiTeacherQuestionSave', book.id, ch.id, { kind: 'short', prompt: 'Why count?' });
  await out(t1, 'apiTeacherStartSession', c1.id, ch.id);
  await out(t1, 'apiTeacherAsk', c1.id, mc.id);
  await out(t1, 'apiTeacherAsk', c1.id, short.id);
  await out(alex, 'apiStudentAnswer', mc.id, 0);
  await out(alex, 'apiStudentAnswer', short.id, '=1+1, she said "hi"');
  await out(alex, 'apiStudentComment', 'Why the gulls?', 3);
  await out(alex, 'apiStudentReact', 'wonder', 3);
  await out(alex, 'apiStudentDefine', 'reef');
  await out(alex, 'apiStudentAway', false, 20);

  const report = async since => out(t1, 'apiTeacherReport', c1.id, since);
  const r = await report(0);
  const [a, c] = r.students;
  check('every student has a line, in name order', r.students.length === 2 && a.name === 'Alex W.' && c.name === 'Cam R.', r.students.map(s => s.name));
  const picked = a.answers.find(x => x.mc), wrote = a.answers.find(x => !x.mc);
  check('answers come with the question and what was chosen', a.answers.length === 2 && picked.question === 'What circled?' && picked.answer === 'gulls' && picked.correct && picked.chapter === 'One' && wrote.answer.startsWith('=1+1'), a.answers);
  check('comments, reactions, words and time away are there', a.comments[0].body === 'Why the gulls?' && a.reactions.wonder === 1 && a.words.join() === 'reef' && a.away[0].seconds === 20, a);
  check('a student who did nothing has an empty line', !c.answers.length && !c.comments.length && !c.words.length && !c.sketches, c);
  const later = (await report(Date.now() + 60000)).students[0];
  check('only what is inside the chosen time is counted', !later.answers.length && !later.comments.length && !Object.keys(later.reactions).length && !later.words.length && !later.away.length, later);
  const hour = (await report(Date.now() - 3600000)).students[0];
  check('and recent things are inside it', hour.answers.length === 2 && hour.comments.length === 1 && hour.words.length === 1, hour);
  check('another teacher cannot read it', await no(t2, 'apiTeacherReport', c1.id, 0));
  check('a student cannot read it', await no(alex, 'apiTeacherReport', c1.id, 0));

  // the spreadsheet files, made by the page's own code
  const page = { window: {}, document: { addEventListener() {}, querySelector: () => null } };
  vm.runInNewContext(fs.readFileSync(new URL('../pb_public/report.js', import.meta.url), 'utf8'), page);
  const R = page.window.Report;
  const file = R.csv(R.detailRows(r));
  check('words a student typed cannot run as a formula', file.includes('"\'=1+1, she said ""hi"""'), file);
  const totals = R.totalRows(r);
  check('the totals add up', totals.length === 3 && totals[1].slice(0, 5).join() === ['Alex W.', a.username, 2, 1, 1].join() && totals[1][8] === 1, totals[1]);
} catch (e) {
  console.log('FAIL test crashed: ' + (e.stack || e));
  failed++;
} finally {
  srv.stop();
}
console.log(failed ? '\n' + failed + ' check(s) FAILED' : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
