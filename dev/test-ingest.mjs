// Checks chapter detection, passage splitting and PDF line handling (no server needed).   node dev/test-ingest.mjs
import Ingest from '../pb_public/ingest.js';

let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : ''));
  if (!ok) failed++;
};

// made-up story text: sentence number n of paragraph p
const sentence = (n) => `The ${['red', 'tall', 'quiet', 'old', 'bright'][n % 5]} fox number ${n} walked along the ${['road', 'river', 'fence', 'hill'][n % 4]} and thought about supper.`;
const paragraph = (start, count) => Array.from({ length: count }, (_, k) => sentence(start + k)).join(' ');
const chapterBody = (seed, paras) => Array.from({ length: paras }, (_, k) => paragraph(seed * 100 + k * 5, 5)).join('\n\n');

/* ---------- Project Gutenberg style text with blank lines ---------- */
const gutenberg = [
  'The Project Gutenberg eBook of A Test Novel', '', 'This eBook is for the use of anyone anywhere.', '',
  '*** START OF THE PROJECT GUTENBERG EBOOK A TEST NOVEL ***', '',
  'A TEST NOVEL', '', 'by Nobody Real', '',
  'Copyright 2020 by Nobody Real. All rights reserved. No part of this made-up book may be copied, stored or sent by any means without the written permission of the publisher, except for short quotes in a review.', '',
  'CONTENTS', '', 'CHAPTER I. The First Day', '', 'CHAPTER II. The Second Day', '', 'CHAPTER III. The Third Day', '',
  'CHAPTER I.', '', 'The First Day', '', chapterBody(1, 8), '',
  'CHAPTER II.', '', 'The Second Day', '', chapterBody(2, 8), '',
  'CHAPTER III.', '', 'The Third Day', '', chapterBody(3, 8), '',
  '*** END OF THE PROJECT GUTENBERG EBOOK A TEST NOVEL ***', '', 'Licence text that must not appear.',
].join('\n');

{
  const paras = Ingest.paragraphsFromText(gutenberg);
  check('licence text is stripped', !paras.some(p => /Licence text|Project Gutenberg/.test(p.t)), paras.length);
  const found = Ingest.detectChapters(paras);
  const titles = found.chapters.map(c => c.title);
  check('three chapters found, contents lines are not chapters', found.found && titles.filter(t => /^Chapter/.test(t)).length === 3, titles);
  check('chapter titles come from the line after the heading', titles.includes('Chapter I: The First Day') && titles.includes('Chapter III: The Third Day'), titles);
  const front = found.chapters.find(c => c.title === 'Front matter');
  check('text before chapter 1 is front matter and starts unticked', front && front.include === false, titles);
  check('real chapters start ticked', found.chapters.filter(c => /^Chapter/.test(c.title)).every(c => c.include));
  const ch2 = found.chapters.find(c => /^Chapter II/.test(c.title));
  check('chapter text holds only its own paragraphs', ch2.paras.length === 8 && ch2.paras[0].includes('number 200'), ch2.paras.length);
}

/* ---------- No chapter headings at all ---------- */
{
  const text = chapterBody(7, 20);
  const draft = Ingest.buildDraft(Ingest.paragraphsFromText(text), 300);
  check('no headings: one chapter, flagged as not found', !draft.found && draft.chapters.length === 1 && draft.chapters[0].title === 'Chapter 1', draft.found);
  check('no headings: still split into passages', draft.chapters[0].passages.length > 3, draft.chapters[0].passages.length);
}

