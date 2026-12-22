// Checks matching a recogniser's words to the book text, with made-up data and invented mistakes.   node dev/test-align.mjs
import { createRequire } from 'node:module';
const { align, assemble, normalize, tokensOf, mapBook, monotone } = createRequire(import.meta.url)('../pb_public/align.js');

let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};

// a repeatable random run
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const vocab = Array.from({ length: 700 }, (_, i) => { const s = 'bcdfghklmnprst', v = 'aeiou'; let w = ''; let n = i + 3; for (let k = 0; k < 3 + (i % 3); k++) { w += s[n % s.length] + v[(n >> 2) % v.length]; n = Math.floor(n / 3) + 7 * k + i; } return w + (i % 11 === 0 ? 's' : ''); });
const book = Array.from({ length: 4000 }, (_, i) => { const w = vocab[Math.floor(rnd() * vocab.length)]; return (i % 17 === 16 ? w + '.' : i % 9 === 8 ? w + ',' : w); });
book[1500] = '6'; book[1501] = 'gulls'; book[1502] = '—';

// the recogniser's version of book tokens [from, to]: it drops, mishears and adds words, and times each at about 0.4 s
function hear(from, to, o) {
  o = o || {};
  const out = []; let t = o.start || 0;
  (o.intro || []).forEach(w => { out.push({ w, start: t, end: t + 0.3 }); t += 0.4; });
  for (let i = from; i <= to; i++) {
    const r = rnd();
    const raw = book[i];
    const truth = t;
    if (r < 0.03) continue;                                            // dropped
    if (r < 0.06) { out.push({ w: raw.replace(/[aeiou]/, 'x'), start: t, end: t + 0.3, truth: i }); }   // misheard
    else out.push({ w: raw === '6' ? 'six' : raw, start: t, end: t + 0.3, truth: i });
    if (r > 0.97) { t += 0.4; out.push({ w: 'um', start: t, end: t + 0.2 }); }              // added
    t += 0.4;
  }
  (o.outro || []).forEach(w => { out.push({ w, start: t, end: t + 0.3 }); t += 0.4; });
  return { words: out, duration: t };
}

check('numbers are spoken: 6 and six match', normalize('6').join() === 'six' && normalize('21').join(' ') === 'twenty one');
check('punctuation and dashes are ignored', normalize("Don't,").join() === 'dont' && normalize('—').length === 0);
check('tokens are counted the way the page counts', tokensOf('a  b\n\nc').length === 3);

// --- one recording, with a narrator intro and outro
const a = hear(1000, 1999, { intro: ['chapter', 'five', 'two', 'degrees', 'by', 'alan', 'gratz'], outro: ['end', 'of', 'chapter', 'five'] });
const r = align(book, a.words);
check('the recording is found in the book', r.found && Math.abs(r.from - 1000) <= 6 && Math.abs(r.to - 1999) <= 6, r.found && [r.from, r.to]);
check('it reports how much was matched', r.coverage > 0.9 && r.heardUsed > 0.85, [r.coverage, r.heardUsed]);
let good = 0, total = 0;
a.words.forEach(h => { if (h.truth !== undefined && h.truth >= r.from && h.truth <= r.to) { total++; if (Math.abs(r.times[h.truth - r.from] - h.start) < 0.6) good++; } });
check('98% of heard words get a time within 0.6 s', good / total >= 0.98, [good, total]);
check('every book word in the range has a time, in order', r.times.every((t, i) => t !== null && (i === 0 || t >= r.times[i - 1] - 1e-9)));
check('a number and a dash in the text still get times', r.times[1500 - r.from] !== null && r.times[1502 - r.from] >= r.times[1501 - r.from]);

// --- trouble
const lost = align(book, hear(0, 300).words.map((h, i) => ({ w: 'zz' + (i % 5) + 'q', start: h.start, end: h.end })));
check('a recording that is not in the book is reported, not guessed', lost.found === false, lost);
const gapped = hear(2000, 2999);
const cut = gapped.words.filter((h, i) => i < 400 || i > 520);   // 120 words (about 48 s) missing from the audio
const rg = align(book, cut);
check('a stretch missing from the audio is spread over, and reported', rg.found && rg.gaps.length >= 1 && rg.gaps[0].seconds > 30, rg.gaps);
const nearEnd = align(book, hear(3900, 3999).words);
check('the very end of the book works', nearEnd.found && nearEnd.to >= 3990, nearEnd.found && nearEnd.to);

