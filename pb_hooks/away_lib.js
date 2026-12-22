// Time away. During a reading the student's page reports when it is left (another tab or window, or closed) and when it is back.
// Times are the server's. Gaps under three seconds are not kept. Students are told on the reading page. Only their teacher sees it.

const ra = require(`${__hooks}/ra_lib.js`);
const { find, list, fail } = ra;

const MIN = 3000;                              // shorter than this is a slip, not leaving
const MAX_BACKDATE = 4 * 3600;                 // seconds
const MAX_PER_READING = 300;                   // rows per student
const KEEP = 60 * 24 * 3600 * 1000;

const activeFor = (db, classId) => find(db, 'sessions', 'class = {:c} && active = true', { c: classId });
const openOf = (db, s, studentId) => find(db, 'aways', 'student = {:m} && session = {:s} && end = 0', { m: studentId, s: s.id });

function add(db, s, me, start, end) {
  if (list(db, 'aways', 'student = {:m} && session = {:s}', { m: me.id, s: s.id }).length >= MAX_PER_READING) return;
  const rec = new Record(db.findCollectionByNameOrId('aways'));
  rec.set('class', me.section); rec.set('student', me.id); rec.set('session', s.id); rec.set('start', start); rec.set('end', end);
  db.save(rec);
}
function finish(db, rec, now) {
  if (now - rec.getFloat('start') < MIN) return db.delete(rec);
  rec.set('end', now);
  db.save(rec);
}

// Used by live_lib when a reading ends: anyone still away stops counting there.
function endReading(db, s, now) {
  list(db, 'aways', 'session = {:s} && end = 0', { s: s.id }).forEach(r => finish(db, r, now));
}

function cleanUp(db, now) {
  list(db, 'aways', 'start < {:t}', { t: now - KEEP }).forEach(r => db.delete(r));
}

// { id: { times, ms, away } } for rows of one reading
function totals(rows, now) {
  const out = {};
  rows.forEach(r => {
    const id = r.getString('student'), end = r.getFloat('end');
    const t = out[id] || (out[id] = { times: 0, ms: 0, away: false });
    t.times++;
    t.ms += Math.max(0, (end || now) - r.getFloat('start'));
    if (!end) t.away = true;
  });
  return out;
}
function namesOf(db, classId) {
  const names = {};
  list(db, 'students', 'class = {:c}', { c: classId }, 'name').forEach(st => { names[st.id] = st.getString('name'); });
  return names;
}
const table = (t, names) => Object.keys(t).map(id => ({ name: names[id] || '?', times: t[id].times, seconds: Math.round(t[id].ms / 1000), away: t[id].away }))
  .sort((a, b) => b.seconds - a.seconds);

const API = {
  // away true: the page was left, seconds ago. false: it is back; seconds is how long the page thinks it was gone, used only
  // when the leaving was never received.
  apiStudentAway: (ctx, away, seconds) => {
    const me = ra.currentStudent(ctx);
    const s = activeFor(ctx.db, me.section);
    if (!s) return false;
    const now = Date.now();
    let gone = Number(seconds);
    gone = gone > 0 ? Math.min(MAX_BACKDATE, gone) * 1000 : 0;
    const open = openOf(ctx.db, s, me.id);
    if (away) { if (!open) add(ctx.db, s, me, now - gone, 0); }
    else if (open) finish(ctx.db, open, now);
    else if (gone >= MIN) add(ctx.db, s, me, now - gone, now);
    return true;
  },

  // The reading going on now: everyone who has left at least once, longest first.
  apiTeacherAway: (ctx, classId) => {
    const cls = ra.ownClass(ctx, classId);
    const s = activeFor(ctx.db, cls.id);
    if (!s) return { active: false };
    const rows = list(ctx.db, 'aways', 'session = {:s}', { s: s.id });
    return { active: true, students: table(totals(rows, Date.now()), namesOf(ctx.db, cls.id)) };
  },

  // Past readings of one class, newest first, for the class page.
  apiTeacherAwayHistory: (ctx, classId) => {
    const cls = ra.ownClass(ctx, classId);
    const names = namesOf(ctx.db, cls.id);
    const readings = {};
    list(ctx.db, 'aways', 'class = {:c}', { c: cls.id }, '-start').forEach(r => {
      const k = r.getString('session');
      (readings[k] = readings[k] || []).push(r);
    });
    return Object.keys(readings).map(k => {
      const rows = readings[k];
      return { ts: Math.min.apply(null, rows.map(r => r.getFloat('start'))), students: table(totals(rows, Date.now()), names) };
    }).sort((a, b) => b.ts - a.ts);
  },
};

module.exports = { API: API, endReading: endReading, cleanUp: cleanUp };
