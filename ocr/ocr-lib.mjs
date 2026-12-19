// Reads a scanned PDF: draws each page as a picture, then recognises the letters on it.
// Gives back the same kind of lines the browser gets from a text PDF, so pb_public/ingest.js can build chapters from them.
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import { createWorker } from 'tesseract.js';
import { cleanPage } from './preprocess.mjs';

const require = createRequire(import.meta.url);
const eng = require('@tesseract.js-data/eng');            // the English model comes with the package: nothing is downloaded

const DPI = Number(process.env.OCR_DPI) || 300;           // how sharply pages are drawn for reading
const CLEAN = process.env.OCR_CLEAN !== '0';              // straighten and clean the picture first
const MIN_WORD = Number(process.env.OCR_WORD_CONF || 45); // words the reader is less sure of than this are dropped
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
        factory.destroy(target);
        page.cleanup();
        const { data: recognised } = await worker.recognize(png, {}, { blocks: true });
        result[n - 1] = { lines: linesFromBlocks(recognised.blocks, height) };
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
