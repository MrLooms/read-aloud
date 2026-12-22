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
  return { id: rec.id, chapter: rec.getString('chapter'), kind: rec.getString('kind'), prompt: rec.getString('prompt'), options: optionsOf(rec), answer: rec.getInt('answer'), model: rec.getString('model'), afterPara: rec.getInt('afterPara'), afterWord: rec.getInt('afterWord'), ord: rec.getInt('ord') };
}

// what students may see: never the right answer
function studentView(rec) {
  return { id: rec.id, kind: rec.getString('kind'), prompt: rec.getString('prompt'), options: optionsOf(rec) };
}


// The questions open to students right now, oldest first. They all stay answerable until the teacher closes them or releases another chapter.
const MAX_OPEN = 20;
const openIds = s => { try { const a = JSON.parse(s.getString('asked') || '[]'); return Array.isArray(a) ? a.map(String) : []; } catch (e) { return []; } };

// Used by live_lib: the open questions as one student sees them, with their own answers.
function openFor(db, s, me) {
  return openIds(s).map(id => {
    const rec = find(db, 'checkpoints', 'id = {:id} && chapter = {:c}', { id: id, c: s.getString('chapter') });
    if (!rec) return null;
    const mine = find(db, 'responses', 'checkpoint = {:c} && student = {:s}', { c: rec.id, s: me.id });
    const v = studentView(rec);
    v.mine = mine ? mine.getString('answer') : null;
    if (mine && rec.getString('kind') === 'mc') { v.correct = mine.getBool('correct'); v.answer = rec.getInt('answer'); }
    return v;
  }).filter(Boolean);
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
  const paras = paragraphsOf(ctx.db, chapter.id).length;
  if (afterPara < 0 || afterPara > paras) fail('That chapter has ' + paras + ' paragraphs.');
  rec.set('chapter', chapter.id); rec.set('book', chapter.getString('book'));
  rec.set('kind', kind); rec.set('prompt', prompt);
  rec.set('options', JSON.stringify(o.options)); rec.set('answer', o.answer);
  rec.set('model', kind === 'mc' ? '' : text(q.model).slice(0, 1000));
  rec.set('afterPara', afterPara); rec.set('afterWord', afterPara ? wordAfterPara(ctx.db, chapter.id, afterPara) : -1);
  ctx.db.save(rec);
  return rec;
}

function saveSummary(db, book, chapter, body, approved) {
  let rec = find(db, 'summaries', 'chapter = {:c}', { c: chapter.id });
  if (!body) { if (rec) db.delete(rec); return; }
  if (!rec) { rec = new Record(db.findCollectionByNameOrId('summaries')); rec.set('book', book.id); rec.set('chapter', chapter.id); }
  rec.set('text', body); rec.set('approved', approved);
  db.save(rec);
}

// Approved summaries of the chapters before this one (never later ones: questions must not give the story away).
function summariesBefore(db, bookId, chapter) {
  const ord = chapter.getInt('ord');
  const by = {};
  list(db, 'summaries', 'book = {:b} && approved = true', { b: bookId }).forEach(s => { by[s.getString('chapter')] = s.getString('text'); });
  const before = list(db, 'chapters', 'book = {:b}', { b: bookId }, 'ord').filter(c => c.getInt('ord') < ord);
  return { total: before.length, lines: before.filter(c => by[c.id]).map(c => c.getString('title') + ': ' + by[c.id].replace(/\s+/g, ' ')) };
}

