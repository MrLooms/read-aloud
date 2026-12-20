// Reads a scanned PDF: draws each page as a picture, then recognises the letters on it.
// Gives back the same kind of lines the browser gets from a text PDF, so pb_public/ingest.js can build chapters from them.
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import { createWorker } from 'tesseract.js';
import { cleanPage, lightTextPictures } from './preprocess.mjs';

const require = createRequire(import.meta.url);
const eng = require('@tesseract.js-data/eng');            // the English model comes with the package: nothing is downloaded

const DPI = Number(process.env.OCR_DPI) || 300;           // how sharply pages are drawn for reading
const CLEAN = process.env.OCR_CLEAN !== '0';              // straighten and clean the picture first
const MIN_WORD = Number(process.env.OCR_WORD_CONF || 45); // words the reader is less sure of than this are dropped
const RESCUE = process.env.OCR_RESCUE !== '0';             // look again at pages with almost no text (divider pages)
const MAX_SIDE = 3600;                                    // never draw a page bigger than this many pixels
export const MAX_PAGES = 1500;

let pdfjsPromise = null;
const loadPdfjs = () => (pdfjsPromise = pdfjsPromise || import('pdfjs-dist/legacy/build/pdf.mjs'));

// tesseract.js (version 6) gives blocks > paragraphs > lines > words.
export function linesFromBlocks(blocks, pageHeight) {
  const heights = [];
  (blocks || []).forEach(b => (b.paragraphs || []).forEach(p => (p.lines || []).forEach(l => (l.words || []).forEach(w => { if (w.bbox) heights.push(w.bbox.y1 - w.bbox.y0); }))));
  heights.sort((a, b) => a - b);
  const usual = heights.length ? heights[Math.floor(heights.length / 2)] : 0;
  const out = [];
  (blocks || []).forEach(block => (block.paragraphs || []).forEach(para => (para.lines || []).forEach(line => {
    if (!line.bbox) return;
    // words the reader is unsure about are usually specks and shadows, not print (but a big heading word is kept)
    const words = (line.words || []).filter(w => w.bbox && String(w.text || '').trim() && ((w.confidence || 0) >= MIN_WORD || w.bbox.y1 - w.bbox.y0 >= usual * 1.3));
    const text = (line.words && line.words.length ? words.map(w => w.text.trim()).join(' ') : String(line.text || '')).replace(/\s+/g, ' ').trim();
    if (!text || !/[A-Za-z0-9]/.test(text)) return;
    const confidence = words.length ? words.reduce((n, w) => n + (w.confidence || 0), 0) / words.length : line.confidence || 0;
    if (confidence < 40 && text.length < 6) return;
    const box = words.length ? { x0: Math.min.apply(null, words.map(w => w.bbox.x0)), x1: Math.max.apply(null, words.map(w => w.bbox.x1)) } : { x0: line.bbox.x0, x1: line.bbox.x1 };
    const size = words.length ? Math.max.apply(null, words.map(w => w.bbox.y1 - w.bbox.y0)) : line.bbox.y1 - line.bbox.y0;
    out.push({ text: text, x: box.x0, end: box.x1, y: pageHeight - line.bbox.y1, size: size });
  })));
  out.sort((a, b) => b.y - a.y);
  return out;
}

const wordCount = lines => lines.reduce((n, l) => n + (l.text.match(/\S+/g) || []).length, 0);
// Almost no text, or no line long enough to be a line of story: a title, divider or picture page.
const isPicturePage = lines => wordCount(lines) < 15 || !lines.some(l => l.text.length >= 25);
const tidyEdges = l => Object.assign({}, l, { text: l.text.replace(/^[^A-Za-z0-9|]+/, '').replace(/[^A-Za-z0-9|.!?]+$/, '') });
const decent = l => {
  const letters = (l.text.match(/[A-Za-z0-9]/g) || []).length;
  return letters >= 3 && letters >= l.text.replace(/\s/g, '').length * 0.7 && (/[A-Za-z]{3,}/.test(l.text) || /^(part|chapter|book|section)\s+\S+/i.test(l.text));
};
const squash = t => t.toLowerCase().replace(/[^a-z0-9]/g, '');

