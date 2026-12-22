// Checks time away: counted and timed by the server, short slips dropped, only their teacher sees it.   node dev/test-away.mjs
import { startTestServer } from './test-lib.mjs';

let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};
const srv = await startTestServer(8794);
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
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const seen = async () => (await out(t1, 'apiTeacherAway', c1.id)).students;

  check('with no reading nothing is counted', (await out(alex, 'apiStudentAway', false, 60)) === false);
  await out(t1, 'apiTeacherStartSession', c1.id, ch.id);
  check('a teacher cannot report as a student', await no(t1, 'apiStudentAway', true, 0));

  await out(alex, 'apiStudentAway', true, 3);
  let s = await seen();
  check('someone who has left shows as away, timed from when they left', s.length === 1 && s[0].name === 'Alex W.' && s[0].away && s[0].times === 1 && s[0].seconds >= 3 && s[0].seconds < 10, s);
  await out(alex, 'apiStudentAway', true, 3);
  check('reporting twice does not count twice', (await seen())[0].times === 1);
  await wait(1200);
  await out(alex, 'apiStudentAway', false, 4);
  s = await seen();
  check('coming back stops the clock', !s[0].away && s[0].times === 1 && s[0].seconds >= 4, s);

  await out(cam, 'apiStudentAway', true, 0);
  await out(cam, 'apiStudentAway', false, 1);
  check('a slip under three seconds is dropped', (await seen()).length === 1);
  await out(cam, 'apiStudentAway', false, 30);
  s = await seen();
  check('a return whose leaving never arrived is still counted', s.length === 2 && s[0].name === 'Cam R.' && s[0].seconds === 30 && !s[0].away, s);
  await out(bea, 'apiStudentAway', false, 30);
  check('a class with no reading counts nothing', (await seen()).length === 2);

  check('another teacher cannot see it', await no(t2, 'apiTeacherAway', c1.id) && await no(t2, 'apiTeacherAwayHistory', c1.id));
  check('a student cannot see it', await no(alex, 'apiTeacherAway', c1.id) && await no(alex, 'apiTeacherAwayHistory', c1.id));
  check('students are never sent it', !JSON.stringify(await out(alex, 'apiStudentSession', 'x', '')).includes('"times"'));

  await out(alex, 'apiStudentAway', true, 10);
  await out(t1, 'apiTeacherSessionControl', c1.id, 'end');
  const past = await out(t1, 'apiTeacherAwayHistory', c1.id);
  const a = past[0].students.find(x => x.name === 'Alex W.');
  check('ending the reading closes anyone still away, and it is kept', past.length === 1 && a.times === 2 && !a.away && a.seconds >= 14, past);

  // old records go in the nightly clean up
  const alexId = JSON.parse(Buffer.from(alex.split('.')[1], 'base64url')).id;
  await srv.admin('/api/collections/aways/records', { class: c1.id, student: alexId, session: 'old', start: 1, end: 9000 });
  check('an old record is listed', (await out(t1, 'apiTeacherAwayHistory', c1.id)).length === 2);
  await srv.admin('/api/crons/ra_away_cleanup', {});
  for (let i = 0; i < 50 && (await out(t1, 'apiTeacherAwayHistory', c1.id)).length > 1; i++) await wait(100);
  check('records older than 60 days are deleted', (await out(t1, 'apiTeacherAwayHistory', c1.id)).length === 1);
} finally {
  srv.stop();
}
console.log(failed ? '\n' + failed + ' check(s) FAILED' : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
