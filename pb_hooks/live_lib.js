// Phase 2: the live read. The teacher releases a chapter and controls where the class is in it.
// Students get only the released chapter (and earlier ones the teacher keeps open). Never a whole book.
// Position is a word number counted on a clock: startWord + minutes since startedAt * wpm. Each device works out its own line from it.

const ra = require(`${__hooks}/ra_lib.js`);
const { fail, find, list, text } = ra;

const MIN_WPM = 40, MAX_WPM = 400, DEFAULT_WPM = 150;

const wordsIn = s => String(s).split(/\s+/).filter(Boolean).length;
const nowMs = () => Date.now();

function chapterText(db, chapterId) {
  return list(db, 'passages', 'chapter = {:c}', { c: chapterId }, 'ord').map(p => p.getString('text')).join('\n\n');
}

function visibleIds(s) {
  try { const v = JSON.parse(s.getString('visible') || '[]'); return Array.isArray(v) ? v.map(String) : []; } catch (e) { return []; }
}

// Where the class is now, as a word number (may be fractional).
function positionAt(s, now) {
  const last = Math.max(0, s.getInt('wordCount') - 1);
  const start = s.getFloat('startWord');
  if (s.getBool('paused')) return Math.min(last, start);
  return Math.min(last, Math.max(0, start + (now - s.getFloat('startedAt')) / 60000 * s.getInt('wpm')));
}

function state(s, now) {
  return {
    id: s.id, rev: s.getInt('rev'), chapter: s.getString('chapter'), now: now,
    startWord: s.getFloat('startWord'), startedAt: s.getFloat('startedAt'), wpm: s.getInt('wpm'), paused: s.getBool('paused'),
    wordCount: s.getInt('wordCount'),
  };
}

function activeFor(db, classId) { return find(db, 'sessions', 'class = {:c} && active = true', { c: classId }); }

function ownChapter(ctx, id) {
  const teacher = ra.requireTeacher(ctx);
  const c = find(ctx.db, 'chapters', 'id = {:id} && book.teacher = {:t}', { id: text(id), t: teacher.id });
  if (!c) fail('No such chapter.', 404);
  return c;
}

function endSession(db, s) { s.set('active', false); s.set('rev', s.getInt('rev') + 1); db.save(s); }

function point(s, chapter, text_) {
  s.set('chapter', chapter.id);
  s.set('book', chapter.getString('book'));
  s.set('wordCount', wordsIn(text_));
  s.set('startWord', 0);
  s.set('startedAt', nowMs());
  s.set('paused', true);
}