/* ---------- Bare numbers and "Chapter One" words ---------- */
{
  const numbered = ['1', chapterBody(1, 3), '2', chapterBody(2, 3), '3', chapterBody(3, 3), '4', chapterBody(4, 3)].join('\n\n');
  const a = Ingest.detectChapters(Ingest.paragraphsFromText(numbered));
  check('bare numbers 1 2 3 4 make four chapters', a.found && a.chapters.length === 4, a.chapters.map(c => c.title));
  const lone = ['I', chapterBody(1, 3), '9', chapterBody(2, 3)].join('\n\n');
  const b = Ingest.detectChapters(Ingest.paragraphsFromText(lone));
  check('two stray numbers are not chapters', !b.found, b.chapters.map(c => c.title));
  const words = ['Chapter One', chapterBody(1, 3), 'Chapter Twenty-One: The Storm', chapterBody(2, 3)].join('\n\n');
  const c = Ingest.detectChapters(Ingest.paragraphsFromText(words));
  check('"Chapter One" and "Chapter Twenty-One: The Storm" are chapters', c.found && c.chapters.length === 2 && c.chapters[1].title === 'Chapter Twenty-One: The Storm', c.chapters.map(x => x.title));
  const prologue = ['Prologue', chapterBody(1, 3), 'Chapter 1', chapterBody(2, 3), 'Chapter 2', chapterBody(3, 3), 'Epilogue', chapterBody(4, 3)].join('\n\n');
  const d = Ingest.detectChapters(Ingest.paragraphsFromText(prologue));
  check('prologue and epilogue are kept as sections', d.chapters.map(x => x.title).join('|') === 'Prologue|Chapter 1|Chapter 2|Epilogue', d.chapters.map(x => x.title));
  const parts = ['Part One', 'Chapter 1', chapterBody(1, 3), 'Chapter 2', chapterBody(2, 3), 'Part Two', 'Chapter 3', chapterBody(3, 3)].join('\n\n');
  const e = Ingest.detectChapters(Ingest.paragraphsFromText(parts));
  check('part dividers never become story text', e.chapters.length === 3 && !e.chapters.some(c => c.paras.some(p => /^Part (One|Two)$/.test(p))), e.chapters.map(c => c.paras.length));
  const back = ['Chapter 1', chapterBody(1, 4), 'Chapter 2', chapterBody(2, 4), 'Acknowledgments', 'Thanks to everyone who helped with this book over many long years of work and also to the people who read early drafts.'].join('\n\n');
  const f = Ingest.detectChapters(Ingest.paragraphsFromText(back));
  const ack = f.chapters.find(c => /^Acknowledg/.test(c.title));
  check('acknowledgments are kept but unticked', ack && ack.include === false, f.chapters.map(c => c.title));
}

/* ---------- Passage splitting ---------- */
{
  const paras = Array.from({ length: 40 }, (_, k) => paragraph(k * 5, 5));
  const total = Ingest.words(paras.join(' '));
  const passages = Ingest.splitPassages(paras, 300);
  const sizes = passages.map(Ingest.words);
  check('no words are lost or added', sizes.reduce((a, b) => a + b, 0) === total, [sizes.reduce((a, b) => a + b, 0), total]);
  check('passages are near the target length', sizes.every(n => n >= 150 && n <= 450), sizes);
  check('passages end at paragraph ends', passages.every(p => /\.$/.test(p)) && passages.slice(0, -1).every(p => !p.endsWith('\n\n')));
  const long = Ingest.splitPassages([Array.from({ length: 80 }, (_, k) => sentence(k)).join(' ')], 300);
  check('one huge paragraph is cut at sentence ends', long.length > 2 && long.every(p => /\.$/.test(p)) && long.every(p => !p.includes('\n\n')), long.map(Ingest.words));
  const tiny = Ingest.splitPassages(['Just one short paragraph.'], 300);
  check('a very short chapter is one passage', tiny.length === 1);
  const shorter = Ingest.splitPassages(paras, 150);
  check('a smaller target makes more passages', shorter.length > passages.length, [shorter.length, passages.length]);
  const abbr = Ingest.splitPassages([('Mr. Smith went home. ').repeat(120)], 100);
  check('"Mr." does not end a sentence', abbr.every(p => !/Mr\.$/.test(p)), abbr.map(p => p.slice(-12)));
  const half = Ingest.splitInHalf(passages[0]);
  check('splitting a passage in half keeps all the text', half && Ingest.words(half[0]) + Ingest.words(half[1]) === Ingest.words(passages[0]) && Math.abs(Ingest.words(half[0]) - Ingest.words(half[1])) < 100, half && half.map(Ingest.words));
  check('a one-sentence passage cannot be split', Ingest.splitInHalf('Only one sentence here.') === null);
}

