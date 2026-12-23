// Sub codes. A signed-in teacher makes a code; a substitute types it once and gets a key that runs that teacher's classes until the end
// of the day. The key is NOT the teacher's sign-in: it works only on POST /api/ra-sub/{name}, and only for the names listed in ALLOWED.
// Nothing that deletes, changes accounts or passwords, edits books, marks work, or reaches past records or downloads is listed there.

const ra = require(`${__hooks}/ra_lib.js`);
const { fail, find, list, text } = ra;

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';     // none that look alike
const CODE_LENGTH = 8;
const CODE_HOURS = 24;                                  // an unused code
const MAX_UNUSED = 5;
const KEEP = 30 * 24 * 3600 * 1000;                     // old rows are tidied away after this
const WRONG_LIMIT = 30;                                 // wrong codes, from everyone together, in five minutes

const rowsOf = (db, teacherId) => list(db, 'subcodes', 'teacher = {:t}', { t: teacherId }, '-made');
const clean = v => text(v).toUpperCase().replace(/[^A-Z0-9]/g, '');
const stateOf = (r, now) => r.getBool('cancelled') ? 'cancelled'
  : r.getFloat('used') ? (now < r.getFloat('ends') ? 'in use' : 'ended')
    : (now < r.getFloat('expires') ? 'not used yet' : 'expired');
const view = (r, now) => ({ id: r.id, state: stateOf(r, now), made: r.getFloat('made'), expires: r.getFloat('expires'), used: r.getFloat('used'), ends: r.getFloat('ends') });

// Used when the teacher changes their password.
function cancelAll(db, teacherId) {
  rowsOf(db, teacherId).forEach(r => { if (!r.getBool('cancelled')) { r.set('cancelled', true); db.save(r); } });
}

/* ----- for the teacher, on the usual route ----- */

const API = {
  apiTeacherSubCodes: ctx => {
    const teacher = ra.requireTeacher(ctx);
    const now = Date.now();
    return rowsOf(ctx.db, teacher.id).slice(0, 20).map(r => view(r, now));
  },
  // The code is returned here and never again.
  apiTeacherSubCodeMake: ctx => {
    const teacher = ra.requireTeacher(ctx);
    const now = Date.now();
    rowsOf(ctx.db, teacher.id).forEach(r => { if (r.getFloat('made') < now - KEEP) ctx.db.delete(r); });
    if (rowsOf(ctx.db, teacher.id).filter(r => stateOf(r, now) === 'not used yet').length >= MAX_UNUSED) fail('You have ' + MAX_UNUSED + ' codes waiting. Cancel one first.');
    const code = $security.randomStringWithAlphabet(CODE_LENGTH, LETTERS);
    const rec = new Record(ctx.db.findCollectionByNameOrId('subcodes'));
    rec.set('teacher', teacher.id); rec.set('code', $security.sha256(code));
    rec.set('made', now); rec.set('expires', now + CODE_HOURS * 3600 * 1000); rec.set('used', 0);
    ctx.db.save(rec);
    return { code: code.slice(0, 4) + '-' + code.slice(4), hours: CODE_HOURS };
  },
  apiTeacherSubCodeCancel: (ctx, id) => {
    const teacher = ra.requireTeacher(ctx);
    const rec = find(ctx.db, 'subcodes', 'id = {:id} && teacher = {:t}', { id: text(id), t: teacher.id });
    if (!rec) fail('No such code.', 404);
    rec.set('cancelled', true);
    ctx.db.save(rec);
    return true;
  },
};

/* ----- for the substitute ----- */

function signIn(db, code) {
  const typed = clean(code);
  const now = Date.now();
  const hit = $app.store().get('sub:wrong');
  const fresh = hit && now - hit.since < 5 * 60 * 1000;
  if (fresh && hit.count >= WRONG_LIMIT) fail('Too many wrong codes. Please wait a few minutes.', 429);
  const rec = typed.length === CODE_LENGTH ? find(db, 'subcodes', 'code = {:c} && cancelled = false && expires > {:t} && used = 0', { c: $security.sha256(typed), t: now }) : null;
  if (!rec) {
    $app.store().set('sub:wrong', { since: fresh ? hit.since : now, count: fresh ? hit.count + 1 : 1 });
    fail('That code did not work. Check it, or ask the teacher for a new one.', 404);
  }
  const token = $security.randomString(48);
  const night = new Date(now);
  night.setHours(23, 59, 59, 0);                        // the server's own midnight
  rec.set('code', ''); rec.set('token', $security.sha256(token)); rec.set('used', now); rec.set('ends', night.getTime());
  db.save(rec);
  return { token: token, ends: night.getTime(), name: db.findRecordById('teachers', rec.getString('teacher')).getString('name') };
}

