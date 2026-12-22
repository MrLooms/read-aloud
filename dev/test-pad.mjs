// Checks the tablet pad: a code works once, the tablet can only send drawings, and only while that reading is on.   node dev/test-pad.mjs
import { startTestServer } from './test-lib.mjs';

let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};
const srv = await startTestServer(8795);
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
  const tab = async (what, body) => {
    const r = await fetch(srv.base + '/api/ra-pad/' + what, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };
  const linked = async who => (await out(who, 'apiStudentSession', 'x', '')).pad.linked;

  check('no code with no reading', (await call(alex, 'apiStudentPadCode')).status === 409);
  await out(t1, 'apiTeacherStartSession', c1.id, ch.id);
  check('a teacher cannot ask for a code', await no(t1, 'apiStudentPadCode'));
  const first = await out(alex, 'apiStudentPadCode');
  check('a code is six clear characters', /^[A-HJKMNP-Z2-9]{6}$/.test(first.code) && first.minutes === 5, first);
  check('nothing is linked until the tablet types it', (await linked(alex)) === false);
  const second = await out(alex, 'apiStudentPadCode');
  check('a new code replaces the old one', (await tab('join', { code: first.code })).status === 404);
  check('a wrong code is refused', (await tab('join', { code: 'ZZZZZZ' })).status === 404 && (await tab('join', { code: '' })).status === 404);

  const joined = await tab('join', { code: second.code.toLowerCase().slice(0, 3) + ' ' + second.code.slice(3) });
  const token = joined.data.result && joined.data.result.token;
  check('the tablet joins, however the code is typed', joined.status === 200 && token.length >= 40 && joined.data.result.name === 'Alex W.', joined);
  check('it is told nothing about the book', !/gulls|Harbour/.test(JSON.stringify(joined.data)));
  check('a code works once', (await tab('join', { code: second.code })).status === 404);
  check('the student sees it connected', (await linked(alex)) === true);
  check('its key does not sign in anywhere', [400, 401, 403, 404].includes((await call(token, 'apiStudentSession', '', '')).status));

  const sent = await tab('send', { token: token, id: '', data: png('AAAA') });
  const id = sent.data.result && sent.data.result.id;
  check('a tablet drawing lands with the student', sent.status === 200 && (await out(alex, 'apiStudentSession', 'x', '')).sketch.mine[0].id === id, sent);
  check('and the teacher sees it under their name', (await out(t1, 'apiTeacherSketches', c1.id))[0].name === 'Alex W.');
  check('the tablet can change what it sent', (await tab('send', { token: token, id: id, data: png('BBBB') })).status === 200);
  const own = await out(alex, 'apiStudentSketchSave', '', png('CCCC'));
  check('but not what was drawn on the computer', (await tab('send', { token: token, id: own.id, data: png('DDDD') })).status === 404);
  check('a bad picture is refused', (await tab('send', { token: token, id: '', data: 'hello' })).status === 400);
  check('a made-up key is refused', (await tab('send', { token: 'x'.repeat(48), id: '', data: png('AAAA') })).status === 410 && (await tab('status', { token: '' })).status === 410);
  check('an unknown request is refused', (await tab('constructor', {})).status === 404);
  check('the link is live', (await tab('status', { token: token })).data.result.name === 'Alex W.');

  await out(alex, 'apiStudentPadStop');
  check('disconnecting cuts the tablet off', (await tab('send', { token: token, id: '', data: png('AAAA') })).status === 410 && (await linked(alex)) === false);

  const third = await out(cam, 'apiStudentPadCode');
  const camToken = (await tab('join', { code: third.code })).data.result.token;
  const waiting = await out(alex, 'apiStudentPadCode');
  await out(t1, 'apiTeacherSessionControl', c1.id, 'end');
  check('ending the reading cuts tablets off', (await tab('status', { token: camToken })).status === 410);
  await out(t1, 'apiTeacherStartSession', c1.id, ch.id);
  check('and unused codes die with it', (await tab('join', { code: waiting.code })).status === 404 && (await tab('status', { token: camToken })).status === 410);

  const page = await fetch(srv.base + '/pad', { redirect: 'manual' });
  check('the short address leads to the pad page', page.status === 302 && /pad\.html/.test(page.headers.get('location')), page.status);
  let last = 0;
  for (let i = 0; i < 205 && last !== 429; i++) last = (await tab('join', { code: 'ZZZZZZ' })).status;
  check('many wrong codes are slowed down', last === 429, last);
} finally {
  srv.stop();
}
console.log(failed ? '\n' + failed + ' check(s) FAILED' : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