/* ---------- PDF pages: pieces of text with positions ---------- */
{
  // Builds the pieces pdf.js would give for a page: lines from the top, paragraphs indented, a running title and a page number.
  const page = (n, bodyLines) => {
    const items = [];
    const put = (str, x, y, h = 12, w) => items.push({ str, transform: [h, 0, 0, h, x, y], width: w == null ? str.length * 5.5 : w, height: h });
    put('A Test Novel', 200, 760);
    let y = 700;
    bodyLines.forEach(l => { put(l.text, l.indent ? 90 : 72, y, l.size || 12); y -= l.size ? 30 : 16; });
    put(String(n), 300, 40);
    return Ingest.linesFromItems(items.reverse());       // pieces arrive in any order
  };
  const filler = 'the quick fox jumped over the lazy dog while the sun went down behind the hills';
  const pages = [];
  for (let n = 1; n <= 6; n++) {
    const lines = [];
    if (n === 1) lines.push({ text: 'Chapter 1', size: 22 });
    if (n === 4) lines.push({ text: 'Chapter 2', size: 22 });
    lines.push({ text: 'Para ' + n + ' starts here and ' + filler + '.', indent: n !== 3 });
    lines.push({ text: filler + ' and then it carried on for a bit longer before ending a long-', indent: false });
    lines.push({ text: 'winded sentence at the end of the paragraph.', indent: false });
    lines.push({ text: 'Another paragraph ' + n + ' begins with an indent and ' + filler + ' until the page ends and', indent: true });
    pages.push({ lines: page(n, lines) });
  }
  const cleaned = Ingest.stripRunning(pages);
  const flat = cleaned.map(p => p.lines.map(l => l.text).join(' ')).join(' ');
  check('page numbers and running titles are removed', !/A Test Novel/.test(flat) && cleaned.every(p => p.lines.every(l => !/^\d$/.test(l.text))), flat.slice(0, 200));
  const paras = Ingest.paragraphsFromPages(cleaned);
  check('hyphenated line ends are joined', paras.some(p => /longwinded sentence/.test(p.t)), paras.map(p => p.t.slice(0, 60)));
  check('indented lines start new paragraphs', paras.filter(p => /^Para \d/.test(p.t)).length === 5, paras.map(p => p.t.slice(0, 30)));
  check('a paragraph that runs over the page break is joined', paras.some(p => /until the page ends and Para 3 starts/.test(p.t)), paras.map(p => p.t.slice(-50)));
  check('big text is marked as a heading', paras.filter(p => p.big).map(p => p.t).join() === 'Chapter 1,Chapter 2', paras.filter(p => p.big).map(p => p.t));
  const found = Ingest.detectChapters(paras);
  check('PDF headings are found as chapters', found.found && found.chapters.length === 2, found.chapters.map(c => c.title));
}

/* ---------- Scans: headings with reading mistakes ---------- */
{
  const mangled = ['| Chaptcr 1', 'The Start', chapterBody(1, 3), 'CHAPTER Il', chapterBody(2, 3), 'Chapler 3: The Storm', chapterBody(3, 3), 'Chapter l2', chapterBody(4, 3), 'CHAPTER 1O', chapterBody(5, 3)].join('\n\n');
  const found = Ingest.detectChapters(Ingest.paragraphsFromText(mangled));
  const t = found.chapters.map(c => c.title);
  check('headings with reading mistakes are still chapters', found.found && t.length === 5, t);
  check('"Chaptcr 1" and its title line', t[0] === 'Chapter 1: The Start', t);
  check('"Chapler 3: The Storm" keeps its title', t[2] === 'Chapter 3: The Storm', t);
  check('"CHAPTER Il" is chapter II', /^Chapter II/.test(t[1]), t);
  check('"Chapter l2" and "CHAPTER 1O" are 12 and 10', /^Chapter 12/.test(t[3]) && /^Chapter 10/.test(t[4]), t);
  const bare = ['l', chapterBody(1, 3), 'Il', chapterBody(2, 3), 'lll', chapterBody(3, 3), 'IV', chapterBody(4, 3)].join('\n\n');
  const b = Ingest.detectChapters(Ingest.paragraphsFromText(bare));
  check('bare numbers l, Il, lll, IV are read as 1 to 4', b.found && b.chapters.map(c => c.title).join() === 'Chapter 1,Chapter 2,Chapter 3,Chapter 4', b.chapters.map(c => c.title));
}

