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
// In audio mode the clock counts seconds of the audiobook (at the chosen playback speed); otherwise words at words-a-minute.
function positionAt(s, now) {
  const audio = s.getBool('audio');
  const last = audio ? s.getFloat('span') : Math.max(0, s.getInt('wordCount') - 1);
  const start = s.getFloat('startWord');
  if (s.getBool('paused')) return Math.min(last, start);
  const per = audio ? (now - s.getFloat('startedAt')) / 1000 * (s.getInt('rate') || 100) / 100 : (now - s.getFloat('startedAt')) / 60000 * s.getInt('wpm');
  return Math.min(last, Math.max(0, start + per));
}

const audioLib = () => require(`${__hooks}/audio_lib.js`);

// the word being spoken at a given second: the last word whose time has come
function wordAtTime(times, sec) {
  let lo = 0, hi = times.length - 1, at = 0;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (times[mid] <= sec) { at = mid; lo = mid + 1; } else hi = mid - 1; }
  return at;
}

function state(s, now) {
  return {
    id: s.id, rev: s.getInt('rev'), chapter: s.getString('chapter'), now: now,
    startWord: s.getFloat('startWord'), startedAt: s.getFloat('startedAt'), wpm: s.getInt('wpm'), paused: s.getBool('paused'),
    wordCount: s.getInt('wordCount'), audio: s.getBool('audio'), rate: s.getInt('rate') || 100, span: s.getFloat('span'),
  };
}

function activeFor(db, classId) { return find(db, 'sessions', 'class = {:c} && active = true', { c: classId }); }

// what the teacher has turned off for a class
const switchesOf = cls => ({ sketch: cls.getBool('noSketch'), words: cls.getBool('noWords') });
const SWITCHES = { sketch: 'noSketch', words: 'noWords' };

function ownChapter(ctx, id) {
  const teacher = ra.requireTeacher(ctx);
  const c = find(ctx.db, 'chapters', 'id = {:id} && book.teacher = {:t}', { id: text(id), t: teacher.id });
  if (!c) fail('No such chapter.', 404);
  return c;
}

// where the reading had got to stays on the record, so the class page can say where to carry on
function stopClock(s) { const now = nowMs(); s.set('startWord', positionAt(s, now)); s.set('startedAt', now); s.set('paused', true); }
const lastSession = (db, filter, params) => list(db, 'sessions', filter, params, '-startedAt')[0] || null;
// the word an ended reading stopped on, and whether that was the end of the chapter
function stoppedAt(db, s) {
  const count = s.getInt('wordCount');
  let word = Math.floor(s.getFloat('startWord'));
  if (s.getBool('audio')) {   // that one counted seconds
    const info = audioLib().playerInfo(db, s.getString('chapter'));
    word = info ? wordAtTime(info.times, s.getFloat('startWord')) : 0;
  }
  return { word: word, finished: word >= Math.max(count * 0.9, count - 30) };
}
// the last reading of a class: which chapter, and whether it got to the end
function lastRead(db, classId) {
  const s = lastSession(db, 'class = {:c}', { c: classId });
  if (!s) return null;
  return { book: s.getString('book'), chapter: s.getString('chapter'), finished: stoppedAt(db, s).finished };
}

function endSession(db, s) { require(`${__hooks}/away_lib.js`).endReading(db, s, nowMs()); require(`${__hooks}/pad_lib.js`).endReading(db, s); stopClock(s); s.set('active', false); s.set('rev', s.getInt('rev') + 1); db.save(s); }

function point(db, s, chapter, text_) {
  s.set('chapter', chapter.id);
  s.set('book', chapter.getString('book'));
  s.set('wordCount', wordsIn(text_));
  s.set('startWord', 0);
  s.set('startedAt', nowMs());
  s.set('paused', true);
  s.set('asked', '[]');
  // keep following the audiobook into the next chapter if it has one
  const info = s.getBool('audio') ? audioLib().playerInfo(db, chapter.id) : null;
  s.set('audio', !!info);
  s.set('span', info ? info.duration : Math.max(0, wordsIn(text_) - 1));
}

