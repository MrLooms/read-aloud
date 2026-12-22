// Checks in-app recording's own code: the WAV file it makes, and that your own reading of a chapter wins for that chapter.   node dev/test-record.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};
const page = { window: {}, document: { addEventListener() {} }, navigator: {} };
for (const f of ['recorder.js', 'audiobook.js']) vm.runInNewContext(fs.readFileSync(new URL('../pb_public/' + f, import.meta.url), 'utf8'), page);
const { Recorder, Audiobook } = page.window;
const { mapBook } = createRequire(import.meta.url)('../pb_public/align.js');

const bytes = new DataView(Recorder.wav([0, 1, -1, 2], 16000));
const word = at => String.fromCharCode(...[0, 1, 2, 3].map(i => bytes.getUint8(at + i)));
check('a WAV file with the right header', word(0) === 'RIFF' && word(8) === 'WAVE' && bytes.getUint32(24, true) === 16000 && bytes.getUint32(40, true) === 8 && bytes.byteLength === 52);
check('loud samples are held at the limit', bytes.getInt16(46, true) === 32767 && bytes.getInt16(48, true) === -32767 && bytes.getInt16(50, true) === 32767);

const one = { id: 'aaaaaaaaaaaaaaa', title: 'One: the [reef]', text: 'The gulls circled the reef while Anya counted every one of them twice over before the tide turned and hid the rocks from view' };
const two = { id: 'bbbbbbbbbbbbbbb', title: 'Two', text: 'Jules waited at the harbour wall until the lanterns were lit and the last boat had tied up for the long cold night' };
const heard = text => text.split(' ').map((w, i) => [w, i * 0.5, i * 0.5 + 0.4]);
const rec = (id, ord, name, text) => ({ id, ord, name, duration: 60, words: heard(text) });
const name = Audiobook.ownName(one);
check('the name of a recording says which chapter it is, with nothing a file cannot hold', /^My reading - One the reef \[aaaaaaaaaaaaaaa\]\.wav$/.test(name), name);

let res = Audiobook.combine([one, two], [rec('book', 1, 'ch.mp3', one.text + ' ' + two.text), rec('old', 2, name, one.text), rec('new', 3, name, one.text)], mapBook);
const of = c => res.maps.find(m => m.chapter === c.id);
check('your newest reading of a chapter wins for it', res.maps.length === 2 && of(one).files.join() === 'new', res.maps.map(m => m.files));
check('the other chapter keeps the audiobook', of(two).files.join() === 'book', of(two).files);
check('and the report says which is yours', res.report[0].note.startsWith('Your own recording.') && !res.report[1].note.includes('own'), res.report);
res = Audiobook.combine([one, two], [rec('mine', 1, name, one.text)], mapBook);
check('with only your recording, only its chapter gets audio', res.maps.length === 1 && res.maps[0].chapter === one.id && res.report[1].files === 0, res);
res = Audiobook.combine([one, two], [rec('mine', 1, name, 'completely different words that are nowhere in this chapter at all today')], mapBook);
check('a recording that does not match is reported', !res.maps.length && res.unmatched.length === 1, res);

console.log(failed ? '\n' + failed + ' check(s) FAILED' : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