const API = {
  // Start (or restart) the live read for a class at the start of a chapter.
  apiTeacherStartSession: (ctx, classId, chapterId) => {
    const cls = ra.ownClass(ctx, classId);
    const chapter = ownChapter(ctx, chapterId);
    const body = chapterText(ctx.db, chapter.id);
    if (!body.trim()) fail('That chapter has no text.');
    const old = activeFor(ctx.db, cls.id);
    if (old) endSession(ctx.db, old);
    const s = new Record(ctx.db.findCollectionByNameOrId('sessions'));
    s.set('class', cls.id);
    s.set('active', true);
    s.set('wpm', DEFAULT_WPM);
    s.set('rev', 1);
    s.set('visible', '[]');
    point(s, chapter, body);
    ctx.db.save(s);
    return { ok: true };
  },

  // The teacher's view of the live read: the text, the state, and the chapters of the book to release.
  apiTeacherSession: (ctx, classId) => {
    const cls = ra.ownClass(ctx, classId);
    const s = activeFor(ctx.db, cls.id);
    if (!s) return { active: false };
    const chapter = ctx.db.findRecordById('chapters', s.getString('chapter'));
    const book = ctx.db.findRecordById('books', s.getString('book'));
    const chapters = list(ctx.db, 'chapters', 'book = {:b}', { b: book.id }, 'ord').map(c => ({ id: c.id, ord: c.getInt('ord'), title: c.getString('title') }));
    return {
      active: true, className: cls.getString('name'), bookTitle: book.getString('title'), chapterTitle: chapter.getString('title'),
      text: chapterText(ctx.db, chapter.id), session: state(s, nowMs()), chapters: chapters, visible: visibleIds(s),
      students: list(ctx.db, 'students', 'class = {:c}', { c: cls.id }).length,
    };
  },

  // action: play | pause | seek | wpm | release | end.  value: a word number, a speed, or a chapter id. keep: leave the old chapter open to students.
  apiTeacherSessionControl: (ctx, classId, action, value, keep) => {
    const cls = ra.ownClass(ctx, classId);
    const s = activeFor(ctx.db, cls.id);
    if (!s) fail('There is no live read for this class.', 404);
    const now = nowMs();
    const here = Math.floor(positionAt(s, now));
    const last = Math.max(0, s.getInt('wordCount') - 1);
    const rebase = (word, paused) => { s.set('startWord', word); s.set('startedAt', now); s.set('paused', paused); };
    switch (text(action)) {
      case 'play': rebase(here >= last ? 0 : here, false); break;
      case 'pause': rebase(here, true); break;
      case 'seek': {
        const w = Math.round(Number(value));
        if (!isFinite(w) || w < 0 || w > last) fail('That place is not in the chapter.');
        rebase(w, s.getBool('paused'));
        break;
      }
      case 'wpm': {
        const n = Math.round(Number(value));
        if (!isFinite(n) || n < MIN_WPM || n > MAX_WPM) fail('Speed must be between ' + MIN_WPM + ' and ' + MAX_WPM + ' words a minute.');
        rebase(here, s.getBool('paused'));
        s.set('wpm', n);
        break;
      }
      case 'release': {
        const chapter = ownChapter(ctx, value);
        if (chapter.getString('book') !== s.getString('book')) fail('That chapter is from a different book.');
        const body = chapterText(ctx.db, chapter.id);
        if (!body.trim()) fail('That chapter has no text.');
        const ids = visibleIds(s).filter(id => id !== chapter.id);
        if (keep && s.getString('chapter') !== chapter.id && ids.indexOf(s.getString('chapter')) < 0) ids.push(s.getString('chapter'));
        s.set('visible', JSON.stringify(ids.slice(-60)));
        point(s, chapter, body);
        break;
      }
      case 'end': endSession(ctx.db, s); return { active: false };
      default: fail('Unknown control.');
    }
    s.set('rev', s.getInt('rev') + 1);
    ctx.db.save(s);
    return { session: state(s, now) };
  },

  // Light list of a book's chapters (no text), for choosing what to read.
  apiTeacherChapterList: (ctx, bookId) => {
    const teacher = ra.requireTeacher(ctx);
    const book = find(ctx.db, 'books', 'id = {:id} && teacher = {:t}', { id: text(bookId), t: teacher.id });
    if (!book) fail('No such book.', 404);
    const words = {};
    list(ctx.db, 'passages', 'book = {:b}', { b: book.id }).forEach(p => { words[p.getString('chapter')] = (words[p.getString('chapter')] || 0) + p.getInt('wordCount'); });
    return list(ctx.db, 'chapters', 'book = {:b}', { b: book.id }, 'ord').map(c => ({ id: c.id, ord: c.getInt('ord'), title: c.getString('title'), words: words[c.id] || 0 }));
  },

  // A student's poll. haveChapter is the chapter whose text the page already holds, so the text is sent only when it is new.
  apiStudentSession: (ctx, haveChapter) => {
    const me = ra.currentStudent(ctx);
    const s = activeFor(ctx.db, me.section);
    if (!s) return { active: false };
    const chapterId = s.getString('chapter');
    const out = { active: true, session: state(s, nowMs()), visible: visibleIds(s).map(id => {
      const c = find(ctx.db, 'chapters', 'id = {:id}', { id: id });
      return c ? { id: c.id, title: c.getString('title') } : null;
    }).filter(Boolean) };
    if (text(haveChapter) !== chapterId) {
      const chapter = ctx.db.findRecordById('chapters', chapterId);
      out.title = chapter.getString('title');
      out.bookTitle = ctx.db.findRecordById('books', s.getString('book')).getString('title');
      out.text = chapterText(ctx.db, chapterId);
    }
    return out;
  },

  // An earlier chapter, only if the teacher is keeping it open for this class.
  apiStudentChapter: (ctx, chapterId) => {
    const me = ra.currentStudent(ctx);
    const s = activeFor(ctx.db, me.section);
    if (!s) fail('Nothing is open right now.', 404);
    const id = text(chapterId);
    if (id !== s.getString('chapter') && visibleIds(s).indexOf(id) < 0) fail('Your teacher has not opened that chapter.', 403);
    const chapter = ctx.db.findRecordById('chapters', id);
    return { title: chapter.getString('title'), text: chapterText(ctx.db, id) };
  },
};

const READ_ONLY = ['apiTeacherChapterList', 'apiTeacherSession', 'apiStudentSession', 'apiStudentChapter'];

module.exports = { API: API, READ_ONLY: READ_ONLY };
