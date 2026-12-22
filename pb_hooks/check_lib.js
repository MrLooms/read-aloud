// Phase 4: checkpoints. The teacher writes questions for a chapter (multiple choice, short answer, or "pause and infer" tied to a place in the text).
// During a live read the teacher opens one question; students see it (never the right answer), answer, and the teacher watches the tally.
// The pulse check is four taps ("confused / got it / loving it / surprised") that only the teacher sees, as counts and names.
// Questions are written by the teacher; the AI only drafts them from the teacher's own book text, and the teacher approves each one.

const ra = require(`${__hooks}/ra_lib.js`);
const { fail, find, list, text } = ra;

const KINDS = ['mc', 'short', 'infer'];
const PULSES = ['confused', 'gotit', 'loving', 'surprised'];
const PULSE_WINDOW = 3 * 60 * 1000;           // a vote counts for three minutes unless the teacher clears the board sooner
const MAX_PER_CHAPTER = 40;

const wordsIn = s => String(s).split(/\s+/).filter(Boolean).length;
const nowMs = () => Date.now();

function ownBook(ctx, id) {
  const teacher = ra.requireTeacher(ctx);
  const book = find(ctx.db, 'books', 'id = {:id} && teacher = {:t}', { id: text(id), t: teacher.id });
  if (!book) fail('No such book.', 404);
  return book;
}
function paragraphsOf(db, chapterId) {
  const out = [];
  list(db, 'passages', 'chapter = {:c}', { c: chapterId }, 'ord').forEach(p => String(p.getString('text')).split(/\n{2,}/).forEach(x => { if (x.trim()) out.push(x); }));
  return out;
}
// the word number that ends paragraph n (1-based); -1 when n is 0 or past the end
function wordAfterPara(db, chapterId, n) {
  if (!(n >= 1)) return -1;
  const paras = paragraphsOf(db, chapterId);
  if (n > paras.length) return -1;
  let w = 0;
  for (let i = 0; i < n; i++) w += wordsIn(paras[i]);
  return w - 1;
}
const optionsOf = rec => { try { const o = JSON.parse(rec.getString('options') || '[]'); return Array.isArray(o) ? o.map(String) : []; } catch (e) { return []; } };
function activeFor(db, classId) { return find(db, 'sessions', 'class = {:c} && active = true', { c: classId }); }

function teacherView(rec) {
  return { id: rec.id, chapter: rec.getString('chapter'), kind: rec.getString('kind'), prompt: rec.getString('prompt'), options: optionsOf(rec), answer: rec.getInt('answer'), afterPara: rec.getInt('afterPara'), afterWord: rec.getInt('afterWord'), ord: rec.getInt('ord') };
}

// what students may see: never the right answer
function studentView(rec) {
  return { id: rec.id, kind: rec.getString('kind'), prompt: rec.getString('prompt'), options: optionsOf(rec) };
}

// Used by live_lib: the question open to a student, and whether they already answered it.
function openFor(db, s, me) {
  const id = s.getString('checkpoint');
  if (!id) return null;
  const rec = find(db, 'checkpoints', 'id = {:id} && chapter = {:c}', { id: id, c: s.getString('chapter') });
  if (!rec) return null;
  const mine = find(db, 'responses', 'checkpoint = {:c} && student = {:s}', { c: rec.id, s: me.id });
  const v = studentView(rec);
  v.mine = mine ? mine.getString('answer') : null;
  if (mine && rec.getString('kind') === 'mc') { v.correct = mine.getBool('correct'); v.answer = rec.getInt('answer'); }
  return v;
}

function cleanOptions(kind, optionsIn, answerIn) {
  if (kind !== 'mc') return { options: [], answer: 0 };
  const options = (Array.isArray(optionsIn) ? optionsIn : []).map(o => text(o).replace(/\s+/g, ' ').slice(0, 200)).filter(Boolean);
  if (options.length < 2 || options.length > 5) fail('A multiple choice question needs 2 to 5 choices.');
  const answer = Math.round(Number(answerIn));
  if (!(answer >= 0 && answer < options.length)) fail('Choose which answer is right.');
  return { options: options, answer: answer };
}