// The teacher a key stands in for, or nothing.
function teacherFor(db, token) {
  const key = text(token);
  if (key.length < 30) return null;
  const rec = find(db, 'subcodes', 'token = {:t} && cancelled = false && ends > {:n}', { t: $security.sha256(key), n: Date.now() });
  return rec ? find(db, 'teachers', 'id = {:id}', { id: rec.getString('teacher') }) : null;
}

// Anything from before the reading going on now is a record, which a sub does not see.
const liveOnly = rows => rows.filter(r => r.live);

// What a sub may ask for. Each entry may trim what comes back. `call` runs the teacher's own function, as that teacher.
const ALLOWED = {
  apiTeacherDash: call => { const d = call(); return { name: d.name, owner: false, classes: d.classes.map(c => ({ id: c.id, name: c.name, count: c.count })) }; },
  apiTeacherBooks: call => call(),
  apiTeacherChapterList: call => call(),
  apiTeacherSession: call => call(),
  apiTeacherStartSession: call => call(),
  apiTeacherSessionControl: call => call(),
  apiTeacherSwitch: call => call(),
  apiTeacherQuestions: call => call(),
  apiTeacherAsk: call => call(),
  apiTeacherLive: call => call(),
  apiTeacherComments: call => liveOnly(call()),
  apiTeacherCommentShow: call => call(),
  apiTeacherSketches: call => liveOnly(call()),
  apiTeacherSketch: (call, args) => {
    if (!call('apiTeacherSketches', args[0]).some(c => c.live && c.id === args[1])) fail('No such sketch.', 404);
    return call();
  },
  apiTeacherSketchShow: call => call(),
  apiTeacherReactions: call => call(),
  apiTeacherAway: call => call(),
};

function handle(e) {
  const name = String(e.request.pathValue('name'));
  const body = JSON.parse(JSON.stringify(e.requestInfo().body || {}));
  const args = Array.isArray(body.args) ? body.args : [];
  let result = null, problem = null;
  try {
    if (name === 'signin') {
      e.app.runInTransaction(db => { try { result = signIn(db, args[0]); } catch (err) { problem = err; throw err; } });
    } else {
      const teacher = teacherFor(e.app, e.request.header.get('X-Sub-Token'));
      if (!teacher) return e.json(401, { message: 'This sub sign-in has ended. Ask the teacher for a new code.' });
      if (!Object.prototype.hasOwnProperty.call(ALLOWED, name)) return e.json(403, { message: 'A sub cannot do that.' });
      const call = (other, ...rest) => ra.run(e.app, other || name, other ? rest : args, teacher);
      result = ALLOWED[name](call, args);
    }
    return e.json(200, { result: result });
  } catch (thrown) {
    const err = problem || thrown;
    if (err && err.userStatus) return e.json(err.userStatus, { message: err.message });
    e.app.logger().error('sub request failed', 'name', name, 'error', String(err));
    return e.json(500, { message: 'Something went wrong on the server. Please try again.' });
  }
}

// GET /api/ra-sub-audio/{id}: the recording of the chapter one of this teacher's classes is hearing now, for the room's speakers.
function audio(e) {
  try {
    const teacher = teacherFor(e.app, e.request.header.get('X-Sub-Token'));
    if (!teacher) return e.json(401, { message: 'This sub sign-in has ended.' });
    const lib = require(`${__hooks}/audio_lib.js`);
    const rec = find(e.app, 'audio_files', 'id = {:id}', { id: text(e.request.pathValue('id')) });
    const open = !!rec && list(e.app, 'sessions', 'active = true && class.teacher = {:t}', { t: teacher.id }).some(s => {
      const map = find(e.app, 'audio_maps', 'chapter = {:c}', { c: s.getString('chapter') });
      return !!map && lib.fileIds(map).indexOf(rec.id) >= 0;
    });
    if (!open) return e.json(403, { message: 'That recording is not open right now.' });
    return lib.sendFile(e, rec);
  } catch (err) {
    e.app.logger().error('sub audio failed', 'error', String(err));
    return e.json(500, { message: 'Something went wrong on the server.' });
  }
}

module.exports = { API: API, handle: handle, audio: audio, cancelAll: cancelAll };
