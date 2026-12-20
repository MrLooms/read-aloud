// Checks matching a recogniser's words to the book text, with made-up data and invented mistakes.   node dev/test-align.mjs
import { align, assemble, normalize, tokensOf } from '../audio/align-lib.mjs';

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

console.log(failed ? '\n' + failed + ' check(s) failed' : '\nAll checks passed');
process.exit(failed ? 1 : 0);