{
  const smudged = ['Chapter 1 | | Se', chapterBody(1, 3), 'Chapter 2', '~ ; EL', chapterBody(2, 3), 'Chapter 3 The Market', chapterBody(3, 3)].join('\n\n');
  const t = Ingest.detectChapters(Ingest.paragraphsFromText(smudged)).chapters.map(c => c.title);
  check('smudges after a chapter number are not used as the title', t.join('|') === 'Chapter 1|Chapter 2|Chapter 3: The Market', t);
}

/* ---------- Chapters marked by picture pages (scans): short pages, glued or missing numbers ---------- */
{
  const line = (text, y, size) => ({ text: text, x: 100, end: 100 + text.length * 9, y: y, size: size || 12 });
  const body = n => Array.from({ length: 12 }, (_, k) => line('Mira walked toward the old mill and counted ' + (n + k) + ' gulls on the rail.', 900 - k * 16));
  const pages = [
    { lines: [line('THE HARBOUR, MORNING', 400), line('PARTI', 300)] }, { lines: body(1) },
    { lines: [line('FIVE YEARS LATER', 400), line('PART II', 300)] }, { lines: body(2) },
    { lines: [line('PART', 300)] }, { lines: body(3) },
  ];
  const d = Ingest.buildDraft(Ingest.paragraphsFromPages(pages), 0);
  const t = d.chapters.map(c => c.title);
  check('a picture page gives a chapter: glued PARTI, a caps line above, a missing number', d.found && t.join('|') === 'Part I: The Harbour, Morning|Part II: Five Years Later|Part 3', t);
  check('the caps line above a Part is not left at the end of the chapter before', !/FIVE YEARS/i.test(d.chapters[0].passages.join(' ')));
  const lone = Ingest.detectChapters(Ingest.paragraphsFromText(['Part 1', chapterBody(1, 3), 'Part 2', chapterBody(2, 3), 'Part', chapterBody(3, 3)].join('\n\n'))).chapters.map(c => c.title);
  check('a lone Part takes the next number', lone.join('|') === 'Part 1|Part 2|Part 3', lone);
}

/* ---------- Chapters from breaks (the AI's answer) ---------- */
{
  const mk = t => ({ t: t, big: false });
  const paras = ['Title page words', 'THE SIERRA NEVADA, CALIFORNIA', 'PART I', chapterBody(1, 3), 'PART II', chapterBody(2, 3), 'About the author', 'Some words about the author of this book and where she lives now with her dog.']
    .flatMap(t => t.includes('\n\n') ? t.split('\n\n') : [t]).map(mk);
  const at = t => paras.findIndex(p => p.t === t);
  const breaks = [{ start: at('THE SIERRA NEVADA, CALIFORNIA'), body: at('PART I') + 1, title: 'Part I: The Sierra Nevada, California', story: true },
    { start: at('PART II'), body: at('PART II') + 1, title: 'Part II', story: true },
    { start: at('PART II'), body: at('PART II') + 1, title: 'Part II (again)', story: true },
    { start: at('About the author'), body: at('About the author') + 1, title: 'About the author', story: false }];
  const d = Ingest.buildDraft(paras, { target: 0, breaks: breaks });
  check('breaks make chapters: titles, one passage each, story flag', d.chapters.map(c => c.title + (c.include ? '' : ' (off)')).join('|') === 'Part I: The Sierra Nevada, California|Part II|About the author (off)' && d.chapters.every(c => c.passages.length === 1), d.chapters.map(c => c.title));
  check('the heading lines are not left in the text, and a repeated break is ignored', !d.chapters[1].passages[0].includes('PART I') && !d.chapters[1].passages[0].includes('SIERRA'), d.chapters[1].passages[0].slice(0, 60));
  check('with no usable breaks the whole book is one chapter', Ingest.chaptersFromBreaks(paras, [{ start: 5, body: 2 }]).found === false);
  check('outline numbers paragraphs from the start of the window', Ingest.outline(paras, 2, 4)[0] === '0|2|PART I' && Ingest.outline(paras, 2, 4).length === 2, Ingest.outline(paras, 2, 4));
}

