// Character and place tracker. During a reading a student notes who and where they have met; the notes stay with the book and
// only that student and their teacher see them. Nothing here is ever sent to the AI or anywhere outside the server.

const ra = require(`${__hooks}/ra_lib.js`);
const { fail, find, list, text } = ra;

const KINDS = ['character', 'place'];
const MAX_NAME = 60;
const MAX_NOTE = 300;
const MAX_PER_BOOK = 200;      // notes per student
const INBOX = 600;             // most the class page lists

const oneLine = v => text(v).replace(/\s+/g, ' ').trim();

function reading(ctx) {
  const me = ra.currentStudent(ctx);
  const s = find(ctx.db, 'sessions', 'class = {:c} && active = true', { c: me.section });
  if (!s) fail('There is no reading right now.', 409);
  return { me: me, s: s };
}
const rowsOf = (db, me, bookId) => list(db, 'tracker', 'student = {:m} && book = {:b}', { m: me.id, b: bookId }, 'ts');
const view = r => ({ id: r.id, kind: r.getString('kind'), name: r.getString('name'), note: r.getString('note'), chapter: r.getString('chapter'), quote: r.getString('quote'), ts: r.getFloat('ts') });
const mine = (db, me, bookId) => rowsOf(db, me, bookId).map(view);

const API = {
  // the student's notes on the book being read
  apiStudentTracker: (ctx) => {
    const { me, s } = reading(ctx);
    return mine(ctx.db, me, s.getString('book'));
  },

  apiStudentTrackerAdd: (ctx, kind, name, note, word) => {
    const { me, s } = reading(ctx);
    const k = text(kind);
    if (KINDS.indexOf(k) < 0) fail('Choose a character or a place.');
    let who = oneLine(name);
    const what = oneLine(note);
    if (!who) fail('Type a name first.');
    if (who.length > MAX_NAME) fail('That name is too long (' + MAX_NAME + ' letters at most).');
    if (what.length > MAX_NOTE) fail('That note is too long (' + MAX_NOTE + ' letters at most).');
    const book = s.getString('book');
    const rows = rowsOf(ctx.db, me, book);
    if (rows.length >= MAX_PER_BOOK) fail('You have a lot of notes on this book. Delete one to add another.');
    // the same name keeps the spelling it was first given, so its notes stay together
    const same = rows.filter(r => r.getString('kind') === k && r.getString('name').toLowerCase() === who.toLowerCase())[0];
    if (same) who = same.getString('name');
    const chapter = ctx.db.findRecordById('chapters', s.getString('chapter'));
    const rec = new Record(ctx.db.findCollectionByNameOrId('tracker'));
    rec.set('class', me.section); rec.set('student', me.id); rec.set('book', book);
    rec.set('kind', k); rec.set('name', who); rec.set('note', what); rec.set('chapter', chapter.getString('title'));
    rec.set('quote', require(`${__hooks}/discuss_lib.js`).quoteAt(ctx.db, s.getString('chapter'), word));
    rec.set('ts', Date.now());
    ctx.db.save(rec);
    return mine(ctx.db, me, book);
  },

  apiStudentTrackerDelete: (ctx, id) => {
    const { me, s } = reading(ctx);
    const rec = find(ctx.db, 'tracker', 'id = {:id} && student = {:m}', { id: text(id), m: me.id });
    if (!rec) fail('No such note.', 404);
    ctx.db.delete(rec);
    return mine(ctx.db, me, s.getString('book'));
  },

  // every note from this class, with names, for the class page
  apiTeacherTracker: (ctx, classId) => {
    const cls = ra.ownClass(ctx, classId);
    const names = {}, books = {};
    list(ctx.db, 'students', 'class = {:c}', { c: cls.id }, 'name').forEach(st => { names[st.id] = st.getString('name'); });
    const title = id => {
      if (!(id in books)) { const b = find(ctx.db, 'books', 'id = {:id}', { id: id }); books[id] = b ? b.getString('title') : ''; }
      return books[id];
    };
    return list(ctx.db, 'tracker', 'class = {:c}', { c: cls.id }, '-ts').slice(0, INBOX)
      .filter(r => names[r.getString('student')])
      .map(r => Object.assign(view(r), { student: names[r.getString('student')], book: title(r.getString('book')) }));
  },

  apiTeacherTrackerDelete: (ctx, classId, id) => {
    const cls = ra.ownClass(ctx, classId);
    const rec = find(ctx.db, 'tracker', 'id = {:id} && class = {:c}', { id: text(id), c: cls.id });
    if (!rec) fail('No such note.', 404);
    ctx.db.delete(rec);
    return true;
  },
};

module.exports = { API: API };
