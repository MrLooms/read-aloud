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

console.log(failed ? '\n' + failed + ' check(s) failed' : '\nAll checks passed');
process.exit(failed ? 1 : 0);
