// Checks the class switches: sketching and word meanings can be turned off and on.   node dev/test-switches.mjs
import { startTestServer } from './test-lib.mjs';

let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};
const srv = await startTestServer(8798);
const call = (who, name, ...args) => srv.rpc(who, name, ...args);
const out = async (who, name, ...args) => {
  const r = await call(who, name, ...args);
  if (r.status !== 200) throw new Error(name + ' ' + r.status + ' ' + JSON.stringify(r.data));
  return r.data.result;
};

try {
  for (const n of [1, 2]) await srv.admin('/api/collections/teachers/records', { name: 'T' + n, email: 't' + n + '@test.example', password: 'teacher-pass-' + n, passwordConfirm: 'teacher-pass-' + n });
  const t1 = await srv.signIn('teachers', 't1@test.example', 'teacher-pass-1');
  const t2 = await srv.signIn('teachers', 't2@test.example', 'teacher-pass-2');
  const c1 = await out(t1, 'apiTeacherAddClass', 'Period 1');
  const alex = await srv.firstSignIn((await out(t1, 'apiTeacherAddStudents', c1.id, 'Alex W.'))[0]);
  const book = await out(t1, 'apiTeacherSaveBook', { title: 'Harbour' }, [{ title: 'One', passages: ['The gulls circled the reef and Anya counted them twice.'] }]);
  const [one] = (await out(t1, 'apiTeacherBook', book.id)).chapters;
  await out(t1, 'apiTeacherStartSession', c1.id, one.id);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAA';

  check('both start on', !(await out(alex, 'apiStudentSession', '')).off.sketch && !(await out(t1, 'apiTeacherSession', c1.id)).off.words);
  check('both work', (await call(alex, 'apiStudentSketchSave', '', png)).status === 200 && (await call(alex, 'apiStudentDefine', 'circled')).status === 200);
  check('a student cannot flip them', [401, 403].includes((await call(alex, 'apiTeacherSwitch', c1.id, 'sketch', false)).status));
  check('nor another teacher', (await call(t2, 'apiTeacherSwitch', c1.id, 'sketch', false)).status === 404);
  check('only the known ones', (await call(t1, 'apiTeacherSwitch', c1.id, 'joinLocked', false)).status === 400);

  await out(t1, 'apiTeacherSwitch', c1.id, 'sketch', false);
  await out(t1, 'apiTeacherSwitch', c1.id, 'words', false);
  const seen = (await out(alex, 'apiStudentSession', '')).off;
  check('the student page is told', seen.sketch && seen.words, seen);
  check('no sketches get in', (await call(alex, 'apiStudentSketchSave', '', png)).status === 403);
  check('no tablet can be linked', (await call(alex, 'apiStudentPadCode')).status === 403);
  check('no meanings are given', (await call(alex, 'apiStudentDefine', 'counted')).status === 403);
  check('what was sent is kept', (await out(t1, 'apiTeacherSketches', c1.id)).length === 1);

  await out(t1, 'apiTeacherSessionControl', c1.id, 'end');
  await out(t1, 'apiTeacherStartSession', c1.id, one.id);
  check('they stay off for the next reading', (await out(t1, 'apiTeacherSession', c1.id)).off.sketch === true);
  await out(t1, 'apiTeacherSwitch', c1.id, 'sketch', true);
  await out(t1, 'apiTeacherSwitch', c1.id, 'words', true);
  check('and come back', (await call(alex, 'apiStudentSketchSave', '', png)).status === 200 && (await call(alex, 'apiStudentDefine', 'counted')).status === 200);
} catch (e) {
  console.log('FAIL test crashed: ' + (e.stack || e));
  failed++;
} finally {
  srv.stop();
}
console.log(failed ? '\n' + failed + ' check(s) FAILED' : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
