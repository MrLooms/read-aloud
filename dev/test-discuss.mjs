// Checks Discuss: students send, only their teacher reads, chosen ones go on screen without names.   node dev/test-discuss.mjs
import { startTestServer } from './test-lib.mjs';

let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};
const srv = await startTestServer(8791);
const call = (who, name, ...args) => srv.rpc(who, name, ...args);
const out = async (who, name, ...args) => (await call(who, name, ...args)).data.result;
const no = async (who, name, ...args) => [401, 403, 404].includes((await call(who, name, ...args)).status);

try {
  for (const n of [1, 2]) await srv.admin('/api/collections/teachers/records', { name: 'T' + n, email: 't' + n + '@test.example', password: 'teacher-pass-' + n, passwordConfirm: 'teacher-pass-' + n });
  const t1 = await srv.signIn('teachers', 't1@test.example', 'teacher-pass-1');
  const t2 = await srv.signIn('teachers', 't2@test.example', 'teacher-pass-2');
  const c1 = await out(t1, 'apiTeacherAddClass', 'Period 1');
  const c2 = await out(t1, 'apiTeacherAddClass', 'Period 2');
  const add = async (c, n) => srv.firstSignIn((await out(t1, 'apiTeacherAddStudents', c.id, n))[0]);
  const alex = await add(c1, 'Alex W.'), cam = await add(c1, 'Cam R.'), bea = await add(c2, 'Bea Lee');
  const book = await out(t1, 'apiTeacherSaveBook', { title: 'Harbour' }, [{ title: 'One', passages: ['The gulls circled the reef and Anya counted them twice because counting helped when the wind grew loud over the water.'] }]);
  const ch = (await out(t1, 'apiTeacherBook', book.id)).chapters[0];

  check('nothing can be sent with no reading', (await call(alex, 'apiStudentComment', 'hello', 0)).status === 409);
  await out(t1, 'apiTeacherStartSession', c1.id, ch.id);
  await out(t1, 'apiTeacherStartSession', c2.id, ch.id);
  check('an empty comment is refused', (await call(alex, 'apiStudentComment', '   ', 0)).status === 400);
  check('a very long comment is refused', (await call(alex, 'apiStudentComment', 'x'.repeat(501), 0)).status === 400);
  check('a teacher cannot send as a student', await no(t1, 'apiStudentComment', 'hi', 0));
  const sent = await out(alex, 'apiStudentComment', ' Why does   Anya count? ', 8);
  check('a comment is sent and tidied', sent.body === 'Why does Anya count?', sent);
  await out(cam, 'apiStudentComment', 'No line', -1);

  const inbox = await out(t1, 'apiTeacherComments', c1.id);
  const a = inbox.find(x => x.id === sent.id), b = inbox.find(x => x.id !== sent.id);
  check('the teacher sees names and the line being read', inbox.length === 2 && a.name === 'Alex W.' && a.quote.includes('counted them twice') && a.live && !a.shown && b.quote === '', inbox);
  check('another teacher cannot read them', await no(t2, 'apiTeacherComments', c1.id));
  check('a student cannot read the inbox', await no(alex, 'apiTeacherComments', c1.id));
  check('the other class has none', (await out(t1, 'apiTeacherComments', c2.id)).length === 0);

  const poll = async who => (await out(who, 'apiStudentSession', 'x', '')).discuss;
  let p = await poll(cam);
  check('a student sees only their own, and nothing on screen yet', p.mine.length === 1 && p.mine[0].body === 'No line' && p.shown.length === 0, p);

  check('a student cannot put one on screen', await no(alex, 'apiTeacherCommentShow', c1.id, sent.id, true));
  check('another teacher cannot either', await no(t2, 'apiTeacherCommentShow', c1.id, sent.id, true));
  check('it cannot be shown through another class', await no(t1, 'apiTeacherCommentShow', c2.id, sent.id, true));
  await out(t1, 'apiTeacherCommentShow', c1.id, sent.id, true);
  p = await poll(cam);
  check('classmates see the pick without any name', p.shown.length === 1 && p.shown[0].body === 'Why does Anya count?' && !JSON.stringify(p).includes('Alex'), p);
  check('another class does not see it', (await poll(bea)).shown.length === 0);
  await out(t1, 'apiTeacherCommentShow', c1.id, sent.id, false);
  check('it can be taken off again', (await poll(cam)).shown.length === 0);

  check('a student cannot delete', await no(alex, 'apiTeacherCommentDelete', c1.id, sent.id));
  await out(t1, 'apiTeacherCommentDelete', c1.id, sent.id);
  check('the teacher can delete one', (await out(t1, 'apiTeacherComments', c1.id)).length === 1);

  for (let i = 0; i < 39; i++) await out(cam, 'apiStudentComment', 'n' + i, -1);
  check('one student cannot flood the inbox', (await call(cam, 'apiStudentComment', 'again', -1)).status === 400);

  await out(t1, 'apiTeacherSessionControl', c1.id, 'end');
  const after = await out(t1, 'apiTeacherComments', c1.id);
  check('they are still there after the reading, no longer live', after.length === 40 && after.every(x => !x.live), after.length);
} finally {
  srv.stop();
}
console.log(failed ? '\n' + failed + ' check(s) FAILED' : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
