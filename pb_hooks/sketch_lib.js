// Sketches. A student draws and sends; they can reopen their own and send it again. The teacher sees them with names and can put one
// on the projector and students' screens without the name. A picture changed by its student comes off the screen until shown again.
// Nothing here is ever sent to the AI or anywhere outside the server.

const ra = require(`${__hooks}/ra_lib.js`);
const { fail, find, list, text } = ra;

const MAX_DATA = 600000;              // letters of the data URL; a line drawing is far smaller
const MAX_PER_READING = 20;           // new sketches per student
const MINE = 20;                      // how many of their own a student gets back
const GALLERY = 120;
const KEEP = 60 * 24 * 3600 * 1000;

const activeFor = (db, classId) => find(db, 'sessions', 'class = {:c} && active = true', { c: classId });
const brief = r => ({ id: r.id, v: r.getFloat('ts') });
const imageOf = (db, id) => find(db, 'sketch_images', 'sketch = {:s}', { s: id });

// only a PNG or JPEG (photos) written as base64, so it is safe to put straight into a picture's address
function cleanPicture(data) {
  const s = text(data);
  if (!/^data:image\/(png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/)/.test(s) || !/^[A-Za-z0-9+\/]+={0,2}$/.test(s.slice(s.indexOf(',') + 1))) fail('That picture could not be read.');
  if (s.length > MAX_DATA) fail('That drawing is too detailed to send. Clear some of it and try again.');
  return s;
}

// Used by live_lib: the student's own sketches and the one on screen.
function forStudent(db, s, me) {
  const shown = find(db, 'sketches', 'class = {:c} && session = {:s} && shown = true', { c: me.section, s: s.id });
  return {
    mine: list(db, 'sketches', 'student = {:m}', { m: me.id }, '-ts').slice(0, MINE).map(brief),
    shown: shown ? brief(shown) : null,
  };
}

function ownSketch(ctx, classId, id) {
  const cls = ra.ownClass(ctx, classId);
  const rec = find(ctx.db, 'sketches', 'id = {:id} && class = {:c}', { id: text(id), c: cls.id });
  if (!rec) fail('No such sketch.', 404);
  return rec;
}
function picture(db, rec) {
  const img = imageOf(db, rec.id);
  if (!img) fail('No such sketch.', 404);
  return { id: rec.id, v: rec.getFloat('ts'), data: img.getString('data') };
}

function cleanUp(db, now) {
  const old = list(db, 'sketches', 'ts < {:t}', { t: now - KEEP });
  old.forEach(r => db.delete(r));
  return old.length;
}

// me: { id, section }. s: the reading going on.
function save(db, me, s, id, data) {
  if (db.findRecordById('classes', me.section).getBool('noSketch')) fail('Your teacher has turned sketching off.', 403);
  const clean = cleanPicture(data);
  let rec, img;
  if (text(id)) {
    rec = find(db, 'sketches', 'id = {:id} && student = {:m}', { id: text(id), m: me.id });
    if (!rec) fail('No such sketch.', 404);
    img = imageOf(db, rec.id);
  } else {
    if (list(db, 'sketches', 'student = {:m} && session = {:s}', { m: me.id, s: s.id }).length >= MAX_PER_READING) fail('You have sent a lot this reading. Change one you already sent.');
    rec = new Record(db.findCollectionByNameOrId('sketches'));
    rec.set('student', me.id);
  }
  rec.set('class', me.section); rec.set('session', s.id); rec.set('shown', false); rec.set('ts', Date.now());
  db.save(rec);
  if (!img) { img = new Record(db.findCollectionByNameOrId('sketch_images')); img.set('sketch', rec.id); }
  img.set('data', clean);
  db.save(img);
  return brief(rec);
}

const API = {
  // id '' starts a new one; otherwise the student's own sketch is replaced.
  apiStudentSketchSave: (ctx, id, data) => {
    const me = ra.currentStudent(ctx);
    const s = activeFor(ctx.db, me.section);
    if (!s) fail('There is no reading right now.', 409);
    return save(ctx.db, me, s, id, data);
  },

  // A student may fetch their own, or the one their teacher has on screen.
  apiStudentSketch: (ctx, id) => {
    const me = ra.currentStudent(ctx);
    const rec = find(ctx.db, 'sketches', 'id = {:id}', { id: text(id) });
    const s = activeFor(ctx.db, me.section);
    const onScreen = rec && s && rec.getBool('shown') && rec.getString('class') === me.section && rec.getString('session') === s.id;
    if (!rec || (rec.getString('student') !== me.id && !onScreen)) fail('No such sketch.', 404);
    return picture(ctx.db, rec);
  },

  // Newest first, without the pictures. live marks the ones from the reading going on now.
  apiTeacherSketches: (ctx, classId) => {
    const cls = ra.ownClass(ctx, classId);
    const s = activeFor(ctx.db, cls.id);
    const names = {};
    list(ctx.db, 'students', 'class = {:c}', { c: cls.id }, 'name').forEach(st => { names[st.id] = st.getString('name'); });
    return list(ctx.db, 'sketches', 'class = {:c}', { c: cls.id }, '-ts').slice(0, GALLERY).map(r => ({
      id: r.id, v: r.getFloat('ts'), name: names[r.getString('student')] || '?', shown: r.getBool('shown'), live: !!s && r.getString('session') === s.id,
    }));
  },

  apiTeacherSketch: (ctx, classId, id) => picture(ctx.db, ownSketch(ctx, classId, id)),

  // One at a time on screen.
  apiTeacherSketchShow: (ctx, classId, id, on) => {
    const rec = ownSketch(ctx, classId, id);
    if (on) {
      const s = activeFor(ctx.db, rec.getString('class'));
      if (!s || rec.getString('session') !== s.id) fail('Only a sketch from the reading going on now can be shown.', 409);
      list(ctx.db, 'sketches', 'class = {:c} && shown = true', { c: rec.getString('class') }).forEach(r => { if (r.id !== rec.id) { r.set('shown', false); ctx.db.save(r); } });
    }
    rec.set('shown', !!on);
    ctx.db.save(rec);
    return true;
  },

  apiTeacherSketchDelete: (ctx, classId, id) => {
    ctx.db.delete(ownSketch(ctx, classId, id));
    return true;
  },
};

module.exports = { API: API, save: save, forStudent: forStudent, cleanUp: cleanUp };