/* ---------- A book with no printed headings: contents list + blank divider pages + chapters starting low on the page ---------- */
{
  const line = (text, y) => ({ text: text, x: 100, end: 100 + text.length * 8, y: y, size: 12 });
  const bodyLines = (tag, y0) => Array.from({ length: 12 }, (_, k) => line('He walked toward the old mill and counted ' + tag + ' gulls on the rail today ' + k + (k === 11 ? '.' : ''), y0 - k * 16));
  const toc = ['Title Page', 'Dedication', 'Part 1: Alpha Valley', 'The First Day', 'The Second Day', 'Part 2: Beta Coast', 'The Third Day', 'The Fourth Day', 'The Fifth Day', 'Epilogue: Omega City', 'Last Words', "Author's Note"];
  const pages = [{ lines: [] }, { lines: [] }, { lines: [] }, { lines: toc.map((t, i) => line(t, 700 - i * 14)) }, { lines: [] }];
  const chapter = (tag, n) => { for (let k = 0; k < n; k++) pages.push({ lines: bodyLines(tag + '-' + k, k === 0 ? 560 : 705) }); };
  chapter('a1', 3); chapter('a2', 2); pages.push({ lines: [] });                       // Part 1, then a divider
  chapter('b1', 2); chapter('b2', 2); chapter('b3', 3); pages.push({ lines: [] });     // Part 2
  chapter('c1', 3); chapter('c2', 2);                                                  // Epilogue's last chapter, then the author's note (also starts low)
  pages.push({ lines: [line("A note from the author about the story and the people in it and why.", 700), line('She wrote it in a small house by the sea near her family and friends.', 684), line('And so on and so on until the end of the note about the book here.', 668), line('Thank you for reading it all the way to the end of the story.', 652), line('Goodbye for now and see you in the next book very soon indeed.', 636)] });
  const layout = Ingest.layoutBreaks(Ingest.stripRunning(pages));
  check('the contents list and blank pages are matched: 3 parts', layout && layout.sections.length === 3 && layout.sections.map(x => x.title).join('|') === 'Part 1: Alpha Valley|Part 2: Beta Coast|Epilogue: Omega City', layout && layout.sections.map(x => x.title));
  check('every part\'s chapters match the contents list', layout && layout.sections.every(x => x.chapters), layout && layout.sections.map(x => x.chapters && x.chapters.length));
  const paras = Ingest.paragraphsFromPages(Ingest.stripRunning(pages));
  const parts = Ingest.buildDraft(paras, { target: 0, layout: layout, method: 'parts' });
  check('parts: one passage each, Front matter and the author\'s note left out', parts.chapters.filter(c => c.include).map(c => c.title).join('|') === 'Part 1: Alpha Valley|Part 2: Beta Coast|Epilogue: Omega City' && parts.chapters.every(c => c.passages.length === 1), parts.chapters.map(c => c.title + (c.include ? '' : ' (off)')));
  const chap = Ingest.buildDraft(paras, { target: 0, layout: layout, method: 'chapters' });
  check('chapters: titles come from the contents list', chap.chapters.filter(c => c.include).map(c => c.title).join('|') === 'Part 1: Alpha Valley \u2013 The First Day|Part 1: Alpha Valley \u2013 The Second Day|Part 2: Beta Coast \u2013 The Third Day|Part 2: Beta Coast \u2013 The Fourth Day|Part 2: Beta Coast \u2013 The Fifth Day|Epilogue: Omega City \u2013 Last Words', chap.chapters.map(c => c.title));
  const first = parts.chapters.find(c => c.title === 'Part 1: Alpha Valley');
  check('a part holds exactly its own pages and none of the others', /a1-0/.test(first.passages[0]) && /a2-1/.test(first.passages[0]) && !/b1-0/.test(first.passages[0]));
  check('the author\'s note is its own unticked piece', parts.chapters.some(c => /Author/.test(c.title) && !c.include), parts.chapters.map(c => c.title));
  check('a book without that shape gives no layout', Ingest.layoutBreaks(Ingest.stripRunning(pages.slice(5).concat(pages.slice(5)))) === null);
}

