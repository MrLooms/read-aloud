// Builds the bundled dictionary (pb_hooks/dict/*.json) from Princeton WordNet 3.0.   node dev/build-dictionary.mjs <folder with WordNet's dict files>
// (npm i wordnet-db somewhere, then pass node_modules/wordnet-db/dict). Run once; the output is committed. Needs no internet when the app runs.
import fs from 'node:fs';
import path from 'node:path';
import { root } from './test-lib.mjs';

const src = process.argv[2];
if (!src) { console.error('Usage: node dev/build-dictionary.mjs <path to wordnet dict folder>'); process.exit(1); }
const out = path.join(root, 'pb_hooks', 'dict');
const POS = { noun: 'noun', verb: 'verb', adj: 'adjective', adv: 'adverb' };

const lines = f => fs.readFileSync(path.join(src, f), 'latin1').split('\n').filter(l => l && l[0] !== ' ');
const glossOf = {};
const common = new Set();          // words written without a capital in at least one meaning (the rest are names)
for (const p of Object.keys(POS)) for (const l of lines('data.' + p)) {
  const bar = l.indexOf('|');
  if (bar < 0) continue;
  let g = l.slice(bar + 1).trim();
  const q = g.indexOf('"');                       // drop example sentences
  if (q > 0) g = g.slice(0, q);
  g = g.split(';')[0].replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (g.length > 110) g = g.slice(0, 110).replace(/\s+\S*$/, '') + '…';
  glossOf[p + l.slice(0, 8)] = g;
  const head = l.slice(0, bar).split(' ');
  for (let i = 0; i < parseInt(head[3], 16); i++) {
    const w = head[4 + i * 2].replace(/\(.*\)$/, '');
    if (w === w.toLowerCase()) common.add(w);
  }
}

const entries = {};
for (const p of Object.keys(POS)) for (const l of lines('index.' + p)) {
  const f = l.split(' ');
  const lemma = f[0];
  if (!/^[a-z]+$/.test(lemma) || lemma.length < 2) continue;      // single plain words only
  if (!common.has(lemma)) continue;                                // no proper names
  const nsyn = Number(f[2]), nptr = Number(f[3]);
  const offsets = f.slice(6 + nptr);                                // after pos, synset_cnt, p_cnt, ptrs, sense_cnt, tagsense_cnt
  const tagged = Number(f[5 + nptr]);
  const gloss = glossOf[p + offsets[0]];
  if (!gloss) continue;
  const cur = entries[lemma];
  // the noun wins unless another kind of word is clearly the common one (the sample the counts come from is small)
  if (!cur || tagged > (cur.pos === 'noun' ? cur.tagged * 2 + 3 : cur.tagged)) entries[lemma] = { pos: POS[p], gloss: gloss, tagged: tagged };
}
// irregular forms: "went" -> go, "mice" -> mouse
const irregular = {};
for (const p of Object.keys(POS)) {
  if (!fs.existsSync(path.join(src, p + '.exc'))) continue;
  for (const l of fs.readFileSync(path.join(src, p + '.exc'), 'latin1').split('\n')) {
    const [form, base] = l.trim().split(' ');
    if (form && base && /^[a-z]+$/.test(form) && entries[base] && !entries[form]) irregular[form] = base;
  }
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const buckets = {};
const put = (word, value) => { const k = word.slice(0, 2); (buckets[k] = buckets[k] || {})[word] = value; };
Object.keys(entries).forEach(w => put(w, [entries[w].pos, entries[w].gloss]));
Object.keys(irregular).forEach(w => put(w, irregular[w]));
let bytes = 0;
Object.keys(buckets).forEach(k => { const s = JSON.stringify(buckets[k]); bytes += s.length; fs.writeFileSync(path.join(out, k + '.json'), s); });
fs.copyFileSync(path.join(src, '..', 'LICENSE'), path.join(out, 'WORDNET-LICENSE.txt'));
console.log(Object.keys(entries).length + ' words, ' + Object.keys(irregular).length + ' irregular forms, ' + Object.keys(buckets).length + ' files, ' + (bytes / 1e6).toFixed(1) + ' MB');
