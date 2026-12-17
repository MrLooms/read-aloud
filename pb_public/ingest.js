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
    pages.forEach(p => {
      const L = p.lines;
      if (!L.length) return;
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
        else if (big || prev.big) brk = true;
        else if (before) {
          brk = (gap > 0 && before.y - l.y > gap * 1.45) ||
            (indented && endsSentence(before.text)) ||
            (before.end < left + (maxEnd - left) * 0.7 && endsSentence(before.text));
        } else {
          // the first line of a new page continues the paragraph unless the last one was finished
          brk = indented || endsSentence(prev.text);
        }
        const line = { text: l.text, brk: brk, big: big };
        marked.push(line);
        prev = line;
      });
    });
    return joinLines(marked);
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
        cur = { t: l.text, big: l.big };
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

  // A short line right after "Chapter 3" is usually its title ("The Boy Who Lived"), not story text.
  function titleAfter(paras, i) {
    const next = paras[i + 1];
    if (!next || next.t.length > 80) return '';
    const n = words(next.t);
    if (next.big ? n <= 12 : (n <= 8 && !/[.!?,;:"“‘'—-]$/.test(next.t) && !/^["“‘']/.test(next.t))) return next.t;
    return '';
  }

  // paras: [{ t, big }] -> { found, chapters: [{ title, include, paras: [string] }] }
  function detectChapters(paras) {
    const hits = { chapter: [], divider: [], bare: [], special: [], matter: [] };
    paras.forEach((p, i) => {
      const t = p.t.trim();
      if (!t || t.length > 100) return;
      let m = LABELLED.exec(t);
      if (m) { (/^chapter$/i.test(m[1]) ? hits.chapter : hits.divider).push({ i: i, label: cap(m[1].toLowerCase()) + ' ' + m[2].replace(/^[a-z]/, c => c.toUpperCase()), rest: m[3].replace(/[\s.·…]+\d+$/, '').trim() }); return; }
      m = SPECIAL.exec(t);
      if (m) { hits.special.push({ i: i, label: cap(m[1].toLowerCase()), rest: m[2].replace(/[\s.·…]+\d+$/, '').trim() }); return; }
      if (MATTER.test(t)) { hits.matter.push({ i: i, label: cap(t), rest: '' }); return; }
      m = BARE.exec(t);
      if (m) hits.bare.push({ i: i, label: 'Chapter ' + numberOf(m[1]), rest: '', n: numberOf(m[1]) });
    });

    let main = hits.chapter;
    let dividers = hits.divider;
    if (!main.length && hits.divider.length >= 2) { main = hits.divider; dividers = []; }
    if (!main.length && hits.bare.length >= 3) {
      let up = 0;
      for (let k = 1; k < hits.bare.length; k++) if (hits.bare[k].n > hits.bare[k - 1].n) up++;
      if (up / (hits.bare.length - 1) >= 0.7) main = hits.bare;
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
    heads.forEach(h => {
      h.start = h.i + 1;
      if (!h.rest && (h.label.indexOf('Chapter') === 0 || SPECIAL.test(h.label))) {
        const title = titleAfter(paras, h.i);
        if (title && !heads.some(o => o.i === h.i + 1) && !skip[h.i + 1]) { h.rest = title; h.start = h.i + 2; }
      }
      h.title = h.rest ? h.label + ': ' + h.rest : h.label;
    });
    heads.forEach((h, k) => {
      const stop = k + 1 < heads.length ? heads[k + 1].i : paras.length;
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
    target = Math.max(60, Number(target) || 300);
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

  function buildDraft(paras, target) {
    const found = detectChapters(paras);
    return {
      found: found.found,
      chapters: found.chapters.map(c => ({ title: c.title, include: c.include, passages: splitPassages(c.paras, target) })),
    };
  }

  const api = {
    words: words, linesFromItems: linesFromItems, stripRunning: stripRunning, paragraphsFromPages: paragraphsFromPages,
    paragraphsFromText: paragraphsFromText, stripGutenberg: stripGutenberg, detectChapters: detectChapters,
    splitPassages: splitPassages, splitInHalf: splitInHalf, buildDraft: buildDraft,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Ingest = api;
})(typeof window !== 'undefined' ? window : this);
