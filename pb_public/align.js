// Matches what a speech recogniser heard (words with times) to the book's own text, so every word of the book gets a time.
// Pure functions, no packages. Runs in the teacher's browser (window.Align) and in Node (require). The recogniser is rough (it mishears, skips, invents); the book text is exact. We trust the book
// for the words and the recogniser only for the time, and tolerate a narrator's extra words and the recogniser's mistakes.

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function numberWords(n) {
  if (n < 20) return [ONES[n]];
  if (n < 100) return [TENS[Math.floor(n / 10)]].concat(n % 10 ? [ONES[n % 10]] : []);
  if (n < 1000) return [ONES[Math.floor(n / 100)], 'hundred'].concat(n % 100 ? numberWords(n % 100) : []);
  if (n < 10000) return numberWords(Math.floor(n / 1000)).concat(['thousand'], n % 1000 ? numberWords(n % 1000) : []);
  return [String(n)];
}

// "Don't," -> "dont".  "6" -> "six".  A token with no letters or digits (a dash) -> [] (it takes the time of its neighbours).
function normalize(token) {
  let t = String(token).toLowerCase().replace(/['’‘`]/g, '').replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ').trim();
  if (!t) return [];
  return t.split(/\s+/).flatMap(w => (/^\d{1,4}$/.test(w) ? numberWords(Number(w)) : [w]));
}

const tokensOf = text => String(text).split(/\s+/).filter(Boolean);

function similar(a, b) {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  // one edit away on longer words ("counted" / "counting" no; "gulls" / "gull" yes)
  if (Math.abs(a.length - b.length) > 2) return false;
  const d = editDistance(a, b, 2);
  return d <= (a.length >= 7 ? 2 : 1);
}
function editDistance(a, b, cap) {
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < low) low = cur[j];
    }
    if (low > cap) return cap + 1;
    prev = cur;
  }
  return prev[n];
}

// Longest chain of points whose first and second numbers both increase. points: [[a, b], ...] sorted by a.
function chain(points) {
  const tails = [], link = new Array(points.length).fill(-1);
  const tailAt = [];
  points.forEach((p, i) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (points[tails[mid]][1] < p[1]) lo = mid + 1; else hi = mid; }
    if (lo > 0) link[i] = tails[lo - 1];
    tails[lo] = i;
  });
  const out = [];
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = link[i]) out.push(points[i]);
  return out.reverse();
}

// Word-by-word alignment of two short lists. Returns pairs [asrIndex, bookIndex] that agree. freeStart / freeEnd let the book side begin
// or end anywhere (used at the ends of a recording, where the narrator may read an intro that is not in the book).
function dp(asr, book, freeStart, freeEnd) {
  const n = asr.length, m = book.length;
  if (!n || !m) return [];
  const W = m + 1;
  const cost = new Float32Array((n + 1) * W);
  const back = new Uint8Array((n + 1) * W);     // 1 diagonal, 2 skip asr word, 3 skip book word
  for (let j = 1; j <= m; j++) { cost[j] = freeStart ? 0 : j; back[j] = 3; }
  for (let i = 1; i <= n; i++) {
    cost[i * W] = i; back[i * W] = 2;
    for (let j = 1; j <= m; j++) {
      const same = asr[i - 1] === book[j - 1];
      const diag = cost[(i - 1) * W + j - 1] + (same ? 0 : similar(asr[i - 1], book[j - 1]) ? 0.4 : 1.6);
      const skipAsr = cost[(i - 1) * W + j] + 1;
      const skipBook = cost[i * W + j - 1] + 1;
      let best = diag, how = 1;
      if (skipAsr < best) { best = skipAsr; how = 2; }
      if (skipBook < best) { best = skipBook; how = 3; }
      cost[i * W + j] = best; back[i * W + j] = how;
    }
  }
  let i = n, j = m;
  if (freeEnd) { let low = Infinity; for (let k = 0; k <= m; k++) if (cost[n * W + k] < low) { low = cost[n * W + k]; j = k; } }
  const pairs = [];
  while (i > 0 && j > 0) {
    const how = back[i * W + j];
    if (how === 1) { if (asr[i - 1] === book[j - 1] || similar(asr[i - 1], book[j - 1])) pairs.push([i - 1, j - 1]); i--; j--; }
    else if (how === 2) i--;
    else j--;
  }
  return pairs.reverse();
}

// A recording reads one continuous stretch of the book. Words that only happen to match somewhere else (a phrase repeated later or earlier)
// must not count: one such stray at the start of a recording once stretched it back over earlier chapters and froze the highlight there.
// Anchors are grouped with the ones they follow on from, and the biggest group is kept. An anchor follows on when the book has moved about as far
// as the words heard did, or about as far as the time passed could be read (so a stretch the listener missed does not split the reading).
const FOLLOW = 150, WORDS_PER_SECOND = 2.6;
function oneReading(anchors, timeOf) {
  const runs = [];
  anchors.forEach(a => {
    let best = null, bestOff = Infinity;
    runs.forEach(run => {
      const last = run[run.length - 1];
      const moved = a[1] - last[1];
      const off = Math.min(Math.abs(moved - (a[0] - last[0])), Math.abs(moved - (timeOf(a[0]) - timeOf(last[0])) * WORDS_PER_SECOND));
      if (off < FOLLOW && off < bestOff) { best = run; bestOff = off; }
    });
    if (best) best.push(a); else runs.push([a]);
  });
  return runs.reduce((top, run) => (run.length > top.length ? run : top), []);
}

