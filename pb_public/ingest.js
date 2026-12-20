// Turns the text of a book into chapters and passages.
// Runs in the teacher's browser (the text of a PDF never leaves the page until the teacher saves), and under node for the tests.
(function (root) {
  'use strict';

  const words = t => (t ? t.split(/\s+/).filter(Boolean).length : 0);
  const median = list => { const s = list.slice().sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
  const endsSentence = t => /[.!?…]["”’'»)\]]*$/.test(t.trim());
  const cap = t => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);

  /* ---------- PDF pages: text items -> lines -> paragraphs ---------- */

  // pdf.js gives a page as small pieces of text with positions. This puts the pieces on the same line together.
  function linesFromItems(items) {
    const its = [];
    (items || []).forEach(i => {
      if (!i || typeof i.str !== 'string' || !i.transform) return;
      its.push({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width || 0, h: Math.abs(i.height) || Math.abs(i.transform[3]) || 10 });
    });
    its.sort((a, b) => b.y - a.y);
    const rows = [];
    its.forEach(it => {
      const row = rows[rows.length - 1];
      if (row && Math.abs(row.y - it.y) <= Math.max(2, row.h * 0.45)) { row.items.push(it); row.h = Math.max(row.h, it.h); }
      else rows.push({ y: it.y, h: it.h, items: [it] });
    });
    const lines = [];
    rows.forEach(row => {
      row.items.sort((a, b) => a.x - b.x);
      let t = '', end = null, left = Infinity, right = -Infinity;
      row.items.forEach(it => {
        if (end !== null && it.x - end > it.h * 0.12 && !/\s$/.test(t) && !/^\s/.test(it.s)) t += ' ';
        t += it.s;
        end = it.x + it.w;
        if (it.s.trim()) { left = Math.min(left, it.x); right = Math.max(right, it.x + it.w); }
      });
      t = t.replace(/­/g, '').replace(/\s+/g, ' ').trim();
      if (t) lines.push({ text: t, x: left, end: right, y: row.y, size: row.h });
    });
    return lines;
  }

  const HEADING_START = /^(chapter|part|book|section)\b/i;

  // Page numbers and running titles repeat at the top or bottom of many pages. They do not belong in the story.
  function stripRunning(pages) {
    if (pages.length < 4) return pages;
    const key = t => t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
    const edge = (p, i) => i < 2 || i >= p.lines.length - 2;
    const counts = {};
    pages.forEach(p => {
      const seen = {};
      p.lines.forEach((l, i) => {
        if (!edge(p, i) || l.text.length > 70) return;
        const k = key(l.text);
        if (!seen[k]) { seen[k] = 1; counts[k] = (counts[k] || 0) + 1; }
      });
    });
    const limit = Math.max(3, Math.ceil(pages.length * 0.3));
    return pages.map(p => ({ lines: p.lines.filter((l, i) => !(edge(p, i) && l.text.length <= 70 && counts[key(l.text)] >= limit && !HEADING_START.test(l.text))) }));
  }

  // pages: [{ lines: [{ text, x, end, y, size }] }] -> [{ t, big }]
  function paragraphsFromPages(pages) {
    const marked = [];
    let prev = null;                                  // the line just before, across pages
    let afterSparse = false;                          // the page before was a divider or picture page
    pages.forEach((p, pageIndex) => {
      const L = p.lines;
      if (!L.length) { afterSparse = true; return; }          // a blank page ends the paragraph before it
      // A page with hardly any words is a title or divider page ("PART I" over a picture): each of its lines stands alone, unless
      // it carries on a sentence from the page before.
      const sparse = L.reduce((n, l) => n + words(l.text), 0) < 15 && !(prev && !endsSentence(prev.text) && /^[a-z]/.test(L[0].text));
      const wasSparse = afterSparse;
      afterSparse = sparse;
      const size = median(L.map(l => l.size));
      const lefts = L.filter(l => l.text.length > 25).map(l => l.x).sort((a, b) => a - b);
      const left = lefts.length ? lefts[Math.floor(lefts.length * 0.1)] : Math.min.apply(null, L.map(l => l.x));
      const maxEnd = Math.max.apply(null, L.map(l => l.end));
      const gaps = [];
      for (let i = 1; i < L.length; i++) if (L[i - 1].y - L[i].y > 0) gaps.push(L[i - 1].y - L[i].y);
      const gap = median(gaps);
      L.forEach((l, i) => {
        const big = l.size > size * 1.25 && l.text.length < 90;
        const indented = l.x - left > size * 0.7;
        const before = i > 0 ? L[i - 1] : null;
        let brk;
        if (!prev) brk = true;
        else if (big || prev.big || sparse || (wasSparse && !before)) brk = true;
        else if (before) {
          brk = (gap > 0 && before.y - l.y > gap * 1.45) ||
            (indented && endsSentence(before.text)) ||
            (before.end < left + (maxEnd - left) * 0.7 && endsSentence(before.text));
        } else {
          // the first line of a new page continues the paragraph unless the last one was finished
          brk = indented || endsSentence(prev.text);
        }
        const line = { text: l.text, brk: brk, big: big, pg: pageIndex };
        marked.push(line);
        prev = line;
      });
    });
    return joinLines(marked);
  }

  // Pages read by the AI (ocr/vision-lib.mjs): each page is { blocks: [{ kind: heading|paragraph, text }], continuesPrev, continuesNext, failed }.
  // Headings become big lines; a paragraph cut by a page break is joined. Pages that could not be read leave a note to fix by hand.
  function parasFromVision(pages) {
    const paras = [];
    const failed = [];
    let open = false;                                        // the last paragraph carries on at the top of the next page
    pages.forEach((page, i) => {
      if (page.failed) { paras.push({ t: '[Page ' + (i + 1) + ' could not be read. Type it in here.]', big: false }); failed.push(i + 1); open = false; return; }
      const blocks = (page.blocks || []).map(b => ({ kind: b.kind, t: String(b.text || '').replace(/\s+/g, ' ').trim() })).filter(b => b.t);
      blocks.forEach((b, k) => {
        if (b.kind === 'heading') { paras.push({ t: b.t, big: true }); open = false; return; }
        const last = paras[paras.length - 1];
        if (k === 0 && open && page.continuesPrev && last && !last.big) {
          last.t = /[A-Za-z]-$/.test(last.t) && /^[a-z]/.test(b.t) ? last.t.slice(0, -1) + b.t : last.t + ' ' + b.t;
        } else paras.push({ t: b.t, big: false });
        open = k === blocks.length - 1 && !!page.continuesNext;
      });
    });
    paras.failed = failed;
    return paras;
  }

  function joinLines(marked) {
    const paras = [];
    let cur = null;
    marked.forEach(l => {
      if (cur && !l.brk) {
        if (/[A-Za-z]-$/.test(cur.t) && /^[a-z]/.test(l.text)) cur.t = cur.t.slice(0, -1) + l.text;
        else cur.t += ' ' + l.text;
      } else {
        if (cur) paras.push(cur);
        cur = { t: l.text, big: l.big, pg: l.pg };
      }
    });
    if (cur) paras.push(cur);
    return paras;
  }

  /* ---------- plain text ---------- */

  // Project Gutenberg files wrap the book in licence text. Keep only the book.
  function stripGutenberg(src) {
    const start = /\*\*\*\s*START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^\n]*\n/i.exec(src);
    let s = start ? src.slice(start.index + start[0].length) : src;
    const end = /\*\*\*\s*END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK/i.exec(s);
    if (end) s = s.slice(0, end.index);
    return s;
  }

  function paragraphsFromText(src) {
    const s = stripGutenberg(String(src == null ? '' : src)).replace(/\r\n?/g, '\n').replace(/­/g, '');
    const lines = s.split('\n').map(l => l.trim()).filter(Boolean);
    const blocks = s.split(/\n[ \t]*\n+/).map(b => b.trim()).filter(Boolean);
    if (blocks.length >= Math.max(3, lines.length / 15)) {
      // Blank lines between paragraphs: lines inside a block are one wrapped paragraph.
      return blocks.map(b => joinLines(b.split('\n').map(l => l.trim()).filter(Boolean).map((t, i) => ({ text: t, brk: i === 0, big: false })))[0]);
    }
    // No blank lines: a short line that ends a sentence ends the paragraph.
    const lens = lines.map(l => l.length).sort((a, b) => a - b);
    const longest = lens.length ? lens[Math.floor(lens.length * 0.9)] : 0;
    return joinLines(lines.map((t, i) => ({ text: t, brk: i === 0 || (endsSentence(lines[i - 1]) && lines[i - 1].length < longest * 0.65), big: false })));
  }

  /* ---------- chapters ---------- */

  const NW = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)';
  const LABELLED = new RegExp('^(chapter|part|book|section)\\s+(\\d{1,3}|[ivxlc]{1,7}|' + NW + '(?:[\\s-]+' + NW + ')*)(?![a-z])\\s*[:.\\-–—)]?\\s*(.*)$', 'i');
  const SPECIAL = /^(prologue|epilogue|preface|prelude|interlude|afterword|foreword|introduction)\b[\s:.\-–—]*(.*)$/i;
  const MATTER = /^(contents|table of contents|acknowledg(?:e)?ments?|about the author|copyright|also by\b.*|dedication|title page|praise for\b.*)$/i;
  const BARE = /^(\d{1,3}|[IVXLC]{1,6})\.?$/;

  const ROMAN = { I: 1, V: 5, X: 10, L: 50, C: 100 };
  const numberOf = s => {
    if (/^\d+$/.test(s)) return Number(s);
    let n = 0;
    for (let i = 0; i < s.length; i++) { const v = ROMAN[s[i]], next = ROMAN[s[i + 1]] || 0; n += v < next ? -v : v; }
    return n;
  };

  function editDistance(a, b) {
    const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      let diag = prev[0];
      prev[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const keep = prev[j];
        prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
        diag = keep;
      }
    }
    return prev[b.length];
  }

  // "ONE" and "one" both read "One"; roman numerals and digits stay as they are.
  function numberLabel(n) {
    return /^[ivxlc]+$/i.test(n) ? n.toUpperCase() : /^\d+$/.test(n) ? n : n.toLowerCase().replace(/(^|[\s-])([a-z])/g, (x, p, c) => p + c.toUpperCase());
  }

  // Scanned books come out with small reading mistakes: "Chaptcr 3", "CHAPTER Il", "| Chapter l2". Put the heading words right
  // before looking for chapters. (Only the first two words are touched, and only when they are close to what a heading looks like.)
  function fixHeading(t) {
    const line = t.replace(/^[^A-Za-z0-9]+/, '').replace(/\s+/g, ' ').trim();
    const glued = /^(chapter|part|book)([0-9]{1,3}|[ivxlIl|!]{1,6})$/i.exec(line);
    const parts = (glued ? glued[1] + ' ' + glued[2] : line).split(' ');
    const first = parts[0].replace(/[^A-Za-z]/g, '').toLowerCase();
    if (parts.length > 1 && first.length >= 5 && first !== 'chapter' && editDistance(first, 'chapter') <= 2 && /^[A-Za-z]+$/.test(parts[0])) parts[0] = 'Chapter';
    if (parts.length > 1 && /^(chapter|part|book|section)$/i.test(parts[0])) {
      const m = /^([0-9OolI|!]{1,3})([.:)]*)$/.exec(parts[1]);
      if (m && /[0-9]/.test(m[1])) parts[1] = m[1].replace(/[Oo]/g, '0').replace(/[lI|!]/g, '1') + m[2];
      else if (m && /^[Il|!]{1,3}$/.test(m[1])) parts[1] = m[1].replace(/[l|!]/g, 'I') + m[2];     // "Il" is II
    }
    return parts.join(' ');
  }

  // A heading number as OCR may have mangled it: "l", "Il", "I2", "1O". Returns the number, or 0 if it is not a number.
  function bareNumber(t) {
    const line = t.trim().replace(/\.$/, '');
    if (/^\d{1,3}$/.test(line)) return Number(line);
    if (/^[0-9OolI|!]{1,3}$/.test(line) && /[0-9]/.test(line)) return Number(line.replace(/[Oo]/g, '0').replace(/[lI|!]/g, '1'));
    if (/^[IVXLC]{1,6}$/.test(line)) return numberOf(line);
    if (/^[Il|!]{1,3}$/.test(line)) return line.length;               // "ll" is II
    return 0;
  }

  // A line of stray marks and single letters is a smudge read as text, not a title.
  function looksLikeTitle(t) {
    const line = String(t || '').trim();
    if (!line) return false;
    const letters = (line.match(/[A-Za-z]/g) || []).length;
    if (letters < 3 || letters < line.replace(/\s/g, '').length * 0.85) return false;
    if (/(^|\s)[^A-Za-z0-9\s]+(\s|$)/.test(line)) return false;
    const SMALL = /^(a|i|an|as|at|be|by|do|go|he|if|in|is|it|me|my|no|of|on|or|so|to|up|us|we|oh)$/i;
    const ws = line.split(/\s+/).map(w => w.replace(/[^A-Za-z]/g, '')).filter(Boolean);
    return ws.some(w => w.length >= 3) && ws.every(w => w.length >= 3 || SMALL.test(w));
  }

  // A short line right after "Chapter 3" is usually its title ("The Boy Who Lived"), not story text.
  function titleAfter(paras, i) {
    const next = paras[i + 1];
    if (!next || next.t.length > 80) return '';
    if (!looksLikeTitle(next.t)) return '';
    const n = words(next.t);
    if (next.big ? n <= 12 : (n <= 8 && !/[.!?,;:"“‘'—-]$/.test(next.t) && !/^["“‘']/.test(next.t))) return next.t;
    return '';
  }

  // paras: [{ t, big }] -> { found, chapters: [{ title, include, paras: [string] }] }
  // marker (optional): what the teacher says every chapter heading starts with, for books where the automatic search misses them.
  function detectChapters(paras, marker) {
    const hits = { chapter: [], divider: [], bare: [], special: [], matter: [], marked: [] };
    const wanted = String(marker || '').trim().toLowerCase();
    const counted = {};
    paras.forEach((p, i) => {
      const raw = p.t.trim();
      if (!raw || raw.length > 100) return;
      const t = fixHeading(raw);
      if (wanted) {
        const plain = raw.replace(/^[^A-Za-z0-9*#=~-]+/, '').toLowerCase();
        const lead = plain.slice(0, wanted.length);
        if (plain.startsWith(wanted) || (wanted.length >= 5 && /^[a-z]+$/.test(wanted) && editDistance(lead, wanted) <= 1)) {
          hits.marked.push({ i: i, label: cap(raw.replace(/^[^A-Za-z0-9*#=~-]+/, '')), rest: '' });
          return;
        }
      }
      let m = LABELLED.exec(t);
      // A divider whose number was not read ("PART" alone) takes the next number in order.
      const lone = !m && /^(chapter|part|book)$/i.exec(t.replace(/[^A-Za-z]/g, ''));
      if (lone) {
        const w = lone[1].toLowerCase();
        counted[w] = (counted[w] || 0) + 1;
        (w === 'chapter' ? hits.chapter : hits.divider).push({ i: i, label: cap(w) + ' ' + counted[w], rest: '' });
        return;
      }
      if (m) counted[m[1].toLowerCase()] = (counted[m[1].toLowerCase()] || 0) + 1;
      if (m) { (/^chapter$/i.test(m[1]) ? hits.chapter : hits.divider).push({ i: i, label: cap(m[1].toLowerCase()) + ' ' + numberLabel(m[2]), rest: m[3].replace(/[\s.·…]+\d+$/, '').trim() }); return; }
      m = SPECIAL.exec(t);
      if (m) { hits.special.push({ i: i, label: cap(m[1].toLowerCase()), rest: m[2].replace(/[\s.·…]+\d+$/, '').trim() }); return; }
      if (MATTER.test(t)) { hits.matter.push({ i: i, label: cap(t), rest: '' }); return; }
      const bare = bareNumber(raw);
      if (bare) hits.bare.push({ i: i, label: 'Chapter ' + bare, rest: '', n: bare });
    });

    // the teacher's marker adds to what is found by itself (a heading with a mangled first letter still counts)
    let main = wanted ? hits.marked.concat(hits.chapter.filter(c => !hits.marked.some(m => m.i === c.i))).sort((x, y) => x.i - y.i) : hits.chapter;
    let dividers = wanted ? [] : hits.divider;
    if (!wanted && !main.length && hits.divider.length >= 2) { main = hits.divider; dividers = []; }
    if (!wanted && !main.length && hits.bare.length >= 3) {
      let up = 0;
      for (let k = 1; k < hits.bare.length; k++) if (hits.bare[k].n > hits.bare[k - 1].n) up++;
      if (up / (hits.bare.length - 1) >= 0.7) main = hits.bare;
    }
    // No headings with words in them: a few short lines set in bigger type than the story are probably chapter titles.
    if (!wanted && !main.length) {
      const big = paras.map((p, i) => ({ i: i, p: p })).filter(x => x.p.big && x.p.t.trim().length <= 70 && words(x.p.t) <= 10 && !MATTER.test(x.p.t.trim()));
      const seen = {};
      const distinct = big.filter(x => { const k = x.p.t.trim().toLowerCase(); return seen[k] ? false : (seen[k] = true); });
      if (distinct.length >= 2 && distinct.length === big.length) main = distinct.map(x => ({ i: x.i, label: cap(x.p.t.trim()), rest: '' }));
    }
    let heads = main.slice();
    if (heads.length || hits.special.length >= 2) heads = heads.concat(hits.special);
    if (heads.length) heads = heads.concat(hits.matter);
    if (!heads.length) {
      const all = paras.map(p => p.t);
      return { found: false, chapters: all.length ? [{ title: 'Chapter 1', include: true, paras: all }] : [] };
    }
    heads.sort((a, b) => a.i - b.i);

    // The line after a heading may be its title. Part and book dividers are not story text, so they are skipped.
    const skip = {};
    dividers.forEach(d => { skip[d.i] = true; });
    // Some books print a place or title in capitals just above "PART I". It belongs to the part, not to the end of the one before.
    heads.forEach((h, k) => {
      const before = paras[h.i - 1];
      if (h.rest || !/^(Part|Book|Chapter) /.test(h.label) || !before || (k && heads[k - 1].i >= h.i - 1) || skip[h.i - 1]) return;
      const t = before.t.trim();
      if (t.length < 4 || t.length > 60 || t !== t.toUpperCase() || !/[A-Z]{3}/.test(t) || /[.!?]$/.test(t) || bareNumber(t) || MATTER.test(t)) return;
      h.rest = t.toLowerCase().replace(/(^|[\s-])([a-z])/g, (x, p, c) => p + c.toUpperCase());
      h.pre = true;
    });
    heads.forEach(h => {
      h.start = h.i + 1;
      if (!h.rest && (h.label.indexOf('Chapter') === 0 || SPECIAL.test(h.label) || (/^(Part|Book) /.test(h.label) && paras[h.i + 1] && paras[h.i + 1].big))) {
        const title = titleAfter(paras, h.i);
        if (title && !heads.some(o => o.i === h.i + 1) && !skip[h.i + 1]) { h.rest = title; h.start = h.i + 2; }
      }
      if (h.rest && !looksLikeTitle(h.rest)) h.rest = '';
      h.title = h.rest ? h.label + ': ' + h.rest : h.label;
    });
    heads.forEach((h, k) => {
      const stop = k + 1 < heads.length ? heads[k + 1].i - (heads[k + 1].pre ? 1 : 0) : paras.length;
      h.paras = [];
      for (let j = h.start; j < stop; j++) if (!skip[j] && paras[j].t.trim()) h.paras.push(paras[j].t.trim());
      h.words = h.paras.reduce((n, t) => n + words(t), 0);
    });

    // A heading with next to nothing after it is a table of contents line. Its text goes with what came before.
    const kept = [];
    const lead = paras.slice(0, heads[0].i).map(p => p.t.trim()).filter(Boolean);
    heads.forEach((h, k) => {
      const last = k === heads.length - 1;
      if (h.words < 25 && !last && MATTER.test(h.label) === false) return;
      kept.push(h);
    });
    const chapters = [];
    const frontWords = lead.reduce((n, t) => n + words(t), 0);
    if (frontWords >= 20) chapters.push({ title: 'Front matter', include: false, paras: lead });
    kept.forEach(h => {
      if (h.paras.length) chapters.push({ title: h.title, include: !MATTER.test(h.label), paras: h.paras });
    });
    return { found: true, chapters: chapters };
  }

  // Chapters from breaks found by the AI (or anyone): breaks = [{ start, body, title, story }] where start is the first paragraph of the
  // heading block and body the first paragraph of story text. Paragraphs from start up to body are the heading and are not kept.
  function chaptersFromBreaks(paras, breaks) {
    const list = [];
    (breaks || []).slice().sort((a, b) => a.start - b.start).forEach(b => {
      const before = list[list.length - 1];
      if (!Number.isInteger(b.start) || !Number.isInteger(b.body) || b.start < 0 || b.body < b.start || b.body >= paras.length) return;
      if (before && b.start <= before.body) return;                    // inside the last heading: the same break seen twice
      list.push({ start: b.start, body: b.body, title: String(b.title || '').trim() || 'Chapter ' + (list.length + 1), story: b.story !== false });
    });
    if (!list.length) return { found: false, chapters: paras.length ? [{ title: 'Chapter 1', include: true, paras: paras.map(p => p.t.trim()).filter(Boolean) }] : [] };
    const chapters = [];
    const lead = paras.slice(0, list[0].start).map(p => p.t.trim()).filter(Boolean);
    if (lead.reduce((n, t) => n + words(t), 0) >= 20) chapters.push({ title: 'Front matter', include: false, paras: lead });
    list.forEach((b, k) => {
      const stop = k + 1 < list.length ? list[k + 1].start : paras.length;
      const texts = paras.slice(b.body, stop).map(p => p.t.trim()).filter(Boolean);
      if (texts.length) chapters.push({ title: b.title, include: b.story, paras: texts });
    });
    return { found: chapters.length > 0, chapters: chapters };
  }

  /* ---------- the book's own contents list and layout (text PDFs) ---------- */

  // Some books print no chapter headings as text (they are pictures), but they have a contents list, a blank page before every Part,
  // and each chapter starts lower down its page (room for a title picture). Match the contents list against those marks.
  const SECTION_ENTRY = new RegExp('^(?:(?:part|book|section)\\s+(?:\\d{1,3}|[ivxlc]{1,7}|' + NW + ')\\b|prologue\\b|epilogue\\b|interlude\\b)', 'i');
  const BACK_ENTRY = /^(title page|half title|dedication|copyright|contents|table of contents|author['’]?s? note|acknowledg|about the author|also by|sneak peek|praise|glossary|bibliography|sources|resources|map|other books|a note)/i;

  // pages: [{ lines }] (running headers already stripped). Returns null when the book does not have this shape, else
  // { sections: [{ title, start, end, chapters: [{ title, start, end }] | null }], back: [{ start, end }], note }. Page numbers count from 0.
  function layoutBreaks(pages) {
    const n = pages.length;
    if (n < 20) return null;
    const wordsOn = p => p.lines.reduce((t, l) => t + words(l.text), 0);
    const pageWords = pages.map(wordsOn);
    const short = l => l.text.length <= 60 && !/[.!?,;:”"]$/.test(l.text.trim()) && words(l.text) <= 9;
    const tocLike = (p, strict) => p.lines.length >= (strict ? 8 : 3) && p.lines.filter(short).length >= p.lines.length * 0.85;
    // the contents list: a run of pages made of short title-like lines, near the front
    let from = -1;
    for (let i = 0; i < Math.min(n, 20); i++) if (tocLike(pages[i], true)) { from = i; break; }
    if (from < 0) return null;
    let to = from;
    while (to + 1 < n && to + 1 < 24 && tocLike(pages[to + 1], false)) to++;
    const entries = [];
    for (let i = from; i <= to; i++) pages[i].lines.forEach(l => { const t = l.text.replace(/[\s.·…]+\d+$/, '').trim(); if (t && !/^(contents|table of contents)$/i.test(t)) entries.push(t); });

    // the Parts, and the chapters listed under each
    const secAt = [];
    entries.forEach((t, i) => { if (SECTION_ENTRY.test(t)) secAt.push(i); });
    if (secAt.length < 2) return null;
    const backEntries = entries.filter((t, i) => i > secAt[secAt.length - 1] && BACK_ENTRY.test(t));
    const sections = secAt.map((at, k) => {
      const stop = k + 1 < secAt.length ? secAt[k + 1] : entries.length;
      const list = [];
      for (let i = at + 1; i < stop; i++) { if (k + 1 === secAt.length && BACK_ENTRY.test(entries[i])) break; list.push(entries[i]); }
      return { title: entries[at], listed: list };
    });

    // blank pages after the contents are the dividers: one for each Part, in order
    const blanks = [];
    for (let i = to + 1; i < n; i++) if (pageWords[i] === 0) blanks.push(i);
    if (blanks.length < sections.length) return null;
    const tops = pages.filter(p => p.lines.length > 10).map(p => p.lines[0].y).sort((a, b) => a - b);
    if (!tops.length) return null;
    const usual = tops[Math.floor(tops.length / 2)];
    const startsLow = i => pageWords[i] >= 5 && pages[i].lines[0].y < usual - 20;
    const dividers = blanks.slice(0, sections.length);
    const after = blanks[sections.length];                              // the next blank page: the end of the last Part
    sections.forEach((sec, k) => {
      sec.start = dividers[k] + 1;
      sec.end = (k + 1 < sections.length ? dividers[k + 1] : after === undefined ? n : after) - 1;
      sec.chapters = null;
      const starts = [];
      for (let i = sec.start; i <= sec.end; i++) if (i === sec.start || startsLow(i)) starts.push(i);
      let titles = null;
      if (sec.listed.length && starts.length === sec.listed.length) titles = sec.listed;
      // The last Part may run straight into the author's note, acknowledgements and so on, which also start low on their page.
      const extra = starts.length - sec.listed.length;
      if (!titles && k + 1 === sections.length && sec.listed.length && extra > 0 && extra <= backEntries.length) titles = sec.listed.concat(backEntries.slice(0, extra));
      if (titles) {
        const made = starts.map((p, c) => ({ title: titles[c], start: p, end: (c + 1 < starts.length ? starts[c + 1] : sec.end + 1) - 1 }));
        sec.chapters = made.slice(0, sec.listed.length);
        sec.tail = made.slice(sec.listed.length);
        if (sec.tail.length) { sec.end = sec.tail[0].start - 1; sec.chapters[sec.chapters.length - 1].end = sec.end; }
      }
    });
    const back = [];
    if (after !== undefined) {
      const rest = blanks.slice(sections.length);
      rest.forEach((b, k) => back.push({ start: b + 1, end: (k + 1 < rest.length ? rest[k + 1] : n) - 1 }));
    }
    const split = sections.filter(s => s.chapters).length;
    return { sections: sections, back: back, front: { end: dividers[0] - 1 }, note: 'The contents list names ' + sections.length + ' parts, and ' + sections.length + ' blank divider pages were found' + (split === sections.length ? '; every part\'s chapters match the contents list too.' : '; chapters could be matched for ' + split + ' of them.') };
  }

  // Passages from that layout. level 'parts': one passage per Part. level 'chapters': one per chapter (a Part whose chapters could not
  // be matched stays whole). paras must carry the page each came from (paragraphsFromPages does that).
  function chaptersFromLayout(paras, layout, level) {
    const take = (a, b) => paras.filter(p => p.pg >= a && p.pg <= b).map(p => p.t.trim()).filter(Boolean);
    const out = [];
    const lead = take(0, layout.front.end);
    if (lead.reduce((t, x) => t + words(x), 0) >= 20) out.push({ title: 'Front matter', include: false, paras: lead });
    layout.sections.forEach(sec => {
      if (level === 'chapters' && sec.chapters) sec.chapters.forEach(c => { const t = take(c.start, c.end); if (t.length) out.push({ title: sec.title + ' \u2013 ' + c.title, include: true, paras: t }); });
      else { const t = take(sec.start, sec.end); if (t.length) out.push({ title: sec.title, include: true, paras: t }); }
      (sec.tail || []).forEach(c => { const t = take(c.start, c.end); if (t.length) out.push({ title: c.title, include: false, paras: t }); });
    });
    layout.back.forEach((b, k) => { const t = take(b.start, b.end); if (t.length) out.push({ title: 'Back matter' + (layout.back.length > 1 ? ' ' + (k + 1) : ''), include: false, paras: t }); });
    return { found: out.some(c => c.include), chapters: out };
  }

  // One short line per paragraph for the AI to look at: "number|words|first words". Numbers count from 'from'.
  function outline(paras, from, to) {
    const out = [];
    for (let i = from; i < to; i++) out.push((i - from) + '|' + words(paras[i].t) + '|' + paras[i].t.replace(/\s+/g, ' ').trim().slice(0, 90));
    return out;
  }

  /* ---------- passages ---------- */

  const ABBREVIATION = /\b(?:Mr|Mrs|Ms|Dr|St|Mt|Jr|Sr|vs|etc|No|Capt|Col|Gen|Lt|Prof)\.\s*$/;

  function sentencesOf(p) {
    const parts = p.match(/[^.!?…]+(?:[.!?…]+["”’')\]]*|$)\s*/g) || [p];
    const out = [];
    parts.forEach(s => {
      if (out.length && ABBREVIATION.test(out[out.length - 1])) out[out.length - 1] += s;
      else out.push(s);
    });
    return out.map(s => s.trim()).filter(Boolean);
  }

  // A very long paragraph is cut at sentence ends. The pieces stay in one paragraph when they share a passage.
  function unitsOf(paras, target) {
    const units = [];
    paras.forEach(p => {
      const t = p.trim();
      if (!t) return;
      if (words(t) <= target * 1.6) { units.push({ t: t, cont: false }); return; }
      let cur = '';
      let first = true;
      sentencesOf(t).forEach(s => {
        if (cur && words(cur) + words(s) > target * 1.2) { units.push({ t: cur, cont: !first }); first = false; cur = ''; }
        cur += (cur ? ' ' : '') + s;
      });
      if (cur) units.push({ t: cur, cont: !first });
    });
    return units;
  }

  function splitPassages(paras, target) {
    // target 0 (or less) means keep each chapter whole
    if (!(Number(target) > 0)) { const all = paras.map(p => p.trim()).filter(Boolean); return all.length ? [all.join('\n\n')] : []; }
    target = Math.max(60, Number(target));
    const out = [];
    let cur = null;
    const put = u => { cur = cur ? { t: cur.t + (u.cont ? ' ' : '\n\n') + u.t, n: cur.n + words(u.t) } : { t: u.t, n: words(u.t) }; };
    unitsOf(paras, target).forEach(u => {
      const w = words(u.t);
      if (cur && cur.n + w > target * 1.4 && cur.n >= target * 0.5) { out.push(cur); cur = null; }
      put(u);
      if (cur.n >= target) { out.push(cur); cur = null; }
    });
    if (cur) out.push(cur);
    if (out.length > 1 && out[out.length - 1].n < target * 0.35 && out[out.length - 2].n + out[out.length - 1].n <= target * 1.6) {
      const tail = out.pop();
      out[out.length - 1] = { t: out[out.length - 1].t + '\n\n' + tail.t, n: out[out.length - 1].n + tail.n };
    }
    return out.map(p => p.t);
  }

  // One passage cut near its middle, at a paragraph end if it has one, else at a sentence end. null if it cannot be cut.
  function splitInHalf(text) {
    const cut = (pieces, glue) => {
      if (pieces.length < 2) return null;
      const total = pieces.reduce((n, p) => n + words(p), 0);
      let best = 1, bestDiff = Infinity, before = 0;
      for (let k = 1; k < pieces.length; k++) {
        before += words(pieces[k - 1]);
        const diff = Math.abs(before - (total - before));
        if (diff < bestDiff) { bestDiff = diff; best = k; }
      }
      return [pieces.slice(0, best).join(glue), pieces.slice(best).join(glue)];
    };
    return cut(text.split(/\n\n/), '\n\n') || cut(sentencesOf(text), ' ');
  }

  // options: { target: words per passage (0 = whole chapters), marker: what chapter headings start with (optional) }. A bare number is the target.
  function buildDraft(paras, options) {
    const o = typeof options === 'object' && options ? options : { target: options };
    const target = o.target === undefined ? 300 : Number(o.target);
    const found = o.layout && (o.method === 'parts' || o.method === 'chapters') ? chaptersFromLayout(paras, o.layout, o.method) : o.breaks && o.breaks.length ? chaptersFromBreaks(paras, o.breaks) : detectChapters(paras, o.marker);
    return {
      found: found.found,
      chapters: found.chapters.map(c => ({ title: c.title, include: c.include, passages: splitPassages(c.paras, target) })),
    };
  }

  const api = {
    words: words, linesFromItems: linesFromItems, stripRunning: stripRunning, paragraphsFromPages: paragraphsFromPages,
    parasFromVision: parasFromVision, chaptersFromBreaks: chaptersFromBreaks, layoutBreaks: layoutBreaks, chaptersFromLayout: chaptersFromLayout, outline: outline, paragraphsFromText: paragraphsFromText, stripGutenberg: stripGutenberg, detectChapters: detectChapters,
    splitPassages: splitPassages, splitInHalf: splitInHalf, buildDraft: buildDraft,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Ingest = api;
})(typeof window !== 'undefined' ? window : this);