// Before an answer goes to the AI: take out anything that could point at a person (emails, long numbers, classmates' names).
// A name that is also in the story is a character, so it stays.
function anonymous(answer, roster, story) {
  let out = String(answer).replace(/\S+@\S+/g, '[email]').replace(/\+?\d[\d\s().-]{5,}\d/g, '[number]');
  const inStory = story.toLowerCase();
  roster.forEach(name => {
    const first = String(name).split(/\s+/)[0].replace(/[^A-Za-z\u00c0-\u024f'-]/g, '');
    if (first.length < 2 || new RegExp('\\b' + first.toLowerCase() + '\\b').test(inStory)) return;
    out = out.replace(new RegExp('\\b' + first + '\\b', 'gi'), '[name]');
  });
  return out;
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
    const earlier = summariesBefore(ctx.db, book.id, chapter);
    const out = require(`${__hooks}/ai_lib.js`).questions(ctx, paras, earlier.lines);
    out.earlier = { used: earlier.lines.length, total: earlier.total };
    return out;
  },

  /* ----- teacher: chapter summaries ----- */

  apiTeacherSummaries: (ctx, bookId) => {
    const book = ownBook(ctx, bookId);
    const by = {};
    list(ctx.db, 'summaries', 'book = {:b}', { b: book.id }).forEach(s => { by[s.getString('chapter')] = s; });
    return list(ctx.db, 'chapters', 'book = {:b}', { b: book.id }, 'ord').map(c => ({ chapter: c.id, title: c.getString('title'), text: by[c.id] ? by[c.id].getString('text') : '', approved: by[c.id] ? by[c.id].getBool('approved') : false }));
  },

  // An AI draft of one chapter's summary. It is not used until the teacher approves it.
  apiTeacherAiSummary: (ctx, bookId, chapterId) => {
    const book = ownBook(ctx, bookId);
    const chapter = find(ctx.db, 'chapters', 'id = {:id} && book = {:b}', { id: text(chapterId), b: book.id });
    if (!chapter) fail('No such chapter.', 404);
    const draft = require(`${__hooks}/ai_lib.js`).summary(ctx, chapter.getString('title'), paragraphsOf(ctx.db, chapter.id).join('\n\n'));
    saveSummary(ctx.db, book, chapter, draft, false);
    return { chapter: chapter.id, text: draft, approved: false };
  },

  // The teacher's own wording (or the draft as it is), approved. An empty text removes the summary.
  apiTeacherSummarySave: (ctx, bookId, chapterId, words) => {
    const book = ownBook(ctx, bookId);
    const chapter = find(ctx.db, 'chapters', 'id = {:id} && book = {:b}', { id: text(chapterId), b: book.id });
    if (!chapter) fail('No such chapter.', 404);
    const body = text(words);
    if (body.length > 2000) fail('A summary can be 2000 letters at most.');
    saveSummary(ctx.db, book, chapter, body, true);
    return { saved: true };
  },

  apiTeacherSummaryApproveAll: (ctx, bookId) => {
    const book = ownBook(ctx, bookId);
    let n = 0;
    list(ctx.db, 'summaries', 'book = {:b} && approved = false', { b: book.id }).forEach(s => { s.set('approved', true); ctx.db.save(s); n++; });
    return { approved: n };
  },

  /* ----- teacher: marking written answers ----- */

  // AI marks for one question in one class. Marks the teacher set are left alone. Only anonymous, numbered answers are sent.
  apiTeacherAiMark: (ctx, classId, checkpointId) => {
    const cls = ra.ownClass(ctx, classId);
    const rec = find(ctx.db, 'checkpoints', 'id = {:id}', { id: text(checkpointId) });
    if (!rec) fail('No such question.', 404);
    const book = ownBook(ctx, rec.getString('book'));
    if (rec.getString('kind') === 'mc') fail('Multiple choice is already marked.');
    const rows = list(ctx.db, 'responses', 'checkpoint = {:c} && class = {:k}', { c: rec.id, k: cls.id }, 'created').filter(r => r.getString('markBy') !== 'teacher' && !r.getString('mark'));
    if (!rows.length) return { marked: 0 };
    const chapter = ctx.db.findRecordById('chapters', rec.getString('chapter'));
    const chapterBody = paragraphsOf(ctx.db, chapter.id).join('\n').slice(0, 40000);
    const story = summariesBefore(ctx.db, book.id, chapter).lines.concat(['This chapter:', chapterBody]).join('\n');
    const roster = list(ctx.db, 'students', 'class = {:c}', { c: cls.id }).map(st => st.getString('name'));
    const ai = require(`${__hooks}/ai_lib.js`);
    let marked = 0;
    for (let from = 0; from < rows.length; from += 30) {
      const batch = rows.slice(from, from + 30);
      const marks = ai.mark(ctx, { question: rec.getString('prompt'), suggested: rec.getString('model'), story: story, answers: batch.map(r => anonymous(r.getString('answer'), roster, story)) });
      marks.forEach(m => {
        const r = find(ctx.db, 'responses', 'id = {:id}', { id: batch[m.i].id });
        // the student may have changed the answer while the AI was reading it
        if (!r || r.getString('answer') !== batch[m.i].getString('answer') || r.getString('markBy') === 'teacher') return;
        r.set('mark', m.mark); r.set('note', m.note); r.set('markBy', 'ai');
        ctx.db.save(r);
        marked++;
      });
    }
    return { marked: marked };
  },

  // The teacher's own mark: 'full', 'partial', 'none', or '' to clear.
  apiTeacherMark: (ctx, classId, responseId, value) => {
    const cls = ra.ownClass(ctx, classId);
    const r = find(ctx.db, 'responses', 'id = {:id} && class = {:k}', { id: text(responseId), k: cls.id });
    if (!r) fail('No such answer.', 404);
    const m = text(value);
    if (['full', 'partial', 'none', ''].indexOf(m) < 0) fail('That is not a mark.');
    r.set('mark', m); r.set('markBy', m ? 'teacher' : ''); r.set('note', '');
    ctx.db.save(r);
    return true;
  },

  /* ----- teacher: live ----- */

  // Open a question to the class. With close true, take that one away again ('' with close takes them all away).
  apiTeacherAsk: (ctx, classId, id, close) => {
    const cls = ra.ownClass(ctx, classId);
    const s = activeFor(ctx.db, cls.id);
    if (!s) fail('There is no live read for this class.', 404);
    let ids = openIds(s).filter(x => x !== text(id));
    if (close) { if (!text(id)) ids = []; }
    else {
      const rec = find(ctx.db, 'checkpoints', 'id = {:id} && chapter = {:c}', { id: text(id), c: s.getString('chapter') });
      if (!rec) fail('That question is not for the chapter being read.', 404);
      ids.push(rec.id);
    }
    s.set('asked', JSON.stringify(ids.slice(-MAX_OPEN)));
    s.set('rev', s.getInt('rev') + 1);
    ctx.db.save(s);
    return { open: openIds(s) };
  },

  // What the console polls: the tally for each open question (newest first) and the pulse board.
  apiTeacherLive: (ctx, classId) => {
    const cls = ra.ownClass(ctx, classId);
    const s = activeFor(ctx.db, cls.id);
    if (!s) return { active: false };
    const students = list(ctx.db, 'students', 'class = {:c}', { c: cls.id }, 'name');
    const names = {};
    students.forEach(st => { names[st.id] = st.getString('name'); });
    const out = { active: true, open: [], pulse: {}, pulseNames: {}, total: students.length };
    openIds(s).reverse().forEach(id => {
      const rec = find(ctx.db, 'checkpoints', 'id = {:id}', { id: id });
      if (!rec) return;
      const rows = list(ctx.db, 'responses', 'checkpoint = {:c} && class = {:k}', { c: rec.id, k: cls.id }, 'created');
      const v = teacherView(rec);
      v.count = rows.length;
      v.counts = v.options.map(() => 0);
      v.answers = [];
      rows.forEach(r => {
        if (v.kind === 'mc') { const i = Number(r.getString('answer')); if (i >= 0 && i < v.counts.length) v.counts[i]++; }
        else v.answers.push({ id: r.id, name: names[r.getString('student')] || '?', answer: r.getString('answer'), mark: r.getString('mark'), note: r.getString('note'), markBy: r.getString('markBy') });
      });
      out.open.push(v);
    });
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
        return { id: r.id, name: names[r.getString('student')] || '?', answer: v.kind === 'mc' ? (v.options[Number(r.getString('answer'))] || '') : r.getString('answer'), correct: r.getBool('correct'), mark: r.getString('mark'), note: r.getString('note'), markBy: r.getString('markBy') };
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
    if (!s || openIds(s).indexOf(text(id)) < 0) fail('That question is closed.', 409);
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
    if (mine.getString('answer') !== stored) { mine.set('mark', ''); mine.set('note', ''); mine.set('markBy', ''); }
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

// The AI ones are here too: they wait on the internet, so they must not run inside a database transaction.
const READ_ONLY = ['apiTeacherQuestions', 'apiTeacherAiQuestions', 'apiTeacherLive', 'apiTeacherQuestionResults', 'apiTeacherSummaries', 'apiTeacherAiSummary', 'apiTeacherAiMark'];

module.exports = { API: API, READ_ONLY: READ_ONLY, openFor: openFor, PULSES: PULSES };
