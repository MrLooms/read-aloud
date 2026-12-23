// The audiobook. The teacher sends recordings (one request each); the listener service (audio/server.mjs, this computer only) writes down
// what it hears with times; the teacher's browser matches that to the book text and saves a "map" for each chapter. Students then play the
// recordings for the chapter that has been released, and the class clock follows the audio. Students never get a whole book's audio:
// a file is handed out only while it belongs to the chapter in their class's live read.

const ra = require(`${__hooks}/ra_lib.js`);
const { fail, find, list, text } = ra;

const MAX_FILES = 400;
const EXTENSIONS = ['mp3', 'm4a', 'wav', 'ogg', 'flac', 'aac'];
const TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac', aac: 'audio/aac' };

function config() {
  let key = String($os.getenv('RA_AUDIO_KEY') || '').trim();
  if (!key) { try { key = String(toString($os.readFile(`${__hooks}/../audio-key.txt`))).trim(); } catch (err) { /* off */ } }
  if (key.length < 32) return null;
  return { key: key, url: String($os.getenv('RA_AUDIO_URL') || 'http://127.0.0.1:8093').replace(/\/+$/, '') };
}

function call(method, path, body, seconds) {
  const cfg = config();
  if (!cfg) fail('The audiobook listener is not set up on this server yet. Ask whoever runs the server.', 503);
  try {
    const res = $http.send({
      url: cfg.url + path, method: method, timeout: seconds || 30,
      headers: { 'X-Audio-Key': cfg.key, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { statusCode: res.statusCode, json: res.json };
  } catch (err) {
    return { statusCode: 0, json: null };
  }
}

function ownBook(ctx, id) {
  const teacher = ra.requireTeacher(ctx);
  const book = find(ctx.db, 'books', 'id = {:id} && teacher = {:t}', { id: text(id), t: teacher.id });
  if (!book) fail('No such book.', 404);
  return book;
}

const wordsIn = s => String(s).split(/\s+/).filter(Boolean).length;
const extensionOf = name => { const m = /\.([A-Za-z0-9]+)$/.exec(String(name)); return m ? m[1].toLowerCase() : ''; };

// A recording that was waiting for the listener: see whether it has finished.
function sync(db, rec) {
  if (rec.getString('status') !== 'queued') return;
  const res = call('GET', '/jobs/' + rec.id);
  if (res.statusCode === 404) { rec.set('status', 'failed'); rec.set('message', 'The listener lost this one (it restarted). Delete it and send it again.'); db.save(rec); return; }
  if (res.statusCode !== 200) return;                       // not answering right now: try again next time
  if (res.json.state === 'failed') { rec.set('status', 'failed'); rec.set('message', String(res.json.message || 'Could not listen to this file.').slice(0, 300)); db.save(rec); call('DELETE', '/jobs/' + rec.id); return; }
  if (res.json.state !== 'done') { rec.set('message', res.json.state === 'running' ? 'Listening…' : 'Waiting (' + res.json.ahead + ' ahead)'); db.save(rec); return; }
  const out = call('GET', '/jobs/' + rec.id + '/result', null, 120);
  if (out.statusCode !== 200 || !out.json || !Array.isArray(out.json.words)) return;
  rec.set('heard', JSON.stringify(out.json.words));
  rec.set('duration', Number(out.json.duration) || 0);
  rec.set('status', 'done');
  rec.set('message', '');
  db.save(rec);
  call('DELETE', '/jobs/' + rec.id);
}

// POST /api/ra-audio  (teacher, multipart: book, ord, file)
function upload(e) {
  try {
    if (!config()) fail('The audiobook listener is not set up on this server yet. Ask whoever runs the server.', 503);
    const ctx = { db: e.app, auth: e.auth };
    const book = ownBook(ctx, e.request.formValue('book'));
    let files = [];
    try { files = e.findUploadedFiles('file'); } catch (err) { /* none */ }
    if (!files.length) fail('Choose an audio file.');
    const original = String(files[0].originalName || '');
    if (EXTENSIONS.indexOf(extensionOf(original)) < 0) fail('That is not an audio file (MP3, M4A, WAV, OGG or FLAC).');
    if (list(e.app, 'audio_files', 'book = {:b}', { b: book.id }).length >= MAX_FILES) fail('That is the most recordings one book can have (' + MAX_FILES + ').');
    const rec = new Record(e.app.findCollectionByNameOrId('audio_files'));
    rec.set('book', book.id);
    rec.set('ord', Math.max(0, Math.round(Number(e.request.formValue('ord')) || 0)));
    rec.set('name', original.slice(0, 200));
    rec.set('file', files[0]);
    rec.set('status', 'queued');
    rec.set('message', 'Waiting');
    try { e.app.save(rec); } catch (err) { fail('That file could not be accepted.'); }
    const path = `${e.app.dataDir()}/storage/${rec.collection().id}/${rec.id}/${rec.getString('file')}`;
    const res = call('POST', '/jobs', { id: rec.id, file: path }, 20);
    if (res.statusCode !== 200 && res.statusCode !== 202) {
      e.app.delete(rec);
      if (res.statusCode === 429 || res.statusCode === 400) fail((res.json && res.json.message) || 'The listener cannot take that file.', res.statusCode);
      fail('The audiobook listener is not running. Ask whoever runs the server.', 503);
    }
    return e.json(200, { id: rec.id });
  } catch (err) {
    if (err && err.userStatus) return e.json(err.userStatus, { message: err.message });
    e.app.logger().error('audio upload failed', 'error', String(err));
    return e.json(500, { message: 'Something went wrong on the server. Please try again.' });
  }
}

// GET /api/ra-audio-file/{id}  the whole recording, only to someone allowed to hear it right now
function serve(e) {
  try {
    const rec = find(e.app, 'audio_files', 'id = {:id}', { id: text(e.request.pathValue('id')) });
    if (!rec) return e.json(404, { message: 'No such recording.' });
    let allowed = false;
    if (e.auth.collection().name === 'teachers') {
      allowed = !!find(e.app, 'books', 'id = {:b} && teacher = {:t}', { b: rec.getString('book'), t: e.auth.id });
    } else {
      const me = ra.currentStudent({ db: e.app, auth: e.auth });
      const s = find(e.app, 'sessions', 'class = {:c} && active = true && audio = true', { c: me.section });
      if (s) {
        const map = find(e.app, 'audio_maps', 'chapter = {:c}', { c: s.getString('chapter') });
        allowed = !!map && fileIds(map).indexOf(rec.id) >= 0;
      }
    }
    if (!allowed) return e.json(403, { message: 'That recording is not open to you right now.' });
    return sendFile(e, rec);
  } catch (err) {
    if (err && err.userStatus) return e.json(err.userStatus, { message: err.message });
    e.app.logger().error('audio file failed', 'error', String(err));
    return e.json(500, { message: 'Something went wrong on the server.' });
  }
}

function sendFile(e, rec) {
  const name = rec.getString('file');
  const bytes = $os.readFile(`${e.app.dataDir()}/storage/${rec.collection().id}/${rec.id}/${name}`);
  e.response.header().set('Cache-Control', 'private, max-age=3600');
  return e.blob(200, TYPES[extensionOf(name)] || 'audio/mpeg', bytes);
}

function fileIds(map) {
  try { return JSON.parse(map.getString('files') || '[]').map(f => String(f.id)); } catch (e) { return []; }
}

// Word times must only ever go forward. A single misheard stretch (a word stamped far too early or late) would otherwise break the lookup of "which word
// is being spoken now" and freeze the highlight on the same word while the audio plays on. Keep the longest run of times that goes forward and
// spread the stragglers evenly between their neighbours. Returns { times, fixed }.
function monotone(times) {
  const n = times.length;
  const prev = new Array(n).fill(-1), tailAt = [];          // tailAt[k]: index of the smallest last value of a run of length k + 1
  for (let i = 0; i < n; i++) {
    let lo = 0, hi = tailAt.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (times[tailAt[mid]] <= times[i]) lo = mid + 1; else hi = mid; }
    if (lo > 0) prev[i] = tailAt[lo - 1];
    tailAt[lo] = i;
  }
  const keep = new Array(n).fill(false);
  for (let i = tailAt.length ? tailAt[tailAt.length - 1] : -1; i >= 0; i = prev[i]) keep[i] = true;
  const out = times.slice();
  let fixed = 0, last = -1;
  for (let i = 0; i <= n; i++) {
    if (i < n && !keep[i]) continue;
    if (i - last > 1) {                                       // the stragglers between two kept words (or an end)
      const a = last < 0 ? null : out[last], b = i >= n ? null : out[i];
      for (let j = last + 1; j < i; j++) {
        const f = (j - last) / (i - last);
        out[j] = a === null ? (b === null ? 0 : b) : (b === null ? a : a + (b - a) * f);
        fixed++;
      }
    }
    last = i;
  }
  return { times: out, fixed: fixed };
}

// Maps saved before times were smoothed hold a flat stretch: one stray time was copied onto every word after it, so the highlight stood still there
// and tapping a later line jumped the audio far ahead. Words never share one time for long, so spread such a stretch evenly between the word
// before it and the next word with a later time (or the end of the audio).
const FLAT = 4;
function unflatten(times, end) {
  const out = times.slice();
  for (let i = 1; i < out.length;) {
    let j = i + 1;
    while (j < out.length && out[j] === out[i]) j++;
    const from = out[i - 1], to = j < out.length ? out[j] : Math.max(out[i], end || 0);
    if (j - i >= FLAT && out[i] > from && to > from) for (let k = i; k < j; k++) out[k] = from + (to - from) * (k - i + 1) / (j - i + 1);
    i = j;
  }
  return out;
}

// What a player needs for a chapter: the recordings in order with where each starts on the joined timeline, and a second for every word.
function playerInfo(db, chapterId) {
  const map = find(db, 'audio_maps', 'chapter = {:c}', { c: chapterId });
  if (!map) return null;
  let files = [], times = [];
  try { files = JSON.parse(map.getString('files') || '[]'); times = JSON.parse(map.getString('times') || '[]'); } catch (e) { return null; }
  const duration = files.reduce((t, f) => Math.max(t, f.offset + f.duration), 0);
  times = unflatten(monotone(times.map(Number)).times, duration);     // maps saved before these checks may hold bad stretches
  return { files: files, times: times, duration: duration };
}

const API = {
  apiTeacherAudioList: (ctx, bookId) => {
    const book = ownBook(ctx, bookId);
    const recs = list(ctx.db, 'audio_files', 'book = {:b}', { b: book.id }, 'ord,name');
    recs.forEach(r => sync(ctx.db, r));
    return {
      ready: !!config(),
      files: recs.map(r => ({ id: r.id, ord: r.getInt('ord'), name: r.getString('name'), duration: r.getFloat('duration'), status: r.getString('status'), message: r.getString('message') })),
    };
  },

  // What the listener heard in one recording: [[word, start, end], ...]. The browser matches it to the book.
  apiTeacherAudioHeard: (ctx, bookId, fileId) => {
    const book = ownBook(ctx, bookId);
    const rec = find(ctx.db, 'audio_files', 'id = {:id} && book = {:b}', { id: text(fileId), b: book.id });
    if (!rec || rec.getString('status') !== 'done') fail('That recording has not been listened to yet.', 404);
    return { duration: rec.getFloat('duration'), words: JSON.parse(rec.getString('heard') || '[]') };
  },

  apiTeacherAudioMaps: (ctx, bookId) => {
    const book = ownBook(ctx, bookId);
    return list(ctx.db, 'audio_maps', 'book = {:b}', { b: book.id }).map(m => ({ chapter: m.getString('chapter'), files: fileIds(m).length, coverage: m.getFloat('coverage'), note: m.getString('note') }));
  },

  // maps: [{ chapter, files: [id, ...] (in playing order), times: [seconds on the joined timeline, one per word of the chapter], coverage, note }]
  apiTeacherSaveAudioMaps: (ctx, bookId, maps) => {
    const book = ownBook(ctx, bookId);
    if (!Array.isArray(maps) || !maps.length) fail('There is nothing to save.');
    const recs = {};
    list(ctx.db, 'audio_files', 'book = {:b} && status = "done"', { b: book.id }).forEach(r => { recs[r.id] = r; });
    maps.forEach(m => {
      const chapter = find(ctx.db, 'chapters', 'id = {:id} && book = {:b}', { id: text(m && m.chapter), b: book.id });
      if (!chapter) fail('One of those chapters is not in this book.', 404);
      const words = wordsIn(list(ctx.db, 'passages', 'chapter = {:c}', { c: chapter.id }, 'ord').map(p => p.getString('text')).join('\n\n'));
      const ids = Array.isArray(m.files) ? m.files.map(String) : [];
      if (!ids.length || ids.some(id => !recs[id])) fail('A recording for "' + chapter.getString('title') + '" is missing.');
      let offset = 0;
      const files = ids.map(id => { const f = { id: id, duration: recs[id].getFloat('duration'), offset: Math.round(offset * 100) / 100 }; offset += f.duration; return f; });
      const times = Array.isArray(m.times) ? m.times : [];
      if (times.length !== words) fail('The times for "' + chapter.getString('title') + '" do not match its text (' + times.length + ' of ' + words + ' words). Match the book again.');
      // Times only go forward. A stray time is spread between its neighbours; it must not hold every later word back at its value
      // (that froze the highlight on one word while the audio played on).
      const clean = monotone(times.map(t => {
        const n = Number(t);
        if (!isFinite(n) || n < 0 || n > offset + 1) fail('The times for "' + chapter.getString('title') + '" are not valid.');
        return Math.round(n * 100) / 100;
      })).times.map(n => Math.round(n * 100) / 100);
      const old = find(ctx.db, 'audio_maps', 'chapter = {:c}', { c: chapter.id });
      if (old) ctx.db.delete(old);
      const rec = new Record(ctx.db.findCollectionByNameOrId('audio_maps'));
      rec.set('chapter', chapter.id); rec.set('book', book.id);
      rec.set('files', JSON.stringify(files)); rec.set('times', JSON.stringify(clean));
      rec.set('coverage', Math.max(0, Math.min(1, Number(m.coverage) || 0)));
      rec.set('note', text(m.note).slice(0, 500));
      ctx.db.save(rec);
    });
    return { saved: maps.length };
  },

  apiTeacherAudioDelete: (ctx, bookId, fileId) => {
    const book = ownBook(ctx, bookId);
    const rec = find(ctx.db, 'audio_files', 'id = {:id} && book = {:b}', { id: text(fileId), b: book.id });
    if (!rec) fail('No such recording.', 404);
    // a chapter that used this recording no longer has complete audio
    list(ctx.db, 'audio_maps', 'book = {:b}', { b: book.id }).forEach(m => { if (fileIds(m).indexOf(rec.id) >= 0) ctx.db.delete(m); });
    call('DELETE', '/jobs/' + rec.id);
    ctx.db.delete(rec);
    return true;
  },

  apiTeacherAudioClear: (ctx, bookId, confirmTitle) => {
    const book = ownBook(ctx, bookId);
    if (text(confirmTitle) !== book.getString('title')) fail('Type the book title exactly to confirm.');
    list(ctx.db, 'audio_files', 'book = {:b}', { b: book.id }).forEach(r => { call('DELETE', '/jobs/' + r.id); ctx.db.delete(r); });
    list(ctx.db, 'audio_maps', 'book = {:b}', { b: book.id }).forEach(m => ctx.db.delete(m));
    return true;
  },
};

module.exports = { API: API, upload: upload, serve: serve, playerInfo: playerInfo, fileIds: fileIds, sendFile: sendFile };