// A page with almost no text is often a divider ("PART I" on a picture). Look again, at the light marks only, and add any
// readable lines the first pass missed. Lines of stray marks are left out.
async function rescueSparsePage(worker, canvas, lines, height) {
  const known = lines.map(l => squash(l.text));
  const usual = lines.length ? Math.max.apply(null, lines.map(l => l.size)) : 0;
  const extra = [];
  try {
    await worker.setParameters({ tessedit_pageseg_mode: '11' });
    for (const picture of lightTextPictures(canvas)) {
      const { data } = await worker.recognize(picture.toBuffer('image/png'), {}, { blocks: true });
      linesFromBlocks(data.blocks, height).forEach(l => {
        l = Object.assign({}, l, { text: l.text.replace(/^[^A-Za-z0-9|]+/, '').replace(/[^A-Za-z0-9|.!?]+$/, '') });
        const letters = (l.text.match(/[A-Za-z0-9]/g) || []).length;
        const heading = /^(part|chapter|book|section)\s+\S+/i.test(l.text);
        if (letters < 3 || letters < l.text.replace(/\s/g, '').length * 0.7) return;
        if (!heading && !/[A-Za-z]{3,}/.test(l.text)) return;
        const key = squash(l.text);
        if (!key || known.some(k => k.indexOf(key) >= 0 || key.indexOf(k) >= 0 && k.length >= 4) || extra.some(e => squash(e.text) === key)) return;
        extra.push(Object.assign({}, l, { size: Math.max(l.size, usual) }));
      });
    }
  } finally {
    await worker.setParameters({ tessedit_pageseg_mode: '3' });
  }
  // Several readings of one "PART III" give "PART", "PARTI", "PART III": keep the one that looks most like a full heading.
  const HEAD = /^(part|chapter|book|section)\s*([0-9]{1,3}|[ivxlc|!]{1,6}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)$/i;
  const isHeading = l => /^(part|chapter|book|section)\b/i.test(l.text);
  const score = l => (HEAD.test(l.text) ? 100 : 0) + squash(l.text).length;
  const best = extra.filter(isHeading).sort((a, b) => score(b) - score(a))[0];
  const hasHeading = lines.some(isHeading);
  return extra.filter(l => !isHeading(l)).concat(best && !hasHeading ? [best] : []);
}

// onProgress({ done, pages }) after every page. isCancelled() is checked between pages.
export async function ocrPdf(file, options) {
  const opts = Object.assign({ onProgress: () => {}, isCancelled: () => false, workers: 0 }, options || {});
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(fs.readFileSync(file));
  if (String.fromCharCode.apply(null, data.subarray(0, 5)) !== '%PDF-') throw new Error('That file is not a PDF.');
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: data, useSystemFonts: false, isEvalSupported: false, verbosity: 0 }).promise;
  } catch (e) {
    throw new Error(e && e.name === 'PasswordException' ? 'This PDF is locked with a password, so it cannot be read.' : 'That file could not be read as a PDF.');
  }
  const pages = doc.numPages;
  if (pages > MAX_PAGES) throw new Error('That PDF has ' + pages + ' pages. The most that can be read is ' + MAX_PAGES + '.');

  const count = opts.workers || Math.max(1, Math.min(6, os.cpus().length - 2));
  const workers = await Promise.all(Array.from({ length: Math.min(count, pages) }, () => createWorker('eng', 1, { langPath: eng.langPath, gzip: eng.gzip, cacheMethod: 'none' })));
  const result = new Array(pages);
  let next = 1, done = 0, failure = null;
  const lane = async (worker) => {
    while (!failure && !opts.isCancelled()) {
      const n = next++;
      if (n > pages) return;
      try {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(DPI / 72, MAX_SIDE / Math.max(base.width, base.height));
        const viewport = page.getViewport({ scale: scale });
        const factory = doc.canvasFactory;
        const target = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await page.render({ canvasContext: target.context, viewport: viewport }).promise;
        const cleaned = CLEAN ? cleanPage(target.canvas, scale) : { canvas: target.canvas };
        const png = cleaned.canvas.toBuffer('image/png');
        const height = Math.ceil(viewport.height);
        const { data: recognised } = await worker.recognize(png, {}, { blocks: true });
        let lines = linesFromBlocks(recognised.blocks, height);
        if (RESCUE && isPicturePage(lines)) {
          lines = lines.map(tidyEdges).filter(decent);                         // a picture page makes specks that look like words
          lines = lines.concat(await rescueSparsePage(worker, target.canvas, lines, height)).sort((a, b) => b.y - a.y);
        }
        result[n - 1] = { lines: lines };
        factory.destroy(target);
        page.cleanup();
      } catch (e) {
        failure = e;
        return;
      }
      done++;
      opts.onProgress({ done: done, pages: pages });
    }
  };
  try {
    await Promise.all(workers.map(lane));
  } finally {
    await Promise.all(workers.map(w => w.terminate().catch(() => {})));
    try { await doc.destroy(); } catch (e) { /* finished anyway */ }
  }
  if (opts.isCancelled()) throw new Error('Cancelled.');
  if (failure) throw new Error('A page could not be read: ' + (failure.message || failure));
  return { pages: result };
}
