// Checks the Phase 2 live-read rules against a throwaway server.   node dev/test-live.mjs
import { startTestServer } from './test-lib.mjs';

const srv = await startTestServer(8197);
let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};
const call = (token, name, ...args) => srv.rpc(token, name, ...args);
const sleep = ms => new Promise(r => setTimeout(r, ms));

try {
  await srv.admin('/api/collections/teachers/records', { name: 'Owner T', email: 'owner@test.example', password: 'owner-pass-1', passwordConfirm: 'owner-pass-1', owner: true });
  await srv.admin('/api/collections/teachers/records', { name: 'Other T', email: 'other@test.example', password: 'other-pass-1', passwordConfirm: 'other-pass-1' });
  const t1 = await srv.signIn('teachers', 'owner@test.example', 'owner-pass-1');
  const t2 = await srv.signIn('teachers', 'other@test.example', 'other-pass-1');
  const c1 = (await call(t1, 'apiTeacherAddClass', 'Period 1')).data.result;
  const c2 = (await call(t1, 'apiTeacherAddClass', 'Period 2')).data.result;
  const a = (await call(t1, 'apiTeacherAddStudents', c1.id, 'Alex Wahl')).data.result;
  const b = (await call(t1, 'apiTeacherAddStudents', c2.id, 'Bea Lee')).data.result;
  const alex = await srv.firstSignIn(a[0]);
  const bea = await srv.firstSignIn(b[0]);

  const words = n => Array.from({ length: n }, (_, i) => 'w' + i).join(' ');
  const book = (await call(t1, 'apiTeacherSaveBook', { title: 'Live Book' }, [
    { title: 'One', passages: [words(100) + '\n\n' + words(20)] }, { title: 'Two', passages: ['second chapter text here'] }, { title: 'Three', passages: ['third chapter text'] },
  ])).data.result;
  const open = (await call(t1, 'apiTeacherBook', book.id)).data.result;
  const [ch1, ch2, ch3] = open.chapters;
  const other = (await call(t2, 'apiTeacherSaveBook', { title: 'Theirs' }, [{ title: 'X', passages: ['not yours'] }])).data.result;
  const otherCh = (await call(t2, 'apiTeacherBook', other.id)).data.result.chapters[0];

  // --- nothing live yet
  check('a student sees nothing before a session starts', (await call(alex, 'apiStudentSession', '')).data.result.active === false);
  check('the teacher sees no session', (await call(t1, 'apiTeacherSession', c1.id)).data.result.active === false);

  // --- who may start
  check('a student cannot start a session', (await call(alex, 'apiTeacherStartSession', c1.id, ch1.id)).status === 403);
  check('another teacher cannot start one in my class', (await call(t2, 'apiTeacherStartSession', c1.id, otherCh.id)).status === 404);
  check('a teacher cannot release someone else\'s chapter', (await call(t1, 'apiTeacherStartSession', c1.id, otherCh.id)).status === 404);
  check('no signed-out access', (await call('', 'apiStudentSession', '')).status === 401);

  // --- start
  const start = await call(t1, 'apiTeacherStartSession', c1.id, ch1.id);
  check('a session starts', start.status === 200, start.data);
  const view = (await call(t1, 'apiTeacherSession', c1.id)).data.result;
  check('the teacher gets the chapter text and the book\'s chapters', view.active && view.text.includes('w99') && view.chapters.length === 3 && view.session.wordCount === 120 && view.session.paused === true, view);
  check('another teacher cannot read my session', (await call(t2, 'apiTeacherSession', c1.id)).status === 404);
  const again = (await call(t1, 'apiTeacherSession', c1.id, view.key)).data.result;
  check('the reading screen gets only the clock while nothing has changed', again.same === true && again.text === undefined && again.session.chapter === ch1.id, again);
  check('and the text when it holds something else', (await call(t1, 'apiTeacherSession', c1.id, 'old|')).data.result.text === view.text);

  // --- what students get
  const s1 = (await call(alex, 'apiStudentSession', '')).data.result;
  check('a student in the class gets the released chapter', s1.active && s1.title === 'One' && s1.text.includes('w99') && s1.session.chapter === ch1.id, s1);
  check('the student is not sent the text again when they already hold it', (await call(alex, 'apiStudentSession', ch1.id)).data.result.text === undefined);
  check('a student in another class sees nothing', (await call(bea, 'apiStudentSession', '')).data.result.active === false);
  check('a student cannot read a chapter that is not released', (await call(alex, 'apiStudentChapter', ch2.id)).status === 403);
  check('a student can read the released chapter', (await call(alex, 'apiStudentChapter', ch1.id)).status === 200);
  check('a student in another class cannot read it', (await call(bea, 'apiStudentChapter', ch1.id)).status === 404);
  for (const name of ['apiTeacherSession', 'apiTeacherSessionControl']) check('a student cannot call ' + name, (await call(alex, name, c1.id, 'play')).status === 403);
  const direct = await srv.rest(alex, '/api/collections/sessions/records');
  check('the sessions collection is locked', direct.status === 403 || direct.status === 404, direct.status);

  // --- the clock
  const rev0 = s1.session.rev;
  const seek = (await call(t1, 'apiTeacherSessionControl', c1.id, 'seek', 50)).data.result.session;
  check('seek moves the place and stays paused', seek.startWord === 50 && seek.paused === true && seek.rev > rev0, seek);
  const play = (await call(t1, 'apiTeacherSessionControl', c1.id, 'play')).data.result.session;
  check('play starts the clock from the place', play.paused === false && play.startWord === 50, play);
  await sleep(1300);
  const pause = (await call(t1, 'apiTeacherSessionControl', c1.id, 'pause')).data.result.session;
  const expect = 50 + 1.3 / 60 * 150;
  check('pause freezes the place where the clock had got to', pause.paused === true && pause.startWord >= 50 && Math.abs(pause.startWord - expect) <= 3, pause);
  const wpm = (await call(t1, 'apiTeacherSessionControl', c1.id, 'wpm', 200)).data.result.session;
  check('speed can change', wpm.wpm === 200 && wpm.startWord === pause.startWord, wpm);
  check('speed outside the limits is refused', (await call(t1, 'apiTeacherSessionControl', c1.id, 'wpm', 5)).status === 400 && (await call(t1, 'apiTeacherSessionControl', c1.id, 'wpm', 'fast')).status === 400);
  check('seek outside the chapter is refused', (await call(t1, 'apiTeacherSessionControl', c1.id, 'seek', 999)).status === 400 && (await call(t1, 'apiTeacherSessionControl', c1.id, 'seek', -1)).status === 400);
  check('unknown control is refused', (await call(t1, 'apiTeacherSessionControl', c1.id, 'explode')).status === 400);
  const mine = (await call(alex, 'apiStudentSession', ch1.id)).data.result.session;
  check('students see the same clock', mine.wpm === 200 && mine.startWord === wpm.startWord && mine.rev === wpm.rev, mine);

  // --- release
  check('cannot release another teacher\'s chapter into my session', (await call(t1, 'apiTeacherSessionControl', c1.id, 'release', otherCh.id)).status === 404);
  const rel = (await call(t1, 'apiTeacherSessionControl', c1.id, 'release', ch2.id, true)).data.result.session;
  check('releasing a chapter resets the place', rel.chapter === ch2.id && rel.startWord === 0 && rel.paused === true && rel.wordCount === 4, rel);
  const s2 = (await call(alex, 'apiStudentSession', ch1.id)).data.result;
  check('students get the new chapter\'s text', s2.title === 'Two' && s2.text === 'second chapter text here', s2);
  check('the old chapter stays open when kept', s2.visible.length === 1 && s2.visible[0].id === ch1.id);
  check('a kept chapter can be read', (await call(alex, 'apiStudentChapter', ch1.id)).data.result.text.includes('w0'));
  await call(t1, 'apiTeacherSessionControl', c1.id, 'release', ch3.id, false);
  const s3 = (await call(alex, 'apiStudentSession', ch2.id)).data.result;
  check('a chapter not kept is closed again', s3.title === 'Three' && s3.visible.length === 1, s3.visible);
  check('the unkept chapter cannot be read', (await call(alex, 'apiStudentChapter', ch2.id)).status === 403);

  // --- one live session per class, and ending
  await call(t1, 'apiTeacherStartSession', c2.id, ch1.id);
  check('another class can have its own session', (await call(bea, 'apiStudentSession', '')).data.result.title === 'One');
  check('the first class is unaffected', (await call(alex, 'apiStudentSession', '')).data.result.title === 'Three');
  const restart = await call(t1, 'apiTeacherStartSession', c1.id, ch1.id);
  check('starting again replaces the session', restart.status === 200 && (await call(alex, 'apiStudentSession', '')).data.result.title === 'One');
  const count = (await srv.admin('/api/collections/sessions/records?filter=' + encodeURIComponent('active = true') + '&perPage=1')).totalItems;
  check('only one live session per class', count === 2, count);
  await call(t1, 'apiTeacherSessionControl', c1.id, 'end');
  check('ending closes it for students', (await call(alex, 'apiStudentSession', '')).data.result.active === false);
  check('and the chapter is closed too', (await call(alex, 'apiStudentChapter', ch1.id)).status === 404);
  check('controls fail when nothing is live', (await call(t1, 'apiTeacherSessionControl', c1.id, 'play')).status === 404);

  // --- removed students and deleted classes
  const ex = (await call(t1, 'apiTeacherRoster', c2.id)).data.result.students[0];
  await call(t1, 'apiTeacherRemoveStudent', ex.id);
  check('a removed student gets nothing', (await call(bea, 'apiStudentSession', '')).status === 403);
  await call(t1, 'apiTeacherDeleteClass', c2.id, 'Period 2');
  const left = (await srv.admin('/api/collections/sessions/records?filter=' + encodeURIComponent('active = true') + '&perPage=1')).totalItems;
  check('deleting a class deletes its session', left === 0, left);

  // --- where the class is, between readings
  const c3 = (await call(t1, 'apiTeacherAddClass', 'Period 3')).data.result;
  const view3 = async () => (await call(t1, 'apiTeacherSession', c3.id)).data.result;
  check('a class that has never read has no place', (await view3()).last === null);
  await call(t1, 'apiTeacherStartSession', c3.id, ch1.id, true);
  await call(t1, 'apiTeacherSessionControl', c3.id, 'seek', 30);
  await call(t1, 'apiTeacherSessionControl', c3.id, 'end');
  let last = (await view3()).last;
  check('stopping partway is remembered as not finished', last.chapter === ch1.id && last.finished === false, last);
  await call(t1, 'apiTeacherStartSession', c3.id, ch1.id, true);
  let at = (await view3()).session;
  check('starting that chapter again carries on where it stopped', at.startWord === 30 && at.paused === true, at);
  await call(t1, 'apiTeacherStartSession', c3.id, ch2.id, true);
  await call(t1, 'apiTeacherStartSession', c3.id, ch1.id, true);
  check('even after reading another chapter in between', (await view3()).session.startWord === 30);
  await call(t1, 'apiTeacherSessionControl', c3.id, 'seek', 119);
  await call(t1, 'apiTeacherSessionControl', c3.id, 'end');
  last = (await view3()).last;
  check('reaching the end is remembered as finished', last.chapter === ch1.id && last.finished === true, last);
  await call(t1, 'apiTeacherStartSession', c3.id, ch1.id, true);
  check('a finished chapter starts from the beginning', (await view3()).session.startWord === 0);
  await call(t1, 'apiTeacherSessionControl', c3.id, 'seek', 119);
  await call(t1, 'apiTeacherStartSession', c3.id, ch2.id, true);
  let kept = (await view3()).visible;
  check('the chapter already read stays open', kept.join() === ch1.id, kept);
  await call(t1, 'apiTeacherStartSession', c3.id, ch3.id, true);
  kept = (await view3()).visible;
  check('and they add up over readings', kept.join() === [ch1.id, ch2.id].join(), kept);
  await call(t1, 'apiTeacherStartSession', c3.id, ch1.id, true);
  kept = (await view3()).visible;
  check('the chapter being read is not listed twice', kept.join() === [ch2.id, ch3.id].join(), kept);
  await call(t1, 'apiTeacherStartSession', c3.id, ch2.id, false);
  check('without the tick earlier chapters close', (await view3()).visible.length === 0);
} catch (e) {
  console.log('FAIL test crashed: ' + (e.stack || e));
  failed++;
} finally {
  srv.stop();
}
console.log(failed ? '\n' + failed + ' check(s) failed' : '\nAll checks passed');
process.exit(failed ? 1 : 0);
