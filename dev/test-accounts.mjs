// Checks the Phase 0 account rules against a throwaway server.   node dev/test-accounts.mjs
import { startTestServer } from './test-lib.mjs';

const srv = await startTestServer(8195);
let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra ? '  ' + JSON.stringify(extra) : ''));
  if (!ok) failed++;
};
const call = async (token, name, ...args) => srv.rpc(token, name, ...args);

try {
  // --- owner, invites, sign-up
  await srv.admin('/api/collections/teachers/records', { name: 'Owner T', email: 'owner@test.example', password: 'owner-pass-1', passwordConfirm: 'owner-pass-1' });
  const owner = await srv.signIn('teachers', 'owner@test.example', 'owner-pass-1');
  const me = await call(owner, 'apiMe');
  check('first teacher is the owner', me.data.result.owner === true, me.data);

  const inv = await call(owner, 'apiOwnerMakeInvite', 'for Ms Other');
  const code = inv.data.result.invites[0].code;
  check('owner makes an invite code', /^[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(code), inv.data);

  const bad = await srv.rest('', '/api/ra-signup', { code: 'WRONG-CODE', name: 'X Y', email: 'x@test.example', password: 'longenough1' });
  check('wrong invite code is refused', bad.status === 400, bad);
  const shortPass = await srv.rest('', '/api/ra-signup', { code, name: 'Other Teacher', email: 'other@test.example', password: 'short' });
  check('short teacher password is refused', shortPass.status === 400, shortPass);
  const good = await srv.rest('', '/api/ra-signup', { code: code.toLowerCase().replace('-', ''), name: 'Other Teacher', email: 'other@test.example', password: 'other-pass-1' });
  check('sign-up works, and the code can be typed small without the dash', good.status === 200, good);
  const again = await srv.rest('', '/api/ra-signup', { code, name: 'Third', email: 'third@test.example', password: 'third-pass-1' });
  check('an invite code works only once', again.status === 400, again);

  const other = await srv.signIn('teachers', 'other@test.example', 'other-pass-1');
  const otherMe = await call(other, 'apiMe');
  check('second teacher is not the owner', otherMe.data.result.owner === false, otherMe.data);
  const noOwner = await call(other, 'apiOwnerAccounts');
  check('a non-owner cannot see accounts', noOwner.status === 403, noOwner);

  // --- classes and students
  const cls = (await call(owner, 'apiTeacherAddClass', 'Period 1')).data.result;
  check('class gets a 6-letter join code', /^[A-Z2-9]{6}$/.test(cls.code), cls);
  const dup = await call(owner, 'apiTeacherAddClass', 'Period 1');
  check('duplicate class name is refused', dup.status === 400, dup);

  const logins = (await call(owner, 'apiTeacherAddStudents', cls.id, 'Alex Wahl\nWahl, Sam\n\nrio')).data.result;
  check('three students made', logins.length === 3, logins);
  check('names shortened to first name and last initial', logins[0].name === 'Alex W.' && logins[1].name === 'Sam W.' && logins[2].name === 'Rio', logins);
  check('usernames are initials plus 4 digits', /^aw\d{4}$/.test(logins[0].username), logins[0]);
  check('passwords are 8 characters', logins.every(l => l.password.length === 8), logins);

  // a student signs in, must change password first
  const s1 = await srv.signIn('students', logins[0].username, logins[0].password);
  const s1me = await call(s1, 'apiMe');
  check('new student must change password', s1me.data.result.mustChange === true, s1me.data);
  const blocked = await call(s1, 'apiStudentFindClass', cls.code);
  check('student cannot use the app before choosing a password', blocked.status === 403, blocked);
  const same = await call(s1, 'apiStudentSetPassword', logins[0].password, '');
  check('new password must differ from the old one', same.status === 400, same);
  const sameAsName = await call(s1, 'apiStudentSetPassword', logins[0].username, '');
  check('password cannot equal username', sameAsName.status === 400, sameAsName);
  const set = await call(s1, 'apiStudentSetPassword', 'my-new-password', '');
  check('student chooses a password', set.status === 200, set);
  const s1again = await srv.signIn('students', logins[0].username, 'my-new-password');
  check('student signs in with the chosen password', !!s1again);
  check('student now sees their class', (await call(s1again, 'apiMe')).data.result.className === 'Period 1');

  // --- privacy between teachers and between roles
  const otherRoster = await call(other, 'apiTeacherRoster', cls.id);
  check("another teacher cannot see my class", otherRoster.status === 404, otherRoster);
  const otherReset = await call(other, 'apiTeacherResetPassword', (await call(owner, 'apiTeacherRoster', cls.id)).data.result.students[0].id);
  check("another teacher cannot reset my student's password", otherReset.status === 404, otherReset);
  const studentAsTeacher = await call(s1again, 'apiTeacherDash');
  check('a student cannot call teacher functions', studentAsTeacher.status === 403, studentAsTeacher);
  const rawList = await srv.rest(s1again, '/api/collections/students/records');
  check('collections are locked to the browser', rawList.status === 403 || rawList.status === 400, rawList);
  const anon = await srv.rest('', '/api/ra/apiMe', { args: [] });
  check('signing in is required', anon.status === 401 || anon.status === 403 || anon.status === 400, anon);
  const unknown = await call(owner, 'apiNotAThing');
  check('unknown function is 404', unknown.status === 404, unknown);

  // --- reset, remove, restore, join
  const roster = (await call(owner, 'apiTeacherRoster', cls.id)).data.result;
  const first = roster.students.find(s => s.username === logins[0].username);
  const reset = await call(owner, 'apiTeacherResetPassword', first.id);
  check('teacher resets a password', reset.status === 200 && reset.data.result.password.length === 8, reset);
  let oldWorks = true;
  try { await srv.signIn('students', logins[0].username, 'my-new-password'); } catch (e) { oldWorks = false; }
  check('old password stops working after a reset', !oldWorks);

  await call(owner, 'apiTeacherRemoveStudent', first.id);
  const after = (await call(owner, 'apiTeacherRoster', cls.id)).data.result;
  check('removed student is listed as removed', after.removed.length === 1 && after.students.length === 2, after);
  const cls2 = (await call(owner, 'apiTeacherAddClass', 'Period 2')).data.result;
  const restored = await call(owner, 'apiTeacherRestoreStudent', first.id, cls2.id);
  check('removed student can be put in another class', restored.status === 200, restored);

  const s2 = await srv.firstSignIn(logins[1]);
  const find = await call(s2, 'apiStudentFindClass', cls2.code);
  check('student finds a class of the same teacher by code', find.status === 200 && find.data.result.name === 'Period 2', find);
  await call(owner, 'apiTeacherSetJoinLocked', cls2.id, true);
  const locked = await call(s2, 'apiStudentJoinClass', cls2.code);
  check('locked class refuses joins', locked.status === 400, locked);
  await call(owner, 'apiTeacherSetJoinLocked', cls2.id, false);
  const joined = await call(s2, 'apiStudentJoinClass', cls2.code);
  check('student joins by code', joined.status === 200, joined);
  const otherCls = (await call(other, 'apiTeacherAddClass', 'Elsewhere')).data.result;
  const foreign = await call(s2, 'apiStudentFindClass', otherCls.code);
  check("a code for another teacher's class looks wrong", foreign.status === 400, foreign);

  // --- delete class, remove teacher
  const wrongName = await call(owner, 'apiTeacherDeleteClass', cls2.id, 'nope');
  check('deleting a class needs its name typed', wrongName.status === 400, wrongName);
  const del = await call(owner, 'apiTeacherDeleteClass', cls2.id, 'Period 2');
  check('class deleted', del.status === 200, del);
  const acc = (await call(owner, 'apiOwnerAccounts')).data.result;
  const otherId = acc.teachers.find(t => t.email === 'other@test.example').id;
  const rm = await call(owner, 'apiOwnerRemoveTeacher', otherId, 'Other Teacher');
  check('owner removes another teacher', rm.status === 200 && rm.data.result.teachers.length === 1, rm);

  // --- portal reset is off without a key file
  const portal = await srv.rest('', '/api/portal/reset-password', { username: logins[2].username });
  check('portal reset is off without portal-key.txt', portal.status === 404, portal);
} finally {
  srv.stop();
}
console.log(failed ? '\n' + failed + ' check(s) FAILED' : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