function savedFrom(ctx, rec, chapter, q) {
  const kind = text(q && q.kind);
  if (KINDS.indexOf(kind) < 0) fail('Choose the kind of question.');
  const prompt = text(q.prompt).replace(/\s+/g, ' ');
  if (!prompt) fail('Write the question.');
  if (prompt.length > 600) fail('The question is too long (600 letters at most).');
  const o = cleanOptions(kind, q.options, q.answer);
  let afterPara = Math.round(Number(q.afterPara) || 0);
  if (kind !== 'infer') afterPara = 0;
  const paras = paragraphsOf(ctx.db, chapter.id).length;
  if (afterPara < 0 || afterPara > paras) fail('That chapter has ' + paras + ' paragraphs.');
  rec.set('chapter', chapter.id); rec.set('book', chapter.getString('book'));
  rec.set('kind', kind); rec.set('prompt', prompt);
  rec.set('options', JSON.stringify(o.options)); rec.set('answer', o.answer);
  rec.set('afterPara', afterPara); rec.set('afterWord', afterPara ? wordAfterPara(ctx.db, chapter.id, afterPara) : -1);
  ctx.db.save(rec);
  return rec;
}

const API = {
  /* ----- teacher: writing questions ----- */

  apiTeacherQuestions: (ctx, bookId) => {
    const book = ownBook(ctx, bookId);
    const chapters = {};
    list(ctx.db, 'chapters', 'book = {:b}', { b: book.id }, 'ord').forEach(c => { chapters[c.id] = c.getInt('ord'); });
    const out = list(ctx.db, 'checkpoints', 'book = {:b}', { b: book.id }).map(teacherView);
    out.sort((a, b) => (chapters[a.chapter] - chapters[b.chapter]) || (a.afterWord - b.afterWord) || (a.ord - b.ord));
    return out;
  },

  apiTeacherQuestionSave: (ctx, bookId, chapterId, q) => {
    const book = ownBook(ctx, bookId);
    const chapter = find(ctx.db, 'chapters', 'id = {:id} && book = {:b}', { id: text(chapterId), b: book.id });
    if (!chapter) fail('No such chapter.', 404);
    let rec;
    if (q && q.id) {
      rec = find(ctx.db, 'checkpoints', 'id = {:id} && book = {:b}', { id: text(q.id), b: book.id });
      if (!rec) fail('No such question.', 404);
    } else {
      if (list(ctx.db, 'checkpoints', 'chapter = {:c}', { c: chapter.id }).length >= MAX_PER_CHAPTER) fail('A chapter can have at most ' + MAX_PER_CHAPTER + ' questions.');
      rec = new Record(ctx.db.findCollectionByNameOrId('checkpoints'));
      rec.set('ord', list(ctx.db, 'checkpoints', 'chapter = {:c}', { c: chapter.id }).length);
    }
    return teacherView(savedFrom(ctx, rec, chapter, q));
  },

  // Several at once (the AI's drafts the teacher approved).
  apiTeacherQuestionsSave: (ctx, bookId, chapterId, items) => {
    if (!Array.isArray(items) || !items.length) fail('There is nothing to save.');
    if (items.length > 20) fail('Save at most 20 questions at a time.');
    items.forEach(q => API.apiTeacherQuestionSave(ctx, bookId, chapterId, Object.assign({}, q, { id: '' })));
    return { saved: items.length };
  },

  apiTeacherQuestionDelete: (ctx, bookId, id) => {
    const book = ownBook(ctx, bookId);
    const rec = find(ctx.db, 'checkpoints', 'id = {:id} && book = {:b}', { id: text(id), b: book.id });
    if (!rec) fail('No such question.', 404);
    ctx.db.delete(rec);
    return true;
  },

  apiTeacherAiQuestions: (ctx, bookId, chapterId) => {
    const book = ownBook(ctx, bookId);
    const chapter = find(ctx.db, 'chapters', 'id = {:id} && book = {:b}', { id: text(chapterId), b: book.id });
    if (!chapter) fail('No such chapter.', 404);
    const paras = paragraphsOf(ctx.db, chapter.id);
    return require(`${__hooks}/ai_lib.js`).questions(ctx, paras);
  },

  /* ----- teacher: live ----- */

  // Open a question to the class (id) or close the open one ('').
  apiTeacherAsk: (ctx, classId, id) => {
    const cls = ra.ownClass(ctx, classId);
    const s = activeFor(ctx.db, cls.id);
    if (!s) fail('There is no live read for this class.', 404);
    if (text(id)) {
      const rec = find(ctx.db, 'checkpoints', 'id = {:id} && chapter = {:c}', { id: text(id), c: s.getString('chapter') });
      if (!rec) fail('That question is not for the chapter being read.', 404);
      s.set('checkpoint', rec.id);
    } else s.set('checkpoint', '');
    s.set('rev', s.getInt('rev') + 1);
    ctx.db.save(s);
    return { open: s.getString('checkpoint') };
  },

  // What the console polls: the open question's tally and the pulse board.
  apiTeacherLive: (ctx, classId) => {
    const cls = ra.ownClass(ctx, classId);
    const s = activeFor(ctx.db, cls.id);
    if (!s) return { active: false };
    const students = list(ctx.db, 'students', 'class = {:c}', { c: cls.id }, 'name');
    const names = {};
    students.forEach(st => { names[st.id] = st.getString('name'); });
    const out = { active: true, open: null, pulse: {}, pulseNames: {}, total: students.length };
    const id = s.getString('checkpoint');
    if (id) {
      const rec = find(ctx.db, 'checkpoints', 'id = {:id}', { id: id });
      if (rec) {
        const rows = list(ctx.db, 'responses', 'checkpoint = {:c} && class = {:k}', { c: rec.id, k: cls.id }, 'created');
        const v = teacherView(rec);
        v.count = rows.length;
        v.counts = v.options.map(() => 0);
        v.answers = [];
        rows.forEach(r => {
          if (v.kind === 'mc') { const i = Number(r.getString('answer')); if (i >= 0 && i < v.counts.length) v.counts[i]++; }
          else v.answers.push({ name: names[r.getString('student')] || '?', answer: r.getString('answer') });
        });
        out.open = v;
      }
    }
    const since = Math.max(s.getFloat('pulseSince'), nowMs() - PULSE_WINDOW);
    PULSES.forEach(k => { out.pulse[k] = 0; out.pulseNames[k] = []; });
    list(ctx.db, 'pulses', 'class = {:c} && ts >= {:t}', { c: cls.id, t: since }).forEach(p => {
      const k = p.getString('kind');
      if (out.pulse[k] === undefined) return;
      out.pulse[k]++; out.pulseNames[k].push(names[p.getString('student')] || '?');
    });
    return out;
  },

  apiTeacherPulseReset: (ctx, classId) => {
    const cls = ra.ownClass(ctx, classId);
    const s = activeFor(ctx.db, cls.id);
    if (!s) fail('There is no live read for this class.', 404);
    s.set('pulseSince', nowMs());
    ctx.db.save(s);
    return true;
  },

  // Results for one class: every question with answers, by chapter of a book.
  apiTeacherQuestionResults: (ctx, classId, bookId) => {
    const cls = ra.ownClass(ctx, classId);
    const book = ownBook(ctx, bookId);
    const names = {};
    list(ctx.db, 'students', 'class = {:c}', { c: cls.id }, 'name').forEach(st => { names[st.id] = st.getString('name'); });
    const total = Object.keys(names).length;
    const chapters = {};
    list(ctx.db, 'chapters', 'book = {:b}', { b: book.id }, 'ord').forEach(c => { chapters[c.id] = { ord: c.getInt('ord'), title: c.getString('title') }; });
    const qs = list(ctx.db, 'checkpoints', 'book = {:b}', { b: book.id }).map(rec => {
      const v = teacherView(rec);
      const rows = list(ctx.db, 'responses', 'checkpoint = {:c} && class = {:k}', { c: rec.id, k: cls.id }, 'created');
      v.chapterTitle = chapters[v.chapter] ? chapters[v.chapter].title : '';
      v.count = rows.length; v.total = total;
      v.counts = v.options.map(() => 0);
      v.correct = 0;
      v.answers = rows.map(r => {
        if (v.kind === 'mc') { const i = Number(r.getString('answer')); if (i >= 0 && i < v.counts.length) v.counts[i]++; if (r.getBool('correct')) v.correct++; }
        return { name: names[r.getString('student')] || '?', answer: v.kind === 'mc' ? (v.options[Number(r.getString('answer'))] || '') : r.getString('answer'), correct: r.getBool('correct') };
      });
      return v;
    });
    qs.sort((a, b) => ((chapters[a.chapter] || { ord: 0 }).ord - (chapters[b.chapter] || { ord: 0 }).ord) || (a.afterWord - b.afterWord) || (a.ord - b.ord));
    return qs;
  },

  /* ----- students ----- */

  apiStudentAnswer: (ctx, id, answer) => {
    const me = ra.currentStudent(ctx);
    const s = activeFor(ctx.db, me.section);
    if (!s || s.getString('checkpoint') !== text(id)) fail('That question is closed.', 409);
    const rec = find(ctx.db, 'checkpoints', 'id = {:id}', { id: text(id) });
    if (!rec) fail('That question is closed.', 409);
    const kind = rec.getString('kind');
    let stored, correct = false;
    if (kind === 'mc') {
      const n = Math.round(Number(answer));
      if (!(n >= 0 && n < optionsOf(rec).length)) fail('Choose one of the answers.');
      stored = String(n); correct = n === rec.getInt('answer');
    } else {
      stored = text(answer).replace(/[ \t]+/g, ' ').trim();
      if (!stored) fail('Write your answer first.');
      if (stored.length > 2000) fail('That answer is too long (2000 letters at most).');
    }
    let mine = find(ctx.db, 'responses', 'checkpoint = {:c} && student = {:s}', { c: rec.id, s: me.id });
    if (mine && kind === 'mc') fail('You have already answered this one.', 409);
    if (!mine) { mine = new Record(ctx.db.findCollectionByNameOrId('responses')); mine.set('checkpoint', rec.id); mine.set('student', me.id); mine.set('class', me.section); }
    mine.set('answer', stored); mine.set('correct', correct);
    ctx.db.save(mine);
    return kind === 'mc' ? { saved: true, correct: correct, answer: rec.getInt('answer') } : { saved: true };
  },

  apiStudentPulse: (ctx, kind) => {
    const me = ra.currentStudent(ctx);
    if (!activeFor(ctx.db, me.section)) fail('Nothing is being read right now.', 404);
    if (PULSES.indexOf(text(kind)) < 0) fail('Choose one of the buttons.');
    let p = find(ctx.db, 'pulses', 'student = {:s}', { s: me.id });
    if (!p) { p = new Record(ctx.db.findCollectionByNameOrId('pulses')); p.set('student', me.id); }
    p.set('class', me.section); p.set('kind', text(kind)); p.set('ts', nowMs());
    ctx.db.save(p);
    return true;
  },
};

const READ_ONLY = ['apiTeacherQuestions', 'apiTeacherAiQuestions', 'apiTeacherLive', 'apiTeacherQuestionResults'];

module.exports = { API: API, READ_ONLY: READ_ONLY, openFor: openFor, PULSES: PULSES };