// --- several recordings make one timeline for a stretch
const parts = [[1000, 1399], [1400, 1799], [1800, 1999]].map((p, i) => { const h = hear(p[0], p[1], { intro: i ? ['chapter', 'next'] : [] }); return { name: 'ch' + i + '.mp3', duration: h.duration, result: align(book, h.words), heard: h }; });
const tl = assemble(parts, [1000, 1999]);
check('three recordings join into one timeline in order', tl.files.length === 3 && tl.files[1].offset === parts[0].duration && tl.files[2].offset > tl.files[1].offset, tl.files);
check('the joined timeline covers the stretch', tl.covered > 0.9 && tl.times.every((t, i) => i === 0 || t >= tl.times[i - 1] - 1e-9) && tl.times[0] < 5 && tl.times[999] > parts[0].duration + parts[1].duration, [tl.covered, tl.times[0], tl.times[999]]);
const second = parts[1].heard.words.find(h => h.truth === 1600);
check('a word in the second recording is placed after the first recording ends', second && Math.abs(tl.times[600] - (parts[0].duration + second.start)) < 0.7, [tl.times[600], second && second.start]);
const one = assemble(parts, [1400, 1799]);
check('a stretch that is just one recording needs only that file', one.files.length === 1 && one.files[0].name === 'ch1.mp3' && one.times[0] < 5, one.files);

// --- the whole job for a book: chapters (Parts) of several recordings, given out of order
{
  const chapters = [{ id: 'A', title: 'Part A', range: [0, 1199] }, { id: 'B', title: 'Part B', range: [1200, 2799] }, { id: 'C', title: 'Part C', range: [2800, 3999] }]
    .map(c => ({ id: c.id, title: c.title, text: book.slice(c.range[0], c.range[1] + 1).join(' ') }));
  const cuts = [[0, 599], [600, 1199], [1200, 2099], [2100, 2799], [2800, 3999]];
  const recordings = cuts.map((c, i) => { const h = hear(c[0], c[1], { intro: ['chapter', String(i + 1)] }); return { id: 'f' + i, name: 'Chapter ' + (i + 1) + '.mp3', duration: h.duration, words: h.words.map(w => [w.w, w.start, w.end]) }; });
  const mixed = [recordings[3], recordings[0], recordings[4], recordings[1], recordings[2]];
  const out = mapBook(chapters, mixed);
  check('every Part gets a map', out.maps.length === 3 && out.report.every(r => r.coverage > 0.9), out.report);
  check('recordings are put in book order, not the order given', out.maps[0].files.join() === 'f0,f1' && out.maps[1].files.join() === 'f2,f3' && out.maps[2].files.join() === 'f4', out.maps.map(m => m.files));
  check('a map has one time per word of its Part', out.maps[0].times.length === 1200 && out.maps[1].times.length === 1600 && out.maps[2].times.length === 1200);
  check('nothing is left unmatched', out.unmatched.length === 0, out.unmatched);
  const partial = mapBook(chapters, [recordings[0]]);
  check('a Part with no recording is reported as having none', partial.maps.length === 1 && partial.report.find(r => r.chapter === 'C').files === 0);
  const junk = mapBook(chapters, [{ id: 'z', name: 'Bonus.mp3', duration: 100, words: Array.from({ length: 200 }, (_, i) => ['qq' + (i % 7), i * 0.4, i * 0.4 + 0.3]) }]);
  check('a recording that is not in the book is named as unmatched', junk.unmatched[0] === 'Bonus.mp3' && junk.maps.length === 0, junk.unmatched);
}

// --- a later recording opens with words that also occur once, early in the book (seen in a real audiobook: it was matched into Part 1
//     from that stray spot onwards, and froze the highlight there)
{
  const whole = [{ id: 'A', title: 'A', text: book.slice(0, 1200).join(' ') }, { id: 'B', title: 'B', text: book.slice(1200).join(' ') }];
  const rec = (id, h) => ({ id: id, name: id + '.mp3', duration: h.duration, words: h.words.map(w => [w.w, w.start, w.end]) });
  const first = hear(0, 599), rest = hear(600, 1199), late = hear(2800, 3999, { intro: book.slice(269, 276) });
  const out = mapBook(whole, [rec('one', first), rec('two', rest), rec('late', late)]);
  const a = out.maps.find(m => m.chapter === 'A');
  check('a stray match does not pull a later recording into an earlier part', a.files.join() === 'one,two', a.files);
  check('the earlier part keeps its own times', Math.abs(a.times[400] - a.times[268] - 132 * 0.4) < 8 && a.times[300] < first.duration, [a.times[268], a.times[300], a.times[400]]);
  check('the later recording is still found where it belongs', align(book, late.words).from >= 2790, align(book, late.words).from);
  // the same when the stray spot is in the middle of the recording
  const middle = hear(2800, 3999);
  middle.words.splice(500, 0, ...book.slice(269, 276).map((w, i) => ({ w: w, start: middle.words[500].start, end: middle.words[500].start + 0.1 })));
  const mid = align(book, middle.words);
  check('a stray spot in the middle of a recording is ignored too', mid.from >= 2790 && mid.to >= 3990, [mid.from, mid.to]);
}

{
  const m = monotone([0, 1, 2, 3, 900, 5, 6, 7, 0.5, 9, 10]);
  check('stray times are smoothed so times only go forward', m.fixed === 2 && m.times.every((v, i, a) => i === 0 || v >= a[i - 1]) && m.times[4] === 4 && m.times[8] === 8, m);
  check('good times are left alone', monotone([0, 0.5, 0.5, 2]).fixed === 0);
}

console.log(failed ? '\n' + failed + ' check(s) failed' : '\nAll checks passed');
process.exit(failed ? 1 : 0);
