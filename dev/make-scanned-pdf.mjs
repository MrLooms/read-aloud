// Makes a SCANNED-looking PDF (each page is just a picture, no text), for trying server OCR.
//   node dev/make-scanned-pdf.mjs [output.pdf] [paragraphsPerChapter] [poor|good] [parts]
// "parts" makes chapters start after a picture page like "PART I" (white letters on a grey band over a textured picture), with no
// "Chapter N" text, like some real books.
// "poor" makes a bad scan: low resolution, blur, crooked page, uneven shading, specks, heavy JPEG squeeze.
// Needs the OCR service's packages:  cd ocr && npm install
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { story } from './sample-story.mjs';

const require = createRequire(new URL('../ocr/package.json', import.meta.url));
const { createCanvas } = require('@napi-rs/canvas');

const out = process.argv[2] || 'sample-scan.pdf';
const per = Number(process.argv[3]) || 9;
const poor = process.argv[4] === 'poor';
const withParts = process.argv[5] === 'parts';
const W = 1275, H = 1650, DPI = 150, PT = DPI / 72;       // 8.5 x 11 inches at 150 dpi
const LEFT = 1 * DPI, RIGHT = W - 1 * DPI;

const pages = [];
let canvas, ctx, y;
const newPage = () => {
  canvas = createCanvas(W, H);
  ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fbfaf5'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#111';
  ctx.font = `${9 * PT}px "Times New Roman", serif`;
  ctx.fillText('The Harbour Counters', LEFT, 80);
  ctx.fillText(String(pages.length + 1), W / 2, H - 70);
  y = 1.2 * DPI;
  pages.push(canvas);
};
const font = (pt, bold) => { ctx.font = `${bold ? 'bold ' : ''}${pt * PT}px "Times New Roman", serif`; };
const wrap = (text, pt) => {
  font(pt);
  const lines = []; let cur = '';
  text.split(' ').forEach(w => { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > RIGHT - LEFT - (lines.length ? 0 : 0.3 * DPI)) { lines.push(cur); cur = w; } else cur = t; });
  if (cur) lines.push(cur);
  return lines;
};

newPage();
font(28, true); ctx.fillText('The Harbour Counters', LEFT, 500);
font(14); ctx.fillText('a made-up story for testing', LEFT, 560);
// A divider page: a mottled grey picture, a small caps line, a grey band with white blocky letters, and a black shape.
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI'];
const SUBS = ['THE HARBOUR, MORNING', 'FIVE YEARS LATER', 'THE LONG WAY HOME'];
function dividerPage(n) {
  newPage();
  const g = ctx;
  g.fillStyle = '#b4b4b6'; g.fillRect(0, 0, W, H);
  let r = 99 + n; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 1800; k++) { g.fillStyle = 'rgba(' + (rnd() < 0.5 ? '255,255,255' : '60,60,60') + ',' + (0.03 + rnd() * 0.07) + ')'; g.beginPath(); g.arc(rnd() * W, rnd() * H, 15 + rnd() * 70, 0, 7); g.fill(); }
  g.fillStyle = '#1b1b1b'; g.font = 'bold ' + 40 + 'px serif'; g.textAlign = 'center';
  g.fillText(SUBS[n % SUBS.length], W / 2, 400);
  g.fillStyle = '#808286'; g.fillRect(0, 480, W, 130);
  g.fillStyle = '#ffffff'; g.font = '100px Impact, "Arial Black", sans-serif';
  g.fillText('PART ' + ROMAN[n % ROMAN.length], W / 2, 585);
  g.fillStyle = '#151515';
  g.beginPath(); g.moveTo(640, 700); g.bezierCurveTo(520, 860, 450, 1000, 540, 1100); g.lineTo(740, 1100); g.bezierCurveTo(830, 1000, 760, 860, 640, 700); g.fill();
  g.textAlign = 'left';
}
story(per).forEach((c, i) => {
  if (withParts) { dividerPage(i); newPage(); }
  else newPage();
  if (!withParts) { font(22, true); ctx.fillText('Chapter ' + (i + 1), LEFT, y + 40); y += 100; }
  font(18, true); ctx.fillText(c.title, LEFT, y); y += 70;
  c.paragraphs.forEach(p => {
    const lines = wrap(p, 12);
    lines.forEach((l, k) => {
      if (y > H - 1.2 * DPI) newPage();
      font(12); ctx.fillText(l, LEFT + (k === 0 ? 0.3 * DPI : 0), y);
      y += 12 * 1.35 * PT;
    });
  });
});

