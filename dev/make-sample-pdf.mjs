// Makes a small made-up novel as a PDF, for trying the upload screen.   node dev/make-sample-pdf.mjs [output.pdf]
// The story text is invented here, so there is nothing to copy-protect. It has a title page, a contents page, three chapters
// with big headings, indented paragraphs, a running title and page numbers.
import fs from 'node:fs';

const out = process.argv[2] || 'sample-novel.pdf';
const names = ['Mira', 'Tomas', 'Anya', 'Jules'];
const places = ['the old mill', 'the harbour', 'the orchard gate', 'the lighthouse stairs', 'the market square'];
const sentence = (n) => `${names[n % 4]} walked toward ${places[n % 5]} and counted ${n % 7 + 3} gulls on the rail, because counting helped when the wind grew loud.`;
const paragraph = (seed) => Array.from({ length: 5 + (seed % 3) }, (_, k) => sentence(seed + k)).join(' ');

const wrap = (text, width) => {
  const lines = [];
  let cur = '';
  text.split(' ').forEach(w => { if ((cur + ' ' + w).trim().length > width) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); });
  if (cur) lines.push(cur);
  return lines;
};

// Each entry: { text, size, bold, indent, gapBefore }
const items = [];
const heading = (t) => items.push({ text: t, size: 22, bold: true, indent: 0, gapBefore: 40, newPage: true });
items.push({ text: 'The Harbour Counters', size: 28, bold: true, indent: 0, gapBefore: 120 });
items.push({ text: 'a made-up story for testing', size: 14, indent: 0, gapBefore: 20 });
items.push({ text: 'Copyright. This story was invented for testing Read-Aloud and may be used freely.', size: 11, indent: 0, gapBefore: 60 });
heading('Contents');
['Chapter 1  The Gulls', 'Chapter 2  The Lighthouse', 'Chapter 3  The Market'].forEach((t, i) => items.push({ text: t + '  ' + (4 + i * 3), size: 12, indent: 0, gapBefore: 6 }));
const titles = ['The Gulls', 'The Lighthouse', 'The Market'];
for (let c = 0; c < 3; c++) {
  heading('Chapter ' + (c + 1));
  items.push({ text: titles[c], size: 18, bold: true, indent: 0, gapBefore: 8 });
  for (let p = 0; p < 9; p++) {
    wrap(paragraph(c * 50 + p * 4), 82).forEach((line, k) => items.push({ text: line, size: 12, indent: k === 0 ? 20 : 0, gapBefore: k === 0 ? 4 : 0 }));
  }
}

// lay the items out on pages
const pages = [];
let page = null, y = 0;
const fresh = () => { page = []; pages.push(page); y = 720; };
fresh();
items.forEach(it => {
  const lead = it.size * 1.25;
  if (it.newPage && page.length) fresh();
  else if (y - lead - (it.gapBefore || 0) < 70) fresh();
  if (page.length) y -= it.gapBefore || 0; else y -= (it.newPage ? 0 : 0);
  y -= lead;
  page.push({ ...it, y: y });
});

const esc = s => s.replace(/[\\()]/g, m => '\\' + m);
const objects = [];
const add = body => { objects.push(body); return objects.length; };
add('<< /Type /Catalog /Pages 2 0 R >>');                       // 1
add('PAGES');                                                    // 2 (filled in below)
const fontRegular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
const fontBold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
const pageIds = [];
pages.forEach((lines, n) => {
  let s = '';
  s += `BT /F1 9 Tf 72 760 Td (${esc('The Harbour Counters')}) Tj ET\n`;
  s += `BT /F1 10 Tf 300 36 Td (${n + 1}) Tj ET\n`;
  lines.forEach(l => { s += `BT /${l.bold ? 'F2' : 'F1'} ${l.size} Tf ${72 + l.indent} ${l.y.toFixed(1)} Td (${esc(l.text)}) Tj ET\n`; });
  const content = add(`<< /Length ${Buffer.byteLength(s)} >>\nstream\n${s}endstream`);
  pageIds.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${content} 0 R >>`));
});
objects[1] = `<< /Type /Pages /Kids [${pageIds.map(i => i + ' 0 R').join(' ')}] /Count ${pageIds.length} >>`;

let pdf = '%PDF-1.4\n';
const offsets = [];
objects.forEach((body, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${body}\nendobj\n`; });
const xref = Buffer.byteLength(pdf);
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
fs.writeFileSync(out, pdf, 'latin1');
console.log('Wrote ' + out + ' (' + pages.length + ' pages)');
