// Checks reactions: a cooldown, each student sees only their own, only their teacher sees names and places.   node dev/test-react.mjs
import { startTestServer } from './test-lib.mjs';

let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};
const srv = await startTestServer(8792);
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
  const book = await out(t1, 'apiTeacherSaveBook', { title: 'Harbour' }, [
    { title: 'One', passages: ['The gulls circled the reef and Anya counted them twice because counting helped when the wind grew loud.'] },
    { title: 'Two', passages: ['The tide came in.'] }]);
  const [ch1, ch2] = (await out(t1, 'apiTeacherBook', book.id)).chapters;

  check('nobody can react with no reading', (await call(alex, 'apiStudentReact', 'love', 0)).status === 409);
  await out(t1, 'apiTeacherStartSession', c1.id, ch1.id);
  await out(t1, 'apiTeacherStartSession', c2.id, ch1.id);
  check('an unknown reaction is refused', (await call(alex, 'apiStudentReact', 'angry', 0)).status === 400);
  check('a teacher cannot react as a student', await no(t1, 'apiStudentReact', 'love', 0));
  const first = await out(alex, 'apiStudentReact', 'confused', 4);
  check('a reaction keeps its spot and starts the wait', first.word === 4 && first.wait === 30, first);
  const again = await call(alex, 'apiStudentReact', 'love', 5);
  check('a second one too soon is refused', again.status === 429, again.data);
  await out(cam, 'apiStudentReact', 'confused', 4);
  await out(bea, 'apiStudentReact', 'love', 999);

  const poll = async who => (await out(who, 'apiStudentSession', 'x', '')).react;
  const mine = await poll(alex);
  check('a student gets only their own, with the time left', mine.mine.length === 1 && mine.mine[0].word === 4 && mine.wait > 0 && mine.wait <= 30 && !JSON.stringify(mine).includes('Cam'), mine);
  check('a place outside the text is not kept', (await poll(bea)).mine.length === 0);

  const tally = await out(t1, 'apiTeacherReactions', c1.id);
  check('the teacher sees counts and names', tally.counts.confused === 2 && tally.counts.love === 0 && tally.names.confused.join() === 'Alex W.,Cam R.', tally);
  check('and where, and who is confused now', tally.spots.length === 2 && tally.spots[0].name === 'Alex W.' && tally.confusedNow.length === 2, tally);
  check('the other class is counted apart', (await out(t1, 'apiTeacherReactions', c2.id)).counts.love === 1);
  check('another teacher cannot see them', await no(t2, 'apiTeacherReactions', c1.id));
  check('a student cannot see the tally', await no(alex, 'apiTeacherReactions', c1.id));

  await out(t1, 'apiTeacherSessionControl', c1.id, 'release', ch2.id, true);
  check('a new chapter starts with no marks', (await poll(alex)).mine.length === 0 && (await out(t1, 'apiTeacherReactions', c1.id)).counts.confused === 0);
  check('the wait carries over', (await call(alex, 'apiStudentReact', 'sad', 0)).status === 429);
} finally { srv.stop(); }
console.log(failed ? failed + ' FAILED' : 'all passed');
process.exit(failed ? 1 : 0);
