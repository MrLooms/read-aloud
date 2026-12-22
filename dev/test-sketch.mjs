// Checks sketches: students change only their own, only their teacher sees names, one can be shown without one.   node dev/test-sketch.mjs
import { startTestServer } from './test-lib.mjs';

let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};
const srv = await startTestServer(8793);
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

  const png = extra => 'data:image/png;base64,iVBORw0KGgo' + extra;
  check('nothing can be sent with no reading', (await call(alex, 'apiStudentSketchSave', '', png('AAAA'))).status === 409);
  await out(t1, 'apiTeacherStartSession', c1.id, ch.id);
  await out(t1, 'apiTeacherStartSession', c2.id, ch.id);
  for (const bad of ['', 'hello', 'data:image/svg+xml;base64,AAAA', png('"><script>'), png('A'.repeat(600000))])
    check('refused: ' + bad.slice(0, 40), (await call(alex, 'apiStudentSketchSave', '', bad)).status === 400);
  check('a teacher cannot send as a student', await no(t1, 'apiStudentSketchSave', '', png('AAAA')));

  const jpeg = 'data:image/jpeg;base64,/9j/' + 'C'.repeat(1000);
  const photo = await out(cam, 'apiStudentSketchSave', '', jpeg);
  check('a photo (JPEG) is taken too', (await out(cam, 'apiStudentSketch', photo.id)).data === jpeg);
  for (const bad of ['data:image/jpeg;base64,AAAA', 'data:image/jpeg;base64,/9j/"><script>'])
    check('refused: ' + bad.slice(0, 40), (await call(alex, 'apiStudentSketchSave', '', bad)).status === 400);
  await out(t1, 'apiTeacherSketchDelete', c1.id, photo.id);
  const big = png('B'.repeat(200000));
  const first = await out(alex, 'apiStudentSketchSave', '', big);
  check('a sketch is saved', !!first.id && first.v > 0, first);
  check('and comes back whole', (await out(alex, 'apiStudentSketch', first.id)).data === big);
  const poll = async who => (await out(who, 'apiStudentSession', 'x', '')).sketch;
  let p = await poll(alex);
  check('the poll lists it without the picture', p.mine.length === 1 && p.shown === null && !JSON.stringify(p).includes('base64'), p);
  check('a classmate cannot fetch it', await no(cam, 'apiStudentSketch', first.id));
  check('a classmate cannot overwrite it', await no(cam, 'apiStudentSketchSave', first.id, png('AAAA')));

  const list = await out(t1, 'apiTeacherSketches', c1.id);
  check('the teacher sees it with the name', list.length === 1 && list[0].name === 'Alex W.' && list[0].live && !list[0].shown, list);
  check('and can open it', (await out(t1, 'apiTeacherSketch', c1.id, first.id)).data === big);
  check('another teacher cannot', await no(t2, 'apiTeacherSketch', c1.id, first.id) && await no(t2, 'apiTeacherSketches', c1.id));
  check('not through another class', await no(t1, 'apiTeacherSketch', c2.id, first.id));
  check('a student cannot use the gallery', await no(alex, 'apiTeacherSketches', c1.id) && await no(alex, 'apiTeacherSketchShow', c1.id, first.id, true));

  await out(t1, 'apiTeacherSketchShow', c1.id, first.id, true);
  p = await poll(cam);
  check('classmates see the pick, without a name', p.shown && p.shown.id === first.id && !JSON.stringify(p).includes('Alex'), p);
  check('and can now fetch it', (await out(cam, 'apiStudentSketch', first.id)).data === big);
  check('another class cannot', (await poll(bea)).shown === null && await no(bea, 'apiStudentSketch', first.id));
  const second = await out(cam, 'apiStudentSketchSave', '', png('CCCC'));
  await out(t1, 'apiTeacherSketchShow', c1.id, second.id, true);
  check('only one is on screen at a time', (await out(t1, 'apiTeacherSketches', c1.id)).filter(x => x.shown).map(x => x.id).join() === second.id);

  const changed = await out(cam, 'apiStudentSketchSave', second.id, png('DDDD'));
  check('sending again replaces it', changed.id === second.id && changed.v >= second.v && (await out(cam, 'apiStudentSketch', second.id)).data === png('DDDD'));
  check('a changed sketch comes off the screen', (await poll(alex)).shown === null && await no(alex, 'apiStudentSketch', second.id));

  check('a student cannot delete', await no(cam, 'apiTeacherSketchDelete', c1.id, second.id));
  await out(t1, 'apiTeacherSketchDelete', c1.id, second.id);
  check('the teacher can delete one', (await poll(cam)).mine.length === 0 && (await out(t1, 'apiTeacherSketches', c1.id)).length === 1);

  for (let i = 0; i < 19; i++) await out(alex, 'apiStudentSketchSave', '', png('AAAA'));
  check('no more than 20 new ones a reading', (await call(alex, 'apiStudentSketchSave', '', png('AAAA'))).status === 400);
  check('but an old one can still be changed', (await call(alex, 'apiStudentSketchSave', first.id, png('EEEE'))).status === 200);

  await out(t1, 'apiTeacherSessionControl', c1.id, 'end');
  await out(t1, 'apiTeacherStartSession', c1.id, ch.id);
  check('a student keeps their sketches in the next reading', (await poll(alex)).mine.length === 20);
  check('an earlier reading\'s sketch cannot be put on screen', (await call(t1, 'apiTeacherSketchShow', c1.id, first.id, true)).status === 409);

  // one sent long ago is removed by the nightly clean up; the rest stay
  const alexId = JSON.parse(Buffer.from(alex.split('.')[1], 'base64url')).id;
  await srv.admin('/api/collections/sketches/records', { class: c1.id, student: alexId, ts: 1 });
  const count = async () => (await out(t1, 'apiTeacherSketches', c1.id)).length;
  const before = await count();
  await srv.admin('/api/crons/ra_sketch_cleanup', {});
  for (let i = 0; i < 50 && await count() === before; i++) await new Promise(r => setTimeout(r, 100));
  check('sketches older than 60 days are deleted', await count() === before - 1, before);
} finally {
  srv.stop();
}
console.log(failed ? '\n' + failed + ' check(s) FAILED' : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