const GRAM = 4;
const MAX_DP = 1500000;   // cells: bigger gaps are filled by even spacing instead

// book: the whole book as one list of tokens (whitespace-separated, as the page counts them).
// heard: [{ w, start, end }] for one recording.
// Returns { from, to, times, matchedBook, matchedHeard, heardCount, coverage, gaps } or { found: false }.
//   from..to: the book tokens this recording reads (inclusive). times[k]: second at which book token from+k is spoken.
// The book, ready to be matched against many recordings (the work is done once).
function prepare(book) {
  const bookWords = [], bookAt = [];          // the book as normalised words, and which token each came from
  book.forEach((tok, t) => normalize(tok).forEach(w => { bookWords.push(w); bookAt.push(t); }));
  // 4-word runs that occur exactly once in the whole book
  const seen = new Map();
  for (let i = 0; i + GRAM <= bookWords.length; i++) {
    const key = bookWords.slice(i, i + GRAM).join(' ');
    seen.set(key, seen.has(key) ? -1 : i);
  }
  return { prepared: true, bookWords: bookWords, bookAt: bookAt, seen: seen };
}

function align(bookOrPrepared, heard) {
  const P = bookOrPrepared.prepared ? bookOrPrepared : prepare(bookOrPrepared);
  const bookWords = P.bookWords, bookAt = P.bookAt, seen = P.seen;
  const hw = [], ht = [];
  heard.forEach(h => normalize(h.w).forEach(w => { hw.push(w); ht.push(h); }));
  if (hw.length < GRAM * 2 || bookWords.length < GRAM) return { found: false, reason: 'too little to match' };

  // 1. anchors: 4-word runs that occur exactly once in the whole book
  const hits = [];
  for (let i = 0; i + GRAM <= hw.length; i++) {
    const at = seen.get(hw.slice(i, i + GRAM).join(' '));
    if (at !== undefined && at >= 0) hits.push([i, at]);
  }
  // keep a consistent chain, then only the anchors that belong to one continuous reading
  let anchors = chain(hits);
  if (anchors.length < 3) return { found: false, reason: 'could not find this recording in the book' };
  anchors = oneReading(anchors, h => ht[h].start);
  if (anchors.length < 3) return { found: false, reason: 'could not find this recording in the book' };

  // 2. matched pairs: every word of every anchor, in order
  const pairs = [];
  let lastH = -1;
  anchors.forEach(([h, b]) => { for (let k = 0; k < GRAM; k++) if (h + k > lastH) { pairs.push([h + k, b + k]); lastH = h + k; } });

  // 3. fill between anchors (and a little beyond the first and last) by word-level alignment
  const filled = [];
  const gap = (hFrom, hTo, bFrom, bTo, freeStart, freeEnd) => {
    if (hTo <= hFrom || bTo <= bFrom) return;
    if ((hTo - hFrom) * (bTo - bFrom) > MAX_DP) return;
    dp(hw.slice(hFrom, hTo), bookWords.slice(bFrom, bTo), freeStart, freeEnd).forEach(([a, b]) => filled.push([hFrom + a, bFrom + b]));
  };
  const first = pairs[0], last = pairs[pairs.length - 1];
  gap(0, first[0], Math.max(0, first[1] - Math.round(first[0] * 1.5) - 12), first[1], true, false);
  for (let k = 1; k < pairs.length; k++) gap(pairs[k - 1][0] + 1, pairs[k][0], pairs[k - 1][1] + 1, pairs[k][1], false, false);
  const tailH = hw.length - 1 - last[0];
  gap(last[0] + 1, hw.length, last[1] + 1, Math.min(bookWords.length, last[1] + 1 + Math.round(tailH * 1.5) + 12), false, true);
  const all = pairs.concat(filled).sort((a, b) => a[1] - b[1]);
  // each book word once, in step
  const match = [];
  let ph = -1;
  all.forEach(p => { if (p[0] > ph && (!match.length || p[1] > match[match.length - 1][1])) { match.push(p); ph = p[0]; } });

  // 4. a time for every book token in the covered range
  const fromTok = bookAt[match[0][1]], toTok = bookAt[match[match.length - 1][1]];
  const startOf = new Map();          // book token -> [start, end] of the first matched word in it
  match.forEach(([h, b]) => { const t = bookAt[b]; if (!startOf.has(t)) startOf.set(t, [ht[h].start, ht[h].end]); });
  const times = new Array(toTok - fromTok + 1).fill(null);
  startOf.forEach((v, t) => { times[t - fromTok] = v[0]; });
  const gaps = [];
  let k = 0;
  while (k < times.length) {
    if (times[k] !== null) { k++; continue; }
    let e = k; while (e < times.length && times[e] === null) e++;
    const before = k > 0 ? startOf.get(fromTok + k - 1)[1] : null, after = e < times.length ? times[e] : null;
    const t0 = before === null ? after : before, t1 = after === null ? before : after;
    const run = e - k;
    for (let q = 0; q < run; q++) times[k + q] = t0 + (t1 - t0) * (q + 0.5) / run;
    if (t1 - t0 > 3 && run > 3) gaps.push({ fromToken: fromTok + k, toToken: fromTok + e - 1, seconds: Math.round((t1 - t0) * 10) / 10 });
    k = e;
  }
  const matchedBook = startOf.size;
  return {
    found: true, from: fromTok, to: toTok, times: times,
    matchedBook: matchedBook, matchedHeard: match.length, heardCount: hw.length,
    coverage: matchedBook / (toTok - fromTok + 1),          // of the book words this recording reads, the share that were actually heard
    heardUsed: match.length / hw.length,                    // of what was heard, the share that matched the book
    gaps: gaps,
  };
}