/* ---------- The teacher says what chapter headings start with ---------- */
{
  const book = ['Day 1', chapterBody(1, 3), 'Day 2', chapterBody(2, 3), 'Day 3', chapterBody(3, 3)].join('\n\n');
  const paras = Ingest.paragraphsFromText(book);
  check('without help, "Day 1" headings are not found', !Ingest.detectChapters(paras).found);
  const marked = Ingest.detectChapters(paras, 'day');
  check('"Day" as the marker finds three chapters', marked.found && marked.chapters.length === 3 && marked.chapters[1].title === 'Day 2', marked.chapters.map(c => c.title));
  const stars = Ingest.detectChapters(Ingest.paragraphsFromText(['***', chapterBody(1, 2), '***', chapterBody(2, 2), '***', chapterBody(3, 2)].join('\n\n')), '***');
  check('"***" as the marker splits at the stars', stars.found && stars.chapters.length === 3, stars.chapters.map(c => c.title));
  const fuzzy = Ingest.detectChapters(Ingest.paragraphsFromText(['Chaptcr 1', chapterBody(1, 2), 'Chaptcr 2', chapterBody(2, 2)].join('\n\n')), 'chapter');
  check('the marker also forgives one reading mistake', fuzzy.chapters.length === 2, fuzzy.chapters.map(c => c.title));
}

/* ---------- Big type with no words in it ---------- */
{
  const paras = [];
  const add = (t, big) => paras.push({ t: t, big: !!big });
  add('The First Storm', true); add(paragraph(1, 5)); add(paragraph(9, 5));
  add('A Quiet Morning', true); add(paragraph(2, 5)); add(paragraph(8, 5));
  const found = Ingest.detectChapters(paras);
  check('bigger lines are used as chapter titles when nothing else is found', found.found && found.chapters.map(c => c.title).join('|') === 'The First Storm|A Quiet Morning', found.chapters.map(c => c.title));
}

/* ---------- Passage size choices ---------- */
{
  const book = ['Chapter 1', chapterBody(1, 12), 'Chapter 2', chapterBody(2, 12)].join('\n\n');
  const paras = Ingest.paragraphsFromText(book);
  const whole = Ingest.buildDraft(paras, { target: 0 });
  check('target 0 keeps every chapter in one piece', whole.chapters.length === 2 && whole.chapters.every(c => c.passages.length === 1), whole.chapters.map(c => c.passages.length));
  check('whole chapters keep their paragraph breaks', whole.chapters[0].passages[0].split('\n\n').length === 12);
  const custom = Ingest.buildDraft(paras, { target: 200 });
  check('a custom word count is used', custom.chapters[0].passages.length > whole.chapters[0].passages.length && custom.chapters[0].passages.every(p => Ingest.words(p) <= 300), custom.chapters[0].passages.map(Ingest.words));
  check('a bare number still works as the target', Ingest.buildDraft(paras, 200).chapters[0].passages.length === custom.chapters[0].passages.length);
}

console.log(failed ? '\n' + failed + ' check(s) failed' : '\nAll checks passed');
process.exit(failed ? 1 : 0);
