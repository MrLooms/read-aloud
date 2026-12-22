// Discuss. A student writes a question or comment during a reading; only the teacher reads it, with the name. The teacher can put chosen ones
// on the projector and students' screens, without the name. Nothing here is ever sent to the AI or anywhere outside the server.

const ra = require(`${__hooks}/ra_lib.js`);
const { fail, find, list, text } = ra;

const MAX_LENGTH = 500;
const MAX_PER_READING = 40;       // per student
const INBOX = 200;

const activeFor = (db, classId) => find(db, 'sessions', 'class = {:c} && active = true', { c: classId });

// a few words either side of the word being read, from the chapter the class is on
function quoteAt(db, chapterId, word) {
  const n = Math.round(Number(word));
  if (!(n >= 0)) return '';
  const words = [];
  list(db, 'passages', 'chapter = {:c}', { c: chapterId }, 'ord').forEach(p => String(p.getString('text')).split(/\s+/).forEach(w => { if (w) words.push(w); }));
  if (n >= words.length) return '';
  const from = Math.max(0, n - 6), to = Math.min(words.length, n + 8);
  return ((from > 0 ? '…' : '') + words.slice(from, to).join(' ') + (to < words.length ? '…' : '')).slice(0, 300);
}

// Used by live_lib: a student's own comments from this reading, and the ones the teacher has put on screen (no names).
function forStudent(db, s, me) {
  return {
    mine: list(db, 'comments', 'student = {:m} && session = {:s}', { m: me.id, s: s.id }, 'ts').map(r => ({ id: r.id, body: r.getString('body') })),
    shown: list(db, 'comments', 'class = {:c} && session = {:s} && shown = true', { c: me.section, s: s.id }, 'ts').map(r => ({ id: r.id, body: r.getString('body'), quote: r.getString('quote') })),
  };
}

function ownComment(ctx, classId, id) {
  const cls = ra.ownClass(ctx, classId);
  const rec = find(ctx.db, 'comments', 'id = {:id} && class = {:c}', { id: text(id), c: cls.id });
  if (!rec) fail('No such comment.', 404);
  return rec;
}

const API = {
  apiStudentComment: (ctx, body, word) => {
    const me = ra.currentStudent(ctx);
    const s = activeFor(ctx.db, me.section);
    if (!s) fail('There is no reading right now.', 409);
    const clean = text(body).replace(/\s+/g, ' ').trim();
    if (!clean) fail('Write something first.');
    if (clean.length > MAX_LENGTH) fail('That is too long (' + MAX_LENGTH + ' letters at most).');
    if (list(ctx.db, 'comments', 'student = {:m} && session = {:s}', { m: me.id, s: s.id }).length >= MAX_PER_READING) fail('You have sent a lot this reading. Save the next one to say out loud.');
    const rec = new Record(ctx.db.findCollectionByNameOrId('comments'));
    rec.set('class', me.section); rec.set('student', me.id); rec.set('session', s.id);
    rec.set('body', clean); rec.set('quote', quoteAt(ctx.db, s.getString('chapter'), word)); rec.set('ts', Date.now());
    ctx.db.save(rec);
    return { id: rec.id, body: clean };
  },

  // Newest first. live marks the ones from the reading going on now.
  apiTeacherComments: (ctx, classId) => {
    const cls = ra.ownClass(ctx, classId);
    const s = activeFor(ctx.db, cls.id);
    const names = {};
    list(ctx.db, 'students', 'class = {:c}', { c: cls.id }, 'name').forEach(st => { names[st.id] = st.getString('name'); });
    return list(ctx.db, 'comments', 'class = {:c}', { c: cls.id }, '-ts').slice(0, INBOX).map(r => ({
      id: r.id, name: names[r.getString('student')] || '?', body: r.getString('body'), quote: r.getString('quote'), shown: r.getBool('shown'),
      ts: r.getFloat('ts'), live: !!s && r.getString('session') === s.id,
    }));
  },

  apiTeacherCommentShow: (ctx, classId, id, on) => {
    const rec = ownComment(ctx, classId, id);
    rec.set('shown', !!on);
    ctx.db.save(rec);
    return true;
  },

  apiTeacherCommentDelete: (ctx, classId, id) => {
    ctx.db.delete(ownComment(ctx, classId, id));
    return true;
  },
};

module.exports = { quoteAt: quoteAt, API: API, forStudent: forStudent };
