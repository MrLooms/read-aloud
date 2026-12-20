// Reads a scanned PDF with an AI that can see: each page is drawn as a picture and sent to the Claude API, which returns the page's
// headings and paragraphs. This copes with things plain letter reading cannot (a "PART I" in white letters on a textured picture, faint
// commas, odd fonts). The key and model come from PocketBase with each job; nothing is stored here.
// Gives back { mode: 'vision', pages: [{ blocks: [{ kind, text }], continuesPrev, continuesNext, failed }], usage }.
import fs from 'node:fs';

const LONG_EDGE = Number(process.env.VISION_EDGE) || 2000;      // pixels on the long side of each page picture
const PARALLEL = Number(process.env.VISION_PARALLEL) || 4;      // pages being read at once
const TRIES = 4;
export const MAX_PAGES = 1500;

let pdfjsPromise = null;
const loadPdfjs = () => (pdfjsPromise = pdfjsPromise || import('pdfjs-dist/legacy/build/pdf.mjs'));

const SYSTEM = [
  'You transcribe one page of a scanned novel exactly as it is printed. Return JSON with the blocks of the page in reading order.',
  'Use kind "heading" for chapter, part and book headings and numbers ("Chapter 3", "PART I", "Part One"), a chapter title, and any place, date or subtitle line printed with a heading. This includes divider pages where the words are on a picture or a coloured band, even white letters on grey. Use kind "paragraph" for everything else: one block per printed paragraph (a new paragraph starts with an indent or a gap; ordinary line ends inside a paragraph are not breaks, so join those lines; join a word hyphenated across two lines).',
  'Leave out running headers and footers (the book title or chapter name repeated at the top or bottom of pages), page numbers, pictures and decorations.',
  'Copy the words exactly as printed. Do not correct, modernise, summarise, translate or add anything. Keep the printed spelling, punctuation, quotation marks, apostrophes, dashes and italics-free plain text.',
  'Set continues_previous to true only if the first block carries on a paragraph that began on the page before (it starts mid-sentence). Set continues_next to true only if the last paragraph is cut off at the bottom of the page. Otherwise false.',
  'A blank page or a page with only a picture gives an empty blocks list.',
].join(' ');

const SCHEMA = {
  type: 'object',
  properties: {
    blocks: { type: 'array', items: { type: 'object', properties: { kind: { type: 'string', enum: ['heading', 'paragraph'] }, text: { type: 'string' } }, required: ['kind', 'text'], additionalProperties: false } },
    continues_previous: { type: 'boolean' },
    continues_next: { type: 'boolean' },
  },
  required: ['blocks', 'continues_previous', 'continues_next'],
  additionalProperties: false,
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const fatal = (message) => Object.assign(new Error(message), { fatal: true });

// One page picture to the API. Returns { page, usage } or throws. A fatal error stops the whole book (wrong key, no credit).
async function readPage(jpeg, n, total, vision) {
  const body = JSON.stringify({
    model: vision.model,
    max_tokens: 12000,
    thinking: { type: 'disabled' },
    system: SYSTEM,
    messages: [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpeg.toString('base64') } },
      { type: 'text', text: 'Page ' + n + ' of ' + total + '. Transcribe it.' },
    ] }],
    output_config: { format: { type: 'json_schema', schema: SCHEMA } },
  });
  let last = '';
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    let res = null;
    try {
      res = await fetch(vision.url + '/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': vision.key, 'anthropic-version': '2026-10-21', 'content-type': 'application/json' },
        body: body,
        signal: AbortSignal.timeout(180000),
      });
    } catch (e) {
      last = 'the AI service could not be reached';
    }
    if (res) {
      if (res.status === 401 || res.status === 403) throw fatal('The AI key was not accepted. Ask whoever runs the server to check ai-key.txt.');
      if (res.status === 400) {
        const text = await res.text().catch(() => '');
        throw fatal('The AI service refused the request' + (/credit|balance|billing/i.test(text) ? ' (the account may be out of credit)' : '') + '.');
      }
      if (res.status === 200) {
        const json = await res.json().catch(() => null);
        const block = json && Array.isArray(json.content) ? json.content.filter(c => c && c.type === 'text')[0] : null;
        if (json && json.stop_reason === 'end_turn' && block) {
          try {
            const page = JSON.parse(block.text);
            if (page && Array.isArray(page.blocks)) return { page: page, usage: json.usage || {} };
          } catch (e) { /* try again */ }
        }
        last = json && json.stop_reason === 'refusal' ? 'the AI declined this page' : 'the AI gave an answer that could not be used';
      } else {
        last = 'the AI service gave an error (' + res.status + ')';
      }
    }
    if (attempt < TRIES) await sleep((Number(process.env.VISION_BACKOFF_MS) || 2000) * attempt * attempt);
  }
  throw new Error(last || 'page failed');
}

