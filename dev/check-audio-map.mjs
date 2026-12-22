// Shows what the saved audio timings look like around a place in the book, for tracking down a highlight that stops or jumps.
// Run on the server computer (it reads only; needs dev\server-admin.txt):
//     node dev/check-audio-map.mjs "Akira thought. Not"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = process.env.RA_BASE || 'http://127.0.0.1:8094';
const phrase = process.argv.slice(2).join(' ');
if (!phrase) { console.log('Usage: node dev/check-audio-map.mjs "a few words from the place where it goes wrong"'); process.exit(1); }
const [email, password] = fs.readFileSync(path.join(here, 'server-admin.txt'), 'utf8').split(/\r?\n/).map(x => x.trim());

const call = async (url, token, body) => {
  const res = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: token } : {}), body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) throw new Error(url + ' -> ' + res.status);
  return res.json();
};
const token = (await call('/api/collections/_superusers/auth-with-password', '', { identity: email, password: password })).token;
const all = async (name, query) => {
  const out = [];
  for (let page = 1; ; page++) {
    const r = await call('/api/collections/' + name + '/records?perPage=200&page=' + page + (query || ''), token);
    out.push(...r.items);
    if (page >= r.totalPages) return out;
  }
};
const json = v => (typeof v === 'string' ? JSON.parse(v || '[]') : v || []);
const plain = w => w.toLowerCase().replace(/[^a-z0-9]+/g, '');
const clock = s => Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0');

const chapters = await all('chapters');
const passages = await all('passages', '&sort=ord');
const maps = await all('audio_maps');
const recordings = await all('audio_files', '&fields=id,name,duration,heard');
const wanted = phrase.split(/\s+/).map(plain).filter(Boolean);

let found = false;
for (const map of maps) {
  const chapter = chapters.find(c => c.id === map.chapter);
  const words = passages.filter(p => p.chapter === map.chapter).map(p => p.text).join('\n\n').split(/\s+/).filter(Boolean);
  const keys = words.map(plain);
  const at = keys.findIndex((k, i) => wanted.every((w, n) => keys[i + n] === w));
  if (at < 0) continue;
  found = true;
  const times = json(map.times).map(Number), files = json(map.files);
  console.log('Chapter: ' + chapter.title + '   words ' + words.length + ', times ' + times.length + ', matched ' + Math.round(map.coverage * 100) + '%');
  console.log('Saved: ' + map.updated + (map.note ? '\nNote: ' + map.note : ''));
  files.forEach(f => console.log('  recording ' + (recordings.find(r => r.id === f.id) || {}).name + ': starts at ' + clock(f.offset) + ', lasts ' + clock(f.duration)));
  let flat = 0, jumps = [];
  for (let i = 1; i < times.length; i++) {
    if (times[i] === times[i - 1]) flat++;
    if (times[i] - times[i - 1] > 4 || times[i] < times[i - 1]) jumps.push('word ' + i + ' "' + words[i] + '" ' + clock(times[i - 1]) + ' -> ' + clock(times[i]));
  }
  console.log('Words sharing the time of the word before: ' + flat);
  console.log('Jumps over 4 s or backwards: ' + (jumps.length ? '\n  ' + jumps.slice(0, 12).join('\n  ') : 'none'));
  const from = Math.max(0, at - 5), to = Math.min(words.length, at + wanted.length + 25);
  console.log('\nThe book around that place (word number, time, word):');
  for (let i = from; i < to; i++) console.log('  ' + i + '  ' + clock(times[i]) + '  ' + words[i]);
  const t = times[Math.min(times.length - 1, at + wanted.length - 1)];
  const file = files.filter(f => f.offset <= t).pop() || files[0];
  const rec = recordings.find(r => r.id === file.id);
  if (rec) {
    const heard = json(rec.heard).filter(h => h[1] >= t - file.offset - 6 && h[1] <= t - file.offset + 25);
    console.log('\nWhat the listener heard there (' + rec.name + '):\n  ' + heard.map(h => h[0] + ' (' + clock(h[1] + file.offset) + ')').join(' '));
  }
}
if (!found) console.log('Those words are not in any chapter that has saved audio timings. Try fewer words.');