// A bad scan: smaller, soft, slightly crooked, shaded toward the spine, speckled, squeezed hard.
let seed = 12345;
const rand = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const IMG_W = poor ? 900 : W, IMG_H = poor ? Math.round(900 * H / W) : H;
function degrade(src, index) {
  const out = createCanvas(IMG_W, IMG_H);
  const c = out.getContext('2d');
  c.fillStyle = '#e8e4d8'; c.fillRect(0, 0, IMG_W, IMG_H);
  c.save();
  c.translate(IMG_W / 2, IMG_H / 2); c.rotate((index % 2 ? 1 : -1) * 0.012 * (0.6 + rand())); c.translate(-IMG_W / 2, -IMG_H / 2);
  c.filter = 'blur(0.7px)';
  c.drawImage(src, 0, 0, IMG_W, IMG_H);
  c.restore();
  const shade = c.createLinearGradient(0, 0, IMG_W, 0);
  shade.addColorStop(0, 'rgba(0,0,0,0.30)'); shade.addColorStop(0.25, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,0,0.12)');
  c.fillStyle = shade; c.fillRect(0, 0, IMG_W, IMG_H);
  const img = c.getImageData(0, 0, IMG_W, IMG_H), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rand() - 0.5) * 38;
    d[i] = d[i] + n; d[i + 1] = d[i + 1] + n; d[i + 2] = d[i + 2] + n;
  }
  for (let k = 0; k < 900; k++) { const p = (Math.floor(rand() * IMG_H) * IMG_W + Math.floor(rand() * IMG_W)) * 4; d[p] = d[p + 1] = d[p + 2] = 40; }
  c.putImageData(img, 0, 0);
  return out;
}
if (poor) for (let i = 0; i < pages.length; i++) pages[i] = degrade(pages[i], i);

// each page becomes one JPEG picture inside a PDF page
const parts = [];
let length = 0;
const push = (b) => { const buf = Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1'); parts.push(buf); length += buf.length; };
const offsets = [];
const obj = (n, body) => { offsets[n] = length; push(`${n} 0 obj\n`); push(body); push('\nendobj\n'); };
push('%PDF-1.4\n');
const kids = pages.map((_, i) => `${5 + i * 3} 0 R`).join(' ');
obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
for (let i = 0; i < pages.length; i++) {
  const jpeg = pages[i].toBuffer('image/jpeg', poor ? 35 : 80);
  const page = 5 + i * 3, content = page + 1, image = page + 2;
  obj(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 ${image} 0 R >> >> /Contents ${content} 0 R >>`);
  const draw = 'q 612 0 0 792 0 0 cm /Im0 Do Q';
  obj(content, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
  offsets[image] = length;
  push(`${image} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${IMG_W} /Height ${IMG_H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
  push(jpeg); push('\nendstream\nendobj\n');
}
const size = 5 + pages.length * 3;
// objects 3 and 4 are unused: point them at an empty object so the table has no holes
obj(3, 'null'); obj(4, 'null');
const xref = length;
let table = `xref\n0 ${size}\n0000000000 65535 f \n`;
for (let n = 1; n < size; n++) table += String(offsets[n]).padStart(10, '0') + ' 00000 n \n';
push(table + `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
fs.writeFileSync(out, Buffer.concat(parts));
console.log('Wrote ' + out + ' (' + pages.length + ' picture pages, ' + Math.round(length / 1024) + ' KB)');
