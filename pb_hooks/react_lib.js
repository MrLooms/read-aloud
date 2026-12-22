// Reactions. A student taps one during a reading; it is kept with the word they were on. The student sees only their own, on their own screen.
// The teacher sees counts, names, and (if they switch it on) where in the text each one was sent. Nothing leaves the server.

const ra = require(`${__hooks}/ra_lib.js`);
const { fail, find, list, text } = ra;

const KINDS = ['love', 'funny', 'surprised', 'sad', 'wonder', 'confused'];
const COOLDOWN = 30 * 1000;                   // between one student's reactions
const RECENT = 3 * 60 * 1000;                 // "confused just now"

const activeFor = (db, classId) => find(db, 'sessions', 'class = {:c} && active = true', { c: classId });
const mineIn = (db, s, me) => list(db, 'reactions', 'session = {:s} && student = {:m}', { s: s.id, m: me.id }, 'ts');
// seconds until this student may react again
const waitFor = (rows, now) => rows.length ? Math.max(0, Math.ceil((rows[rows.length - 1].getFloat('ts') + COOLDOWN - now) / 1000)) : 0;

// Used by live_lib: a student's own reactions in the chapter being read, and how long until the next one.
function forStudent(db, s, me) {
  const rows = mineIn(db, s, me);
  const chapter = s.getString('chapter');
  return {
    mine: rows.filter(r => r.getString('chapter') === chapter && r.getInt('word') >= 0).map(r => ({ kind: r.getString('kind'), word: r.getInt('word') })),
    wait: waitFor(rows, Date.now()),
  };
}

const API = {
  apiStudentReact: (ctx, kind, word) => {
    const me = ra.currentStudent(ctx);
    const s = activeFor(ctx.db, me.section);
    if (!s) fail('There is no reading right now.', 409);
    if (KINDS.indexOf(text(kind)) < 0) fail('Choose one of the buttons.');
    const now = Date.now();
    const wait = waitFor(mineIn(ctx.db, s, me), now);
    if (wait > 0) fail('You can react again in ' + wait + ' seconds.', 429);
    let n = Math.round(Number(word));
    if (!(n >= 0 && n < s.getInt('wordCount'))) n = -1;
    const rec = new Record(ctx.db.findCollectionByNameOrId('reactions'));
    rec.set('class', me.section); rec.set('student', me.id); rec.set('session', s.id); rec.set('chapter', s.getString('chapter'));
    rec.set('word', n); rec.set('kind', text(kind)); rec.set('ts', now);
    ctx.db.save(rec);
    return { kind: text(kind), word: n, wait: COOLDOWN / 1000 };
  },

  // For the chapter being read now: a count and the names behind each reaction, who was confused just now, and where each was sent.
  apiTeacherReactions: (ctx, classId) => {
    const cls = ra.ownClass(ctx, classId);
    const s = activeFor(ctx.db, cls.id);
    if (!s) return { active: false };
    const names = {};
    list(ctx.db, 'students', 'class = {:c}', { c: cls.id }, 'name').forEach(st => { names[st.id] = st.getString('name'); });
    const out = { active: true, chapter: s.getString('chapter'), counts: {}, names: {}, confusedNow: [], spots: [] };
    KINDS.forEach(k => { out.counts[k] = 0; out.names[k] = []; });
    const since = Date.now() - RECENT;
    list(ctx.db, 'reactions', 'session = {:s} && chapter = {:h}', { s: s.id, h: out.chapter }, 'ts').forEach(r => {
      const k = r.getString('kind'), name = names[r.getString('student')] || '?';
      if (out.counts[k] === undefined) return;
      out.counts[k]++;
      if (out.names[k].indexOf(name) < 0) out.names[k].push(name);
      if (k === 'confused' && r.getFloat('ts') >= since && out.confusedNow.indexOf(name) < 0) out.confusedNow.push(name);
      if (r.getInt('word') >= 0) out.spots.push({ kind: k, word: r.getInt('word'), name: name });
    });
    return out;
  },
};

module.exports = { API: API, forStudent: forStudent };
