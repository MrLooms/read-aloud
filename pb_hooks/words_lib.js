// Phase 3: word tools. A student taps a word in the released chapter and gets a short, kid-friendly definition the teacher approved.
// Definitions are written ahead of time by the teacher (with AI help, teacher-side only). A tap sends nothing outside this server.
// Every tap is logged for the teacher's heatmap; a student can keep words in their own glossary.

const ra = require(`${__hooks}/ra_lib.js`);
const { fail, find, list, text } = ra;

const MAX_VOCAB = 3000;
const MAX_GLOSSARY = 500;

// "Gulls," -> "gulls".  "Akira's" -> "akira".  Anything that is not a word -> ''.
function wordKey(raw) {
  let t = String(raw == null ? '' : raw).toLowerCase().replace(/[\u2019\u2018`]/g, "'");
  t = t.replace(/^[^a-z\u00c0-\u024f]+|[^a-z\u00c0-\u024f]+$/g, '').replace(/'s$/, '');
  return /^[a-z\u00c0-\u024f]+(?:['-][a-z\u00c0-\u024f]+)*$/.test(t) && t.length <= 40 ? t : '';
}

// the plain forms a word may have come from: "gulls" -> gull, "counted" -> count, counte, "happily" -> happy
function bases(key) {
  const out = [key];
  const add = w => { if (w.length >= 3 && out.indexOf(w) < 0) out.push(w); };
  if (/ies$/.test(key)) add(key.slice(0, -3) + 'y');
  if (/(ss|us)es$|(x|z|ch|sh)es$/.test(key)) add(key.slice(0, -2));
  if (/s$/.test(key) && !/ss$/.test(key)) add(key.slice(0, -1));
  if (/ied$/.test(key)) add(key.slice(0, -3) + 'y');
  if (/ed$/.test(key)) { add(key.slice(0, -2)); add(key.slice(0, -1)); const d = key.slice(0, -2); if (/(.)\1$/.test(d)) add(d.slice(0, -1)); }
  if (/ing$/.test(key)) { add(key.slice(0, -3)); add(key.slice(0, -3) + 'e'); const d = key.slice(0, -3); if (/(.)\1$/.test(d)) add(d.slice(0, -1)); }
  if (/ly$/.test(key)) { add(key.slice(0, -2)); if (/ily$/.test(key)) add(key.slice(0, -3) + 'y'); }
  if (/er$|est$/.test(key)) add(key.replace(/(er|est)$/, ''));
  return out;
}

// Irregular forms the endings above cannot find.
const IRREGULAR = { went: 'go', gone: 'go', saw: 'see', seen: 'see', took: 'take', taken: 'take', came: 'come', ran: 'run', made: 'make', said: 'say', got: 'get', gave: 'give', given: 'give', knew: 'know', known: 'know', thought: 'think', told: 'tell', found: 'find', felt: 'feel', left: 'leave', kept: 'keep', held: 'hold', brought: 'bring', began: 'begin', begun: 'begin', wrote: 'write', written: 'write', stood: 'stand', heard: 'hear', met: 'meet', sat: 'sit', spoke: 'speak', spoken: 'speak', fell: 'fall', fallen: 'fall', grew: 'grow', grown: 'grow', threw: 'throw', thrown: 'throw', flew: 'fly', flown: 'fly', drew: 'draw', drawn: 'draw', broke: 'break', broken: 'break', chose: 'choose', chosen: 'choose', rose: 'rise', risen: 'rise', woke: 'wake', swam: 'swim', sang: 'sing', sung: 'sing', hid: 'hide', hidden: 'hide', bit: 'bite', bitten: 'bite', caught: 'catch', taught: 'teach', fought: 'fight', bought: 'buy', sought: 'seek', slept: 'sleep', swept: 'sweep', crept: 'creep', wept: 'weep', built: 'build', sent: 'send', spent: 'spend', lent: 'lend', bent: 'bend', lost: 'lose', led: 'lead', fed: 'feed', fled: 'flee', sold: 'sell', shook: 'shake', shaken: 'shake', stole: 'steal', stolen: 'steal', froze: 'freeze', frozen: 'freeze', wore: 'wear', worn: 'wear', tore: 'tear', torn: 'tear', swore: 'swear', drove: 'drive', driven: 'drive', rode: 'ride', ridden: 'ride', ate: 'eat', eaten: 'eat', drank: 'drink', drunk: 'drink', children: 'child', men: 'man', women: 'woman', feet: 'foot', teeth: 'tooth', mice: 'mouse', geese: 'goose', people: 'person', wolves: 'wolf', knives: 'knife', lives: 'life', leaves: 'leaf', shelves: 'shelf', better: 'good', best: 'good', worse: 'bad', worst: 'bad' };

// Little words nobody needs explained: articles, pronouns, prepositions, joining words, "be", "have", "do" and the like.
const STOP = {};
('a an the and or nor but so yet if then than because as while although though unless until since when whenever where wherever whether ' +
 'of to in on at by for from with without within into onto upon out off over under up down about above below between among through during before after against toward towards around near beside behind beyond past across along ' +
 'i me my mine myself we us our ours ourselves you your yours yourself yourselves he him his himself she her hers herself it its itself they them their theirs themselves one ones ' +
 'this that these those here there who whom whose which what how why ' +
 'am is are was were be been being isn\'t aren\'t wasn\'t weren\'t have has had having haven\'t hasn\'t hadn\'t do does did doing done don\'t doesn\'t didn\'t ' +
 'will would shall should can could may might must won\'t wouldn\'t shan\'t shouldn\'t can\'t cannot couldn\'t mightn\'t mustn\'t ought let let\'s ' +
 'not no yes oh ok okay all any both each every few more most other some such only own same too very just also even still again once ever never always often soon now then well much many ' +
 'i\'m i\'ve i\'ll i\'d you\'re you\'ve you\'ll you\'d he\'s he\'ll he\'d she\'s she\'ll she\'d it\'s it\'ll we\'re we\'ve we\'ll we\'d they\'re they\'ve they\'ll they\'d that\'s there\'s here\'s what\'s who\'s ' +
 'mr mrs ms dr sir etc else either neither another anyone anything everyone everything someone something nobody nothing none enough quite rather really perhaps maybe almost already yet'
).split(' ').forEach(w => { STOP[w] = true; });

// Words that only ever appear with a capital in this chapter, at least once in the middle of a sentence, are names.
function namesIn(body) {
  const lower = {}, midCapital = {};
  String(body).split(/\n{2,}/).forEach(p => {
    let start = true;
    p.split(/\s+/).forEach(t => {
      if (!t) return;
      const key = wordKey(t);
      if (key) {
        if (/^[^A-Za-z\u00c0-\u024f]*[A-Z\u00c0-\u00de]/.test(t)) { if (!start) midCapital[key] = true; }
        else lower[key] = true;
      }
      start = /[.!?\u2026]["'\u201d\u2019)\]]*$/.test(t) || /^["'\u201c\u2018(\[]*$/.test(t) && start;
    });
  });
  const names = {};
  Object.keys(midCapital).forEach(k => { if (!lower[k]) names[k] = true; });
  return names;
}

// The words of a chapter a student can tap: those the teacher defined, and other dictionary words that are not little words or names.
// Worked out once per chapter and remembered (the word list's version number is part of the key, so changing the list starts again).
function tappableIn(db, bookId, chapterId, body) {
  const name = 'tap:' + chapterId + ':' + Number($app.store().get('tapv:' + bookId) || 0) + ':' + body.length;
  const kept = $app.store().get(name);
  if (typeof kept === 'string') return JSON.parse(kept);
  const own = {};
  list(db, 'vocab', 'book = {:b}', { b: bookId }).forEach(v => { own[v.getString('word')] = true; });
  const names = namesIn(body);
  const cache = {};
  const out = Object.keys(tokenSet(body)).filter(key => {
    if (bases(key).some(b => own[b])) return true;
    if (STOP[key] || names[key]) return false;
    return !!dictionaryLookup(key, cache);
  });
  $app.store().set(name, JSON.stringify(out));
  return out;
}
function changed(bookId) { $app.store().set('tapv:' + bookId, Number($app.store().get('tapv:' + bookId) || 0) + 1); }

// The bundled dictionary (Princeton WordNet, built by dev/build-dictionary.mjs). Files are split by the first two letters and kept in memory once read.
function dictionaryLookup(key, cache) {
  const seen = cache || {};
  const entryOf = k => {
    if (k.length < 2) return null;
    const two = k.slice(0, 2);
    if (seen[two]) return seen[two][k] === undefined ? null : seen[two][k];
    const name = 'dict:' + k.slice(0, 2);
    let raw = $app.store().get(name);          // kept as text: the store is shared by every worker, and plain text is safe to share
    if (typeof raw !== 'string') {
      try { raw = toString($os.readFile(`${__hooks}/dict/${k.slice(0, 2)}.json`)); } catch (err) { raw = '{}'; }
      $app.store().set(name, raw);
    }
    seen[two] = JSON.parse(raw);
    const hit = seen[two][k];
    return hit === undefined ? null : hit;
  };
  const tried = [key].concat(IRREGULAR[key] ? [IRREGULAR[key]] : [], bases(key).slice(1));
  for (let i = 0; i < tried.length; i++) {
    let hit = entryOf(tried[i]);
    if (typeof hit === 'string') hit = entryOf(hit);          // an irregular form that points at its base word
    if (Array.isArray(hit)) return { definition: hit[1].charAt(0).toUpperCase() + hit[1].slice(1) + '.', pos: hit[0] };
  }
  return null;
}

function ownBook(ctx, id) {
  const teacher = ra.requireTeacher(ctx);
  const book = find(ctx.db, 'books', 'id = {:id} && teacher = {:t}', { id: text(id), t: teacher.id });
  if (!book) fail('No such book.', 404);
  return book;
}
function chapterText(db, chapterId) {
  return list(db, 'passages', 'chapter = {:c}', { c: chapterId }, 'ord').map(p => p.getString('text')).join('\n\n');
}
const tokenSet = s => { const set = {}; String(s).split(/\s+/).forEach(t => { const k = wordKey(t); if (k) set[k] = true; }); return set; };

function definitionFor(db, bookId, key) {
  const found = bases(key);
  for (let i = 0; i < found.length; i++) {
    const v = find(db, 'vocab', 'book = {:b} && word = {:w}', { b: bookId, w: found[i] });
    if (v) return { definition: v.getString('definition'), pos: v.getString('pos'), id: v.id };
  }
  return null;
}

function activeFor(db, classId) { return find(db, 'sessions', 'class = {:c} && active = true', { c: classId }); }

// Chapters this student may read right now: the released one and any the teacher keeps open.
function readableChapters(db, s) {
  const ids = [s.getString('chapter')];
  try { JSON.parse(s.getString('visible') || '[]').forEach(id => ids.push(String(id))); } catch (e) { /* none */ }
  return ids;
}

const API = {
  /* ----- teacher: the word list ----- */

  apiTeacherVocabDictionary: (ctx, bookId, on) => {
    const book = ownBook(ctx, bookId);
    book.set('noDictionary', !on);
    ctx.db.save(book);
    return { dictionary: !!on };
  },

  apiTeacherVocab: (ctx, bookId) => {
    const book = ownBook(ctx, bookId);
    return { dictionary: !book.getBool('noDictionary'), words: list(ctx.db, 'vocab', 'book = {:b}', { b: book.id }, 'word').map(v => ({ id: v.id, word: v.getString('word'), definition: v.getString('definition'), pos: v.getString('pos') })) };
  },

  // items: [{ word, definition, pos }]. A word that is already there is changed.
  apiTeacherVocabSave: (ctx, bookId, items) => {
    const book = ownBook(ctx, bookId);
    if (!Array.isArray(items) || !items.length) fail('There is nothing to save.');
    if (items.length > 400) fail('Save at most 400 words at a time.');
    let count = list(ctx.db, 'vocab', 'book = {:b}', { b: book.id }).length;
    let saved = 0;
    items.forEach(it => {
      const key = wordKey(it && it.word);
      const def = text(it && it.definition).replace(/\s+/g, ' ');
      if (!key) fail('"' + text(it && it.word).slice(0, 30) + '" is not a single word.');
      if (!def) fail('"' + key + '" needs a definition.');
      if (def.length > 400) fail('The definition of "' + key + '" is too long (the most is 400 letters).');
      let rec = find(ctx.db, 'vocab', 'book = {:b} && word = {:w}', { b: book.id, w: key });
      if (!rec) {
        if (++count > MAX_VOCAB) fail('That is the most words one book can have (' + MAX_VOCAB + ').');
        rec = new Record(ctx.db.findCollectionByNameOrId('vocab'));
        rec.set('book', book.id); rec.set('word', key);
      }
      rec.set('definition', def); rec.set('pos', text(it.pos).slice(0, 20));
      ctx.db.save(rec);
      saved++;
    });
    changed(book.id);
    return { saved: saved };
  },

  apiTeacherVocabDelete: (ctx, bookId, id) => {
    const book = ownBook(ctx, bookId);
    const rec = find(ctx.db, 'vocab', 'id = {:id} && book = {:b}', { id: text(id), b: book.id });
    if (!rec) fail('No such word.', 404);
    ctx.db.delete(rec);
    changed(book.id);
    return true;
  },

  // Words AI may suggest for a chapter: the teacher's own text goes to the AI, nothing about students.
  // only: optional list of words to define (used for words students tapped that have no definition yet).
  apiTeacherAiVocab: (ctx, bookId, chapterId, only) => {
    const book = ownBook(ctx, bookId);
    const chapter = find(ctx.db, 'chapters', 'id = {:id} && book = {:b}', { id: text(chapterId), b: book.id });
    if (!chapter) fail('No such chapter.', 404);
    const body = chapterText(ctx.db, chapter.id);
    const have = list(ctx.db, 'vocab', 'book = {:b}', { b: book.id }).map(v => v.getString('word'));
    const wanted = Array.isArray(only) ? only.map(wordKey).filter(Boolean).slice(0, 60) : null;
    return require(`${__hooks}/ai_lib.js`).vocab(ctx, body, have, wanted, tokenSet(body));
  },

  // The words students tapped, most first, for one class (and one chapter if given).
  apiTeacherLookups: (ctx, classId, chapterId) => {
    const cls = ra.ownClass(ctx, classId);
    const where = text(chapterId) ? 'class = {:c} && chapter = {:ch}' : 'class = {:c}';
    const rows = list(ctx.db, 'lookups', where, { c: cls.id, ch: text(chapterId) });
    const by = {};
    rows.forEach(r => {
      const w = r.getString('word');
      const e = by[w] = by[w] || { word: w, count: 0, students: {} };
      e.count++; e.students[r.getString('student')] = true;
    });
    const s = activeFor(ctx.db, cls.id);
    const bookId = s ? s.getString('book') : '';
    return Object.keys(by).map(w => ({ word: w, count: by[w].count, students: Object.keys(by[w].students).length, defined: !!(bookId && definitionFor(ctx.db, bookId, w)) }))
      .sort((a, b) => b.students - a.students || b.count - a.count || (a.word < b.word ? -1 : 1)).slice(0, 60);
  },

  /* ----- students ----- */

  // The definition of a word in the chapter being read. Only words from a chapter this student may read are answered.
  apiStudentDefine: (ctx, word) => {
    const me = ra.currentStudent(ctx);
    const s = activeFor(ctx.db, me.section);
    if (!s) fail('Nothing is being read right now.', 404);
    if (ctx.db.findRecordById('classes', me.section).getBool('noWords')) fail('Your teacher has turned word meanings off.', 403);
    const key = wordKey(word);
    if (!key) fail('That is not a word.');
    let chapter = '';
    readableChapters(ctx.db, s).forEach(id => { if (!chapter && tappableIn(ctx.db, s.getString('book'), id, chapterText(ctx.db, id)).indexOf(key) >= 0) chapter = id; });
    if (!chapter) fail('There is no word help for that word.', 404);
    const since = new Date(Date.now() - 30000).toISOString().replace('T', ' ');
    if (!find(ctx.db, 'lookups', 'student = {:s} && chapter = {:c} && word = {:w} && created > {:t}', { s: me.id, c: chapter, w: key, t: since })) {
      const rec = new Record(ctx.db.findCollectionByNameOrId('lookups'));
      rec.set('student', me.id); rec.set('class', me.section); rec.set('chapter', chapter); rec.set('word', key);
      ctx.db.save(rec);
    }
    const book = ctx.db.findRecordById('books', s.getString('book'));
    let d = definitionFor(ctx.db, book.id, key), source = 'teacher';
    if (!d && !book.getBool('noDictionary')) { d = dictionaryLookup(key); source = 'dictionary'; }
    const saved = !!find(ctx.db, 'glossary', 'student = {:s} && book = {:b} && word = {:w}', { s: me.id, b: s.getString('book'), w: key });
    return { word: key, found: !!d, definition: d ? d.definition : '', pos: d ? d.pos : '', saved: saved, source: d ? source : '' };
  },

  apiStudentGlossary: (ctx) => {
    const me = ra.currentStudent(ctx);
    return list(ctx.db, 'glossary', 'student = {:s}', { s: me.id }, '-created').map(g => ({ id: g.id, word: g.getString('word'), definition: g.getString('definition'), book: ctx.db.findRecordById('books', g.getString('book')).getString('title') }));
  },

  apiStudentGlossarySave: (ctx, word) => {
    const me = ra.currentStudent(ctx);
    const s = activeFor(ctx.db, me.section);
    if (!s) fail('Nothing is being read right now.', 404);
    const key = wordKey(word);
    if (!key) fail('That is not a word.');
    const book = s.getString('book');
    if (!readableChapters(ctx.db, s).some(id => tappableIn(ctx.db, book, id, chapterText(ctx.db, id)).indexOf(key) >= 0)) fail('There is no word help for that word.', 404);
    if (find(ctx.db, 'glossary', 'student = {:s} && book = {:b} && word = {:w}', { s: me.id, b: book, w: key })) return { saved: true };
    if (list(ctx.db, 'glossary', 'student = {:s}', { s: me.id }).length >= MAX_GLOSSARY) fail('Your word list is full. Remove some words first.');
    const bookRec = ctx.db.findRecordById('books', book);
    const d = definitionFor(ctx.db, book, key) || (bookRec.getBool('noDictionary') ? null : dictionaryLookup(key));
    const rec = new Record(ctx.db.findCollectionByNameOrId('glossary'));
    rec.set('student', me.id); rec.set('book', book); rec.set('word', key); rec.set('definition', d ? d.definition : '');
    ctx.db.save(rec);
    return { saved: true };
  },

  apiStudentGlossaryRemove: (ctx, id) => {
    const me = ra.currentStudent(ctx);
    const rec = find(ctx.db, 'glossary', 'id = {:id} && student = {:s}', { id: text(id), s: me.id });
    if (!rec) fail('No such word.', 404);
    ctx.db.delete(rec);
    return true;
  },
};

const READ_ONLY = ['apiTeacherVocab', 'apiTeacherAiVocab', 'apiTeacherLookups', 'apiStudentGlossary'];

module.exports = { API: API, READ_ONLY: READ_ONLY, wordKey: wordKey, bases: bases, tappableIn: tappableIn };
