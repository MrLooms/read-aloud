// Checks sub codes: a code works once, runs that teacher's classes and nothing more, and stops when told.   node dev/test-sub.mjs
import { startTestServer } from './test-lib.mjs';

let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};
const PORT = 8797;
const srv = await startTestServer(PORT);
const base = 'http://127.0.0.1:' + PORT;
const call = (who, name, ...args) => srv.rpc(who, name, ...args);
const out = async (who, name, ...args) => {
  const r = await call(who, name, ...args);
  if (r.status !== 200) throw new Error(name + ' ' + r.status + ' ' + JSON.stringify(r.data));
  return r.data.result;
};
const asSub = async (token, name, ...args) => {
  const r = await fetch(base + '/api/ra-sub/' + name, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { 'X-Sub-Token': token } : {}), body: JSON.stringify({ args }) });
  return { status: r.status, data: await r.json().catch(() => null) };
};

try {
  for (const n of [1, 2]) await srv.admin('/api/collections/teachers/records', { name: 'T' + n, email: 't' + n + '@test.example', password: 'teacher-pass-' + n, passwordConfirm: 'teacher-pass-' + n });
  const t1 = await srv.signIn('teachers', 't1@test.example', 'teacher-pass-1');
  const t2 = await srv.signIn('teachers', 't2@test.example', 'teacher-pass-2');
  const c1 = await out(t1, 'apiTeacherAddClass', 'Period 1');
  const theirs = await out(t2, 'apiTeacherAddClass', 'Other');
  const alex = await srv.firstSignIn((await out(t1, 'apiTeacherAddStudents', c1.id, 'Alex W.'))[0]);
  const book = await out(t1, 'apiTeacherSaveBook', { title: 'Harbour' }, [{ title: 'One', passages: ['The gulls circled the reef and Anya counted them twice.'] }, { title: 'Two', passages: ['Jules waited.'] }]);
  const [one, two] = (await out(t1, 'apiTeacherBook', book.id)).chapters;

  // something from an earlier reading, which a sub must not see
  await out(t1, 'apiTeacherStartSession', c1.id, one.id);
  await out(alex, 'apiStudentComment', 'from last week', 1);
  await out(alex, 'apiStudentSketchSave', '', 'data:image/png;base64,iVBORw0KGgoAAAA');
  const oldSketch = (await out(t1, 'apiTeacherSketches', c1.id))[0].id;
  await out(t1, 'apiTeacherSessionControl', c1.id, 'end');

  check('a student cannot make a code', [401, 403].includes((await call(alex, 'apiTeacherSubCodeMake')).status));
  const made = await out(t1, 'apiTeacherSubCodeMake');
  check('a code of eight letters and numbers', /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(made.code), made);
  const listed = await out(t1, 'apiTeacherSubCodes');
  check('the list never shows the code', listed.length === 1 && listed[0].state === 'not used yet' && !JSON.stringify(listed).includes(made.code.slice(0, 4)), listed);
  check('a wrong code is refused', (await asSub('', 'signin', 'AAAA-AAAA')).status === 404);
  const inn = await asSub('', 'signin', made.code.toLowerCase().replace('-', ' '));
  const key = inn.data.result && inn.data.result.token;
  check('the right code signs in, however it is typed', inn.status === 200 && key.length > 30 && inn.data.result.ends > Date.now(), inn);
  check('and only once', (await asSub('', 'signin', made.code)).status === 404);
  check('the teacher sees it is in use', (await out(t1, 'apiTeacherSubCodes'))[0].state === 'in use');

  const dash = (await asSub(key, 'apiTeacherDash')).data.result;
  check('the sub sees the classes without their join codes', dash.classes.length === 1 && dash.classes[0].name === 'Period 1' && !('code' in dash.classes[0]) && !dash.owner, dash);
  check('the sub can start a reading', (await asSub(key, 'apiTeacherStartSession', c1.id, one.id, true)).status === 200);
  check('and run it', (await asSub(key, 'apiTeacherSessionControl', c1.id, 'play')).data.result.session.paused === false);
  check('and move on to the next chapter', (await asSub(key, 'apiTeacherSessionControl', c1.id, 'release', two.id, true)).status === 200);
  check('and turn sketching off', (await asSub(key, 'apiTeacherSwitch', c1.id, 'sketch', false)).data.result.sketch === true);
  await asSub(key, 'apiTeacherSwitch', c1.id, 'sketch', true);
  check('not in another teacher’s class', (await asSub(key, 'apiTeacherStartSession', theirs.id, one.id)).status === 404);

  check('comments from before this reading are not shown', (await asSub(key, 'apiTeacherComments', c1.id)).data.result.length === 0);
  check('nor sketches', (await asSub(key, 'apiTeacherSketches', c1.id)).data.result.length === 0 && (await asSub(key, 'apiTeacherSketch', c1.id, oldSketch)).status === 404);
  await out(alex, 'apiStudentComment', 'today', 1);
  const seen = (await asSub(key, 'apiTeacherComments', c1.id)).data.result;
  check('today’s are, and can go on screen', seen.length === 1 && seen[0].body === 'today' && (await asSub(key, 'apiTeacherCommentShow', c1.id, seen[0].id, true)).status === 200, seen);

  for (const name of ['apiTeacherDeleteClass', 'apiTeacherDeleteBook', 'apiTeacherRemoveStudent', 'apiTeacherDeleteStudent', 'apiTeacherResetPassword', 'apiTeacherSetPassword', 'apiTeacherAddStudents', 'apiTeacherRoster', 'apiTeacherBook', 'apiTeacherReport', 'apiTeacherAwayHistory', 'apiTeacherTracker', 'apiTeacherQuestionResults', 'apiTeacherCommentDelete', 'apiTeacherSketchDelete', 'apiTeacherMark', 'apiTeacherAiMark', 'apiTeacherSubCodeMake', 'apiOwnerAccounts', 'apiStudentSession', 'constructor']) {
    const r = await asSub(key, name, c1.id);
    if (r.status !== 403) check('a sub may not call ' + name, false, r);
  }
  check('everything destructive or on record is refused', true);
  check('the key is not a sign-in', [401, 403].includes((await call(key, 'apiTeacherDash')).status));
  check('without a key there is nothing', (await asSub('', 'apiTeacherDash')).status === 401 && (await asSub('x'.repeat(48), 'apiTeacherDash')).status === 401);

  const id = (await out(t1, 'apiTeacherSubCodes'))[0].id;
  check('another teacher cannot cancel it', (await call(t2, 'apiTeacherSubCodeCancel', id)).status === 404);
  await out(t1, 'apiTeacherSubCodeCancel', id);
  check('cancelling signs the sub out', (await asSub(key, 'apiTeacherDash')).status === 401);

  const second = await out(t1, 'apiTeacherSubCodeMake');
  const key2 = (await asSub('', 'signin', second.code)).data.result.token;
  const third = await out(t1, 'apiTeacherSubCodeMake');
  await out(t1, 'apiTeacherSetPassword', 'teacher-pass-1', 'a-new-password-9');
  check('changing the password cancels every sub code', (await asSub(key2, 'apiTeacherDash')).status === 401 && (await asSub('', 'signin', third.code)).status === 404);

  const t1b = await srv.signIn('teachers', 't1@test.example', 'a-new-password-9');
  for (let i = 0; i < 5; i++) await out(t1b, 'apiTeacherSubCodeMake');
  check('only five can be waiting', (await call(t1b, 'apiTeacherSubCodeMake')).status === 400);
  let limited = false;
  for (let i = 0; i < 40 && !limited; i++) limited = (await asSub('', 'signin', 'BBBB-BBBB')).status === 429;
  check('guessing is slowed', limited);
} catch (e) {
  console.log('FAIL test crashed: ' + (e.stack || e));
  failed++;
} finally {
  srv.stop();
}
console.log(failed ? '\n' + failed + ' check(s) FAILED' : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
