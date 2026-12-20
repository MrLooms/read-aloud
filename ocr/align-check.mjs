// Try the audio alignment on one real recording, before anything is built around it. Run from the ocr folder (it uses the PDF reader there):
//     cd ocr
//     node align-check.mjs  ..\audio\out.json  "C:\path\to\book.pdf"
// out.json comes from audio\transcribe.py. Everything stays on this computer. It prints how well the recording matched the book text.
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { align, tokensOf } = createRequire(import.meta.url)('../pb_public/align.js');

const [, , heardFile, pdfFile] = process.argv;
if (!heardFile || !pdfFile) { console.log('Usage: node align-check.mjs transcript.json book.pdf'); process.exit(1); }
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(pdfFile)), isEvalSupported: false, verbosity: 0 }).promise;
let text = '';
for (let p = 1; p <= doc.numPages; p++) {
  const page = await doc.getPage(p);
  text += (await page.getTextContent()).items.map(i => i.str).join(' ') + '\n\n';
}
const book = tokensOf(text);
const heard = JSON.parse(fs.readFileSync(heardFile, 'utf8'));
const r = align(book, heard.words.map(([w, start, end]) => ({ w, start, end })));
const clock = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
console.log('book words:', book.length, ' heard words:', heard.words.length, ' recording:', clock(heard.duration));
if (!r.found) { console.log('NOT FOUND:', r.reason); process.exit(2); }
console.log('matched book words', r.from + '-' + r.to, '(' + (r.to - r.from + 1) + ' words)');
console.log('of the words it covers, heard: ' + (r.coverage * 100).toFixed(1) + '%   of what was heard, in the book: ' + (r.heardUsed * 100).toFixed(1) + '%');
console.log('gaps over 3 s with nothing matched:', r.gaps.length);
r.gaps.slice(0, 8).forEach(g => console.log('   ', g.seconds + ' s covering ' + (g.toToken - g.fromToken + 1) + ' words, starting "' + book.slice(g.fromToken, g.fromToken + 8).join(' ') + '"'));
console.log('spot checks (time -> the book words the program says are being spoken):');
for (const f of [0.02, 0.25, 0.5, 0.75, 0.98]) {
  const k = Math.floor((r.times.length - 1) * f);
  console.log('   ' + clock(r.times[k]) + '  ' + book.slice(r.from + k, r.from + k + 10).join(' '));
}