// Several recordings, in order, for one stretch of the book.
// recordings: [{ name, duration, result }] (result from align). range: [fromToken, toToken] of the stretch (a chapter or Part).
// Returns { files: [{ name, duration, offset }], times: [seconds on the joined timeline, one per token of the range], covered }.
function assemble(recordings, range) {
  const used = recordings.filter(r => r.result && r.result.found && r.result.to >= range[0] && r.result.from <= range[1])
    .sort((a, b) => a.result.from - b.result.from);
  let offset = 0;
  const files = [], times = new Array(range[1] - range[0] + 1).fill(null);
  used.forEach(r => {
    files.push({ name: r.name, duration: r.duration, offset: offset });
    for (let t = Math.max(range[0], r.result.from); t <= Math.min(range[1], r.result.to); t++) times[t - range[0]] = offset + r.result.times[t - r.result.from];
    offset += r.duration;
  });
  let covered = 0;
  times.forEach(t => { if (t !== null) covered++; });
  // words no recording read (an epigraph, say) wait with the word before them
  let prev = null;
  for (let i = 0; i < times.length; i++) { if (times[i] === null) times[i] = prev; else prev = times[i]; }
  const firstKnown = times.find(t => t !== null);
  for (let i = 0; i < times.length && times[i] === null; i++) times[i] = firstKnown === undefined ? 0 : firstKnown;
  return { files: files, times: times, covered: covered / times.length };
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

// The whole job for a book: chapters [{ id, title, text }], recordings [{ id, name, duration, words: [[word, start, end], ...] }] in any order.
// Returns { maps: [{ chapter, files: [recording ids in order], times, coverage, note }] for chapters that have audio,
//           report: [{ chapter, title, files, coverage, gaps, note }] for every chapter, unmatched: [names of recordings found nowhere] }.
function mapBook(chapters, recordings) {
  const tokens = [], ranges = [];
  chapters.forEach(c => { const t = tokensOf(c.text); ranges.push([tokens.length, tokens.length + Math.max(0, t.length - 1)]); t.forEach(x => tokens.push(x)); });
  const P = prepare(tokens);
  const recs = recordings.map(r => ({ id: r.id, name: r.name, duration: r.duration, result: align(P, r.words.map(h => ({ w: h[0], start: h[1], end: h[2] }))) }));
  const maps = [], report = [];
  chapters.forEach((c, i) => {
    const range = ranges[i];
    const a = assemble(recs.map(r => ({ name: r.id, duration: r.duration, result: r.result })), range);
    if (!a.files.length) { report.push({ chapter: c.id, title: c.title, files: 0, coverage: 0, gaps: 0, note: 'No recording matched this chapter.' }); return; }
    let gaps = 0, gapSeconds = 0;
    recs.forEach(r => { if (r.result.found && r.result.to >= range[0] && r.result.from <= range[1]) r.result.gaps.forEach(g => { if (g.toToken >= range[0] && g.fromToken <= range[1]) { gaps++; gapSeconds += g.seconds; } }); });
    const bits = [];
    if (a.covered < 0.9) bits.push('Only ' + Math.round(a.covered * 100) + '% of the words were found in the audio.');
    if (gaps) bits.push(gaps + ' stretch' + (gaps > 1 ? 'es' : '') + ' of over 3 seconds (' + Math.round(gapSeconds) + ' s in all) could not be matched word by word.');
    const note = bits.join(' ');
    maps.push({ chapter: c.id, files: a.files.map(f => f.name), times: monotone(a.times).times.map(t => Math.round(t * 100) / 100), coverage: Math.round(a.covered * 1000) / 1000, note: note });
    report.push({ chapter: c.id, title: c.title, files: a.files.length, coverage: a.covered, gaps: gaps, note: note });
  });
  return { maps: maps, report: report, unmatched: recs.filter(r => !r.result.found).map(r => r.name) };
}

const api = { normalize: normalize, tokensOf: tokensOf, prepare: prepare, align: align, assemble: assemble, monotone: monotone, mapBook: mapBook };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.Align = api;