const API = {
  // Start the live read for a class on a chapter: where it was left off, or at the start if it was finished.
  apiTeacherStartSession: (ctx, classId, chapterId, keep) => {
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
    // chapters the class has already had stay open to students, if the teacher asks for that
    const before = keep === true ? lastSession(ctx.db, 'class = {:c} && book = {:b}', { c: cls.id, b: chapter.getString('book') }) : null;
    const earlier = before ? visibleIds(before).concat(before.getString('chapter')) : [];
    s.set('visible', JSON.stringify(earlier.filter((id, i) => id !== chapter.id && earlier.indexOf(id) === i).slice(-60)));
    s.set('rate', 100);
    point(ctx.db, s, chapter, body);
    const left = lastSession(ctx.db, 'class = {:c} && chapter = {:h}', { c: cls.id, h: chapter.id });
    const at = left ? stoppedAt(ctx.db, left) : null;
    if (at && !at.finished) s.set('startWord', Math.min(at.word, Math.max(0, wordsIn(body) - 1)));
    ctx.db.save(s);
    return { ok: true };
  },

  // The teacher's view of the live read: the text, the state, and the chapters of the book to release.
  apiTeacherSession: (ctx, classId, have) => {
    const cls = ra.ownClass(ctx, classId);
    const s = activeFor(ctx.db, cls.id);
    if (!s) return { active: false, last: lastRead(ctx.db, cls.id) };
    // the reading screen asks often: it says what it already holds, and only the clock is sent while that has not changed
    const key = s.getString('chapter') + (s.getBool('audio') ? '|a' : '|');
    if (text(have) === key) return { active: true, same: true, session: state(s, nowMs()) };
    const chapter = ctx.db.findRecordById('chapters', s.getString('chapter'));
    const book = ctx.db.findRecordById('books', s.getString('book'));
    const chapters = list(ctx.db, 'chapters', 'book = {:b}', { b: book.id }, 'ord').map(c => ({ id: c.id, ord: c.getInt('ord'), title: c.getString('title') }));
    return {
      active: true, key: key, bookId: book.id, className: cls.getString('name'), bookTitle: book.getString('title'), chapterTitle: chapter.getString('title'),
      text: chapterText(ctx.db, chapter.id), session: state(s, nowMs()), chapters: chapters, visible: visibleIds(s),
      students: list(ctx.db, 'students', 'class = {:c}', { c: cls.id }).length,
      audioInfo: audioLib().playerInfo(ctx.db, chapter.id), off: switchesOf(cls),
    };
  },

  // Turns sketching or word meanings off (or back on) for a class. It stays that way until changed.
  apiTeacherSwitch: (ctx, classId, what, on) => {
    const cls = ra.ownClass(ctx, classId);
    const key = text(what);
    if (!Object.prototype.hasOwnProperty.call(SWITCHES, key)) fail('Unknown setting.');
    cls.set(SWITCHES[key], on !== true);
    ctx.db.save(cls);
    return switchesOf(cls);
  },

  // action: play | pause | seek | wpm | release | end.  value: a word number, a speed, or a chapter id. keep: leave the old chapter open to students.
  apiTeacherSessionControl: (ctx, classId, action, value, keep) => {
    const cls = ra.ownClass(ctx, classId);
    const s = activeFor(ctx.db, cls.id);
    if (!s) fail('There is no live read for this class.', 404);
    const now = nowMs();
    const inAudio = s.getBool('audio');
    const here = inAudio ? positionAt(s, now) : Math.floor(positionAt(s, now));
    const last = inAudio ? s.getFloat('span') : Math.max(0, s.getInt('wordCount') - 1);
    const lastWord = Math.max(0, s.getInt('wordCount') - 1);
    const info = () => audioLib().playerInfo(ctx.db, s.getString('chapter'));
    const rebase = (word, paused) => { s.set('startWord', word); s.set('startedAt', now); s.set('paused', paused); };
    switch (text(action)) {
      case 'play': rebase(here >= last - (inAudio ? 0.5 : 0) ? 0 : here, false); break;
      case 'pause': rebase(here, true); break;
      case 'seek': {
        const w = Math.round(Number(value));
        if (!isFinite(w) || w < 0 || w > lastWord) fail('That place is not in the chapter.');
        if (inAudio) { const i = info(); rebase(i ? Math.max(0, i.times[w] - 0.2) : 0, s.getBool('paused')); }   // a moment early, so the line is not missed
        else rebase(w, s.getBool('paused'));
        break;
      }
      case 'audio': {
        const i = info();
        if (value && !i) fail('This chapter has no audiobook yet.');
        if (!!value === inAudio) break;
        if (value) { s.set('audio', true); s.set('span', i.duration); rebase(i.times[Math.min(lastWord, Math.floor(here))] || 0, s.getBool('paused')); }
        else { const word = i ? wordAtTime(i.times, here) : 0; s.set('audio', false); s.set('span', lastWord); rebase(word, s.getBool('paused')); }
        break;
      }
      case 'rate': {
        const n = Math.round(Number(value));
        if (!isFinite(n) || n < 70 || n > 130) fail('Speed must be between 70% and 130%.');
        if (!inAudio) fail('Turn the audiobook on first.');
        rebase(here, s.getBool('paused'));
        s.set('rate', n);
        break;
      }
      case 'wpm': {
        if (inAudio) fail('The audiobook sets the pace. Use its speed control, or turn it off.');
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
        point(ctx.db, s, chapter, body);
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
  apiStudentSession: (ctx, haveChapter, haveAudio) => {
    const me = ra.currentStudent(ctx);
    const s = activeFor(ctx.db, me.section);
    if (!s) return { active: false };
    const chapterId = s.getString('chapter');
    const out = { active: true, session: state(s, nowMs()), visible: visibleIds(s).map(id => {
      const c = find(ctx.db, 'chapters', 'id = {:id}', { id: id });
      return c ? { id: c.id, title: c.getString('title') } : null;
    }).filter(Boolean) };
    const open = require(`${__hooks}/check_lib.js`).openFor(ctx.db, s, me);
    out.questions = open;
    out.off = switchesOf(ctx.db.findRecordById('classes', me.section));
    out.discuss = require(`${__hooks}/discuss_lib.js`).forStudent(ctx.db, s, me);
    out.react = require(`${__hooks}/react_lib.js`).forStudent(ctx.db, s, me);
    out.sketch = require(`${__hooks}/sketch_lib.js`).forStudent(ctx.db, s, me);
    out.pad = require(`${__hooks}/pad_lib.js`).forStudent(ctx.db, s, me);
    if (s.getBool('audio') && text(haveAudio) !== chapterId) out.audioInfo = audioLib().playerInfo(ctx.db, chapterId);
    if (text(haveChapter) !== chapterId) {
      const chapter = ctx.db.findRecordById('chapters', chapterId);
      out.title = chapter.getString('title');
      out.bookTitle = ctx.db.findRecordById('books', s.getString('book')).getString('title');
      out.text = chapterText(ctx.db, chapterId);
      out.tappable = require(`${__hooks}/words_lib.js`).tappableIn(ctx.db, s.getString('book'), chapterId, out.text);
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
    const body = chapterText(ctx.db, id);
    return { title: chapter.getString('title'), text: body, tappable: require(`${__hooks}/words_lib.js`).tappableIn(ctx.db, s.getString('book'), id, body) };
  },
};

const READ_ONLY = ['apiTeacherChapterList', 'apiTeacherSession', 'apiStudentSession', 'apiStudentChapter'];

module.exports = { API: API, READ_ONLY: READ_ONLY };