// onProgress({ done, pages }) after every page. isCancelled() is checked between pages.
export async function visionPdf(file, options) {
  const opts = Object.assign({ onProgress: () => {}, isCancelled: () => false }, options || {});
  const vision = opts.vision;
  if (!vision || !vision.key || !vision.url || !vision.model) throw new Error('AI reading is not set up on this server.');
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(fs.readFileSync(file));
  if (String.fromCharCode.apply(null, data.subarray(0, 5)) !== '%PDF-') throw new Error('That file is not a PDF.');
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: data, useSystemFonts: false, isEvalSupported: false, verbosity: 0 }).promise;
  } catch (e) {
    throw new Error(e && e.name === 'PasswordException' ? 'This PDF is locked with a password, so it cannot be read.' : 'That file could not be read as a PDF.');
  }
  const total = doc.numPages;
  if (total > MAX_PAGES) throw new Error('That PDF has ' + total + ' pages. The most that can be read is ' + MAX_PAGES + '.');

  const pages = new Array(total);
  const usage = { input: 0, output: 0, failed: 0 };
  let next = 1, done = 0, stop = null;
  const lane = async () => {
    while (!stop && !opts.isCancelled()) {
      const n = next++;
      if (n > total) return;
      let jpeg;
      try {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: LONG_EDGE / Math.max(base.width, base.height) });
        const factory = doc.canvasFactory;
        const target = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
        const c = target.context;
        c.fillStyle = '#ffffff'; c.fillRect(0, 0, target.canvas.width, target.canvas.height);
        await page.render({ canvasContext: c, viewport: viewport }).promise;
        jpeg = target.canvas.toBuffer('image/jpeg', 85);
        factory.destroy(target);
        page.cleanup();
      } catch (e) {
        pages[n - 1] = { blocks: [], continuesPrev: false, continuesNext: false, failed: true };
        usage.failed++; done++; opts.onProgress({ done: done, pages: total });
        continue;
      }
      try {
        const got = await readPage(jpeg, n, total, vision);
        pages[n - 1] = { blocks: got.page.blocks.map(b => ({ kind: b.kind === 'heading' ? 'heading' : 'paragraph', text: String(b.text || '') })), continuesPrev: !!got.page.continues_previous, continuesNext: !!got.page.continues_next };
        usage.input += got.usage.input_tokens || 0;
        usage.output += got.usage.output_tokens || 0;
      } catch (e) {
        if (e && e.fatal) { stop = e; return; }
        pages[n - 1] = { blocks: [], continuesPrev: false, continuesNext: false, failed: true };
        usage.failed++;
      }
      done++;
      opts.onProgress({ done: done, pages: total });
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(PARALLEL, total) }, lane));
  } finally {
    try { await doc.destroy(); } catch (e) { /* finished anyway */ }
  }
  if (opts.isCancelled()) throw new Error('Cancelled.');
  if (stop) throw new Error(stop.message);
  if (usage.failed > total / 2) throw new Error('The AI could not read most of the pages. Please try again later.');
  return { mode: 'vision', model: vision.model, pages: pages, usage: usage };
}
