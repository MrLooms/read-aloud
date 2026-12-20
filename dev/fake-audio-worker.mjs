// Stands in for audio/transcribe.py --serve in tests and the demo: "listens" without a speech model.
// A recording whose bytes are plain text "hears" those words (0.4 s each). A WAV named chN.wav "hears" demo chapter N (dev/sample-story.mjs).
import fs from 'node:fs';
import readline from 'node:readline';
import { demoChapter } from './demo-chapter.mjs';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', line => {
  const job = JSON.parse(line);
  try {
    const bytes = fs.readFileSync(job.file);
    let text;
    if (bytes.slice(0, 4).toString() === 'RIFF') {
      const m = /ch(\d+)/i.exec(job.file.split(/[\\/]/).pop());
      if (!m) throw new Error('unknown demo recording');
      text = demoChapter(Number(m[1]));
    } else text = bytes.toString('utf8');
    if (/^FAIL/.test(text)) throw new Error('this one cannot be listened to');
    const words = ['Chapter', 'one.'].concat(text.split(/\s+/).filter(Boolean));       // a narrator's intro that is not in the book
    let t = 0.5;
    const heard = words.map(w => { const r = [w, Math.round(t * 1000) / 1000, Math.round((t + 0.3) * 1000) / 1000]; t += 0.4; return r; });
    fs.writeFileSync(job.out, JSON.stringify({ duration: Math.round((t + 1) * 1000) / 1000, words: heard }));
    console.log(JSON.stringify({ id: job.id, ok: true }));
  } catch (e) {
    console.log(JSON.stringify({ id: job.id, ok: false, error: String(e.message || e) }));
  }
});
