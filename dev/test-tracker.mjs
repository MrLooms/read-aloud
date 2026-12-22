// Checks the character and place tracker: notes stay with the student and the book, only they and their teacher see them.   node dev/test-tracker.mjs
import { startTestServer } from './test-lib.mjs';

let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};
const srv = await startTestServer(8796);
const call = (who, name, ...args) => srv.rpc(who, name, ...args);
const out = async (who, name, ...args) => {
  const r = await call(who, name, ...args);
  if (r.status !== 200) throw new Error(name + ' ' + r.status + ' ' + JSON.stringify(r.data));
  return r.data.result;
};
const status = async (who, name, ...args) => (await call(who, name, ...args)).status;
const no = async (who, name, ...args) => [401, 403, 404].includes(await status(who, name, ...args));

try {
  for (const n of [1, 2]) await srv.admin('/api/collections/teachers/records', { name: 'T' + n, email: 't' + n + '@test.example', password: 'teacher-pass-' + n, passwordConfirm: 'teacher-pass-' + n });
  const t1 = await srv.signIn('teachers', 't1@test.example', 'teacher-pass-1');
  const t2 = await srv.signIn('teachers', 't2@test.example', 'teacher-pass-2');
  const c1 = await out(t1, 'apiTeacherAddClass', 'Period 1');
  const add = async n => srv.firstSignIn((await out(t1, 'apiTeacherAddStudents', c1.id, n))[0]);
  const alex = await add('Alex W.'), cam = await add('Cam R.');
  const save = async title => {
    const b = await out(t1, 'apiTeacherSaveBook', { title: title }, [{ title: 'One', passages: ['The gulls circled the reef and Anya counted them twice because counting helped when the wind grew loud.'] }, { title: 'Two', passages: ['Jules waited at the harbour.'] }]);
    return (await out(t1, 'apiTeacherBook', b.id)).chapters;
  };
  const [one, two] = await save('Harbour'), [other] = await save('Another');

  check('with no reading there is nothing to note', (await status(alex, 'apiStudentTrackerAdd', 'character', 'Anya', '', 3)) === 409);
  await out(t1, 'apiTeacherStartSession', c1.id, one.id);
  check('a teacher cannot note as a student', await no(t1, 'apiStudentTrackerAdd', 'character', 'Anya', '', 3));
  for (const [kind, name, note] of [['animal', 'Gull', ''], ['character', '  ', 'x'], ['character', 'N'.repeat(61), ''], ['character', 'Anya', 'n'.repeat(301)]])
    check('refused: ' + kind + ' ' + name.slice(0, 12), (await status(alex, 'apiStudentTrackerAdd', kind, name, note, 3)) === 400);

  let list = await out(alex, 'apiStudentTrackerAdd', 'character', 'Anya', 'Counts gulls', 3);
  check('a note is kept with the chapter and the words being read', list.length === 1 && list[0].name === 'Anya' && list[0].chapter === 'One' && list[0].quote.includes('gulls'), list);
  list = await out(alex, 'apiStudentTrackerAdd', 'character', ' anya ', 'Likes order', -1);
  check('the same name keeps its first spelling', list.length === 2 && list[1].name === 'Anya' && list[1].quote === '', list);
  await out(alex, 'apiStudentTrackerAdd', 'place', 'The reef', '', 3);
  check('a classmate does not see it', (await out(cam, 'apiStudentTracker')).length === 0);
  check('a classmate cannot delete it', await no(cam, 'apiStudentTrackerDelete', list[0].id));

  await out(t1, 'apiTeacherSessionControl', c1.id, 'release', two.id);
  check('notes carry on into the next chapter', (await out(alex, 'apiStudentTracker')).length === 3);
  await out(t1, 'apiTeacherStartSession', c1.id, other.id);
  check('another book has its own notes', (await out(alex, 'apiStudentTracker')).length === 0);

  const seen = await out(t1, 'apiTeacherTracker', c1.id);
  check('the teacher sees them with names and the book', seen.length === 3 && seen.every(x => x.student === 'Alex W.' && x.book === 'Harbour'), seen);
  check('another teacher cannot', await no(t2, 'apiTeacherTracker', c1.id) && await no(t2, 'apiTeacherTrackerDelete', c1.id, seen[0].id));
  check('a student cannot use the teacher list', await no(alex, 'apiTeacherTracker', c1.id));
  const report = await out(t1, 'apiTeacherReport', c1.id, 0);
  check('the class report counts them', report.students[0].tracked.length === 3, report.students[0].tracked);
  await out(t1, 'apiTeacherTrackerDelete', c1.id, seen[0].id);
  await out(t1, 'apiTeacherStartSession', c1.id, one.id);
  list = await out(alex, 'apiStudentTracker');
  check('a note the teacher deletes is gone', list.length === 2, list);
  check('a student can delete their own', (await out(alex, 'apiStudentTrackerDelete', list[0].id)).length === 1);
} catch (e) {
  console.log('FAIL test crashed: ' + (e.stack || e));
  failed++;
} finally {
  srv.stop();
}
console.log(failed ? '\n' + failed + ' check(s) FAILED' : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
