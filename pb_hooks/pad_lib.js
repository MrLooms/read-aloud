// The tablet sketch pad. The student's signed-in page asks for a code; the tablet trades it (once, within minutes) for a key that
// only lets it send drawings as that student, and only while that reading is on. The tablet is never sent any book text.

const ra = require(`${__hooks}/ra_lib.js`);
const { fail, find, text } = ra;

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';     // none that look alike
const CODE_LENGTH = 4;
const CODE_MINUTES = 5;
const WRONG_LIMIT = 60;                                 // wrong codes, from everyone together, in five minutes: a short code needs a tight limit

const activeFor = (db, classId) => find(db, 'sessions', 'class = {:c} && active = true', { c: classId });
const padOf = (db, studentId) => find(db, 'pads', 'student = {:m}', { m: studentId });

// Used by live_lib: is a tablet linked to this reading?
function forStudent(db, s, me) {
  const pad = padOf(db, me.id);
  return { linked: !!pad && pad.getString('session') === s.id && pad.getString('token') !== '' };
}
function endReading(db, s) {
  ra.list(db, 'pads', 'session = {:s}', { s: s.id }).forEach(p => db.delete(p));
}

const API = {
  // A new code unlinks any tablet linked before.
  apiStudentPadCode: ctx => {
    const me = ra.currentStudent(ctx);
    const s = activeFor(ctx.db, me.section);
    if (!s) fail('There is no reading right now.', 409);
    if (ctx.db.findRecordById('classes', me.section).getBool('noSketch')) fail('Your teacher has turned sketching off.', 403);
    const old = padOf(ctx.db, me.id);
    if (old) ctx.db.delete(old);
    const rec = new Record(ctx.db.findCollectionByNameOrId('pads'));
    let code;                                           // never the same as one still waiting to be typed
    do { code = $security.randomStringWithAlphabet(CODE_LENGTH, LETTERS); } while (find(ctx.db, 'pads', 'code = {:c}', { c: code }));
    rec.set('class', me.section); rec.set('student', me.id); rec.set('session', s.id);
    rec.set('code', code); rec.set('expires', Date.now() + CODE_MINUTES * 60 * 1000); rec.set('sent', '[]');
    ctx.db.save(rec);
    return { code: code, minutes: CODE_MINUTES };
  },
  apiStudentPadStop: ctx => {
    const me = ra.currentStudent(ctx);
    const old = padOf(ctx.db, me.id);
    if (old) ctx.db.delete(old);
    return true;
  },
};

/* ----- what the tablet may ask ----- */

// The pad's reading, or nothing: the reading must still be on and the student still in that class.
function linked(db, token) {
  const key = text(token);
  if (key.length < 30) return null;
  const pad = find(db, 'pads', 'token = {:t}', { t: $security.sha256(key) });
  if (!pad) return null;
  const s = activeFor(db, pad.getString('class'));
  if (!s || s.id !== pad.getString('session')) return null;
  const student = find(db, 'students', 'id = {:id}', { id: pad.getString('student') });
  if (!student || student.getString('class') !== pad.getString('class')) return null;
  return { pad: pad, session: s, me: { id: student.id, section: pad.getString('class') }, name: student.getString('name') };
}
const ended = () => fail('This tablet is not linked any more. Get a new code on your computer.', 410);

const TABLET = {
  join: (db, body) => {
    const code = text(body.code).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const now = Date.now();
    const hit = $app.store().get('pad:wrong');
    const fresh = hit && now - hit.since < 5 * 60 * 1000;
    if (fresh && hit.count >= WRONG_LIMIT) fail('Too many wrong codes. Please wait a few minutes.', 429);
    const pad = code.length === CODE_LENGTH ? find(db, 'pads', 'code = {:c} && expires > {:t}', { c: code, t: now }) : null;
    const token = $security.randomString(48);
    let ok = null;
    if (pad) {
      const s = activeFor(db, pad.getString('class'));
      if (s && s.id === pad.getString('session')) {
        pad.set('code', ''); pad.set('token', $security.sha256(token));
        db.save(pad);
        ok = linked(db, token);
      }
    }
    if (!ok) {
      $app.store().set('pad:wrong', { since: fresh ? hit.since : now, count: fresh ? hit.count + 1 : 1 });
      fail('That code did not work. Check it, or get a new one on your computer.', 404);
    }
    return { token: token, name: ok.name };
  },
  status: (db, body) => {
    const link = linked(db, body.token);
    if (!link) ended();
    return { name: link.name };
  },
  send: (db, body) => {
    const link = linked(db, body.token);
    if (!link) ended();
    const sent = JSON.parse(link.pad.getString('sent') || '[]');
    const id = text(body.id);
    if (id && sent.indexOf(id) < 0) fail('No such sketch.', 404);
    const saved = require(`${__hooks}/sketch_lib.js`).save(db, link.me, link.session, id, body.data);
    if (!id) { sent.push(saved.id); link.pad.set('sent', JSON.stringify(sent.slice(-60))); db.save(link.pad); }
    return saved;
  },
};

function handle(e) {
  const what = String(e.request.pathValue('what'));
  if (!Object.prototype.hasOwnProperty.call(TABLET, what)) return e.json(404, { message: 'Unknown request.' });
  const body = JSON.parse(JSON.stringify(e.requestInfo().body || {}));
  let result = null, problem = null;
  try {
    e.app.runInTransaction(db => { try { result = TABLET[what](db, body); } catch (err) { problem = err; throw err; } });
    return e.json(200, { result: result });
  } catch (thrown) {
    const err = problem || thrown;
    if (err && err.userStatus) return e.json(err.userStatus, { message: err.message });
    e.app.logger().error('tablet request failed', 'what', what, 'error', String(err));
    return e.json(500, { message: 'Something went wrong on the server. Please try again.' });
  }
}

module.exports = { API: API, handle: handle, forStudent: forStudent, endReading: endReading };
