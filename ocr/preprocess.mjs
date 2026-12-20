// Cleans up a page picture before the letters are read: straightens a crooked page and evens out shading (the dark strip near
// the spine, dim corners). Poor scans read noticeably better this way.
import { createCanvas } from '@napi-rs/canvas';

// grey levels 0 (black) to 255 (white), one byte per pixel
function toGray(canvas) {
  const { width: w, height: h } = canvas;
  const rgba = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) gray[i] = (rgba[p] * 299 + rgba[p + 1] * 587 + rgba[p + 2] * 114) / 1000;
  return gray;
}

function fromGray(gray, w, h) {
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(w, h);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) { image.data[p] = image.data[p + 1] = image.data[p + 2] = gray[i]; image.data[p + 3] = 255; }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

// A small blur takes the grain off the page before it is judged dark or light.
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let sum = 0, n = 0;
    for (let x = 0; x < Math.min(r, w); x++) { sum += src[y * w + x]; n++; }
    for (let x = 0; x < w; x++) {
      if (x + r < w) { sum += src[y * w + x + r]; n++; }
      if (x - r - 1 >= 0) { sum -= src[y * w + x - r - 1]; n--; }
      tmp[y * w + x] = sum / n;
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0, n = 0;
    for (let y = 0; y < Math.min(r, h); y++) { sum += tmp[y * w + x]; n++; }
    for (let y = 0; y < h; y++) {
      if (y + r < h) { sum += tmp[(y + r) * w + x]; n++; }
      if (y - r - 1 >= 0) { sum -= tmp[(y - r - 1) * w + x]; n--; }
      out[y * w + x] = sum / n;
    }
  }
  return out;
}

// How far the page is turned, in degrees (-4 to 4): the angle at which the lines of text are most sharply separated.
export function skewAngle(gray, w, h) {
  const step = Math.max(1, Math.floor(Math.max(w, h) / 900));        // work on a small copy
  const sw = Math.floor(w / step), sh = Math.floor(h / step);
  const dark = new Uint8Array(sw * sh);
  let mean = 0;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) mean += gray[y * step * w + x * step];
  mean /= sw * sh;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) dark[y * sw + x] = gray[y * step * w + x * step] < mean * 0.7 ? 1 : 0;
  let best = 0, bestScore = -1;
  const score = (deg) => {
    const rad = deg * Math.PI / 180, sin = Math.sin(rad), cos = Math.cos(rad);
    const rows = new Float64Array(sh * 2);
    const cx = sw / 2, cy = sh / 2;
    for (let y = 0; y < sh; y += 1) for (let x = 0; x < sw; x += 2) {
      if (!dark[y * sw + x]) continue;
      const ry = Math.round((x - cx) * sin + (y - cy) * cos + cy);
      if (ry >= 0 && ry < sh) rows[ry]++;
    }
    let total = 0, squares = 0;
    for (let y = 0; y < sh; y++) { total += rows[y]; squares += rows[y] * rows[y]; }
    return squares;
  };
  for (let deg = -4; deg <= 4.001; deg += 0.5) { const s = score(deg); if (s > bestScore) { bestScore = s; best = deg; } }
  const coarse = best;
  for (let deg = coarse - 0.4; deg <= coarse + 0.401; deg += 0.1) { const s = score(deg); if (s > bestScore) { bestScore = s; best = deg; } }
  return Math.abs(best) < 0.15 ? 0 : best;
}

function rotate(canvas, deg) {
  const { width: w, height: h } = canvas;
  const out = createCanvas(w, h);
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  ctx.translate(w / 2, h / 2); ctx.rotate(deg * Math.PI / 180); ctx.translate(-w / 2, -h / 2);
  ctx.drawImage(canvas, 0, 0);
  return out;
}

// Shading out: every pixel is divided by the paper brightness around it, so the dark strip near the spine and dim corners
// come out as plain white paper. The letters keep their grey levels (the reader makes its own black and white).
function flatten(gray, w, h, radius) {
  let paper = boxBlur(gray, w, h, radius);
  // the first estimate is dragged down by the print itself: leave the print out and estimate again
  const bare = new Uint8Array(gray);
  for (let i = 0; i < bare.length; i++) if (bare[i] < paper[i] * 0.92) bare[i] = paper[i];
  paper = boxBlur(bare, w, h, radius);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = Math.min(255, (gray[i] * 255) / Math.max(40, paper[i]));
  return out;
}

// canvas in, cleaned canvas out. `scale` is the pixels per point the page was drawn at (so sizes follow the resolution).
// Black-and-white conversion and speck removal were tried and made thin print and commas worse, so the letters stay grey.
export function cleanPage(canvas, scale) {
  const w = canvas.width, h = canvas.height;
  let gray = toGray(canvas);
  const angle = skewAngle(gray, w, h);
  if (angle) gray = toGray(rotate(canvas, angle));
  const em = Math.max(8, Math.round(12 * scale));                    // about the height of a letter in 12 point type
  return { canvas: fromGray(flatten(gray, w, h, em * 3), w, h), angle: angle };
}

// Divider pages ("PART I" in white letters on a grey band over a textured picture) are not read by the normal pass, because the
// letters are lighter than their background. These pictures show only the light marks, as black on white: two ways of choosing
// "light", since scans differ in how white white is.
export function lightTextPictures(canvas) {
  const { width: w, height: h } = canvas;
  const gray = toGray(canvas);
  const make = test => {
    const out = new Uint8Array(w * h);
    for (let i = 0; i < out.length; i++) out[i] = test(gray[i]) ? 0 : 255;
    return fromGray(out, w, h);
  };
  return [make(g => g >= 215), make(g => g >= 238)];
}
