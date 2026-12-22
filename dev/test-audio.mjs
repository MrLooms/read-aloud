// Checks the audiobook rules against a throwaway server, with the listener service running a pretend speech model.   node dev/test-audio.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { startTestServer, root } from './test-lib.mjs';

const { mapBook } = createRequire(import.meta.url)('../pb_public/align.js');
const KEY = 'test-audio-key-0123456789abcdef0123456789abcdef';
const srv = await startTestServer(8191, null, { env: { RA_AUDIO_KEY: KEY, RA_AUDIO_URL: 'http://127.0.0.1:8192' } });
const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'ra-audio-cache-'));
const listener = spawn(process.execPath, [path.join(root, 'audio', 'server.mjs')], {
  stdio: 'ignore',
  env: Object.assign({}, process.env, { AUDIO_PORT: '8192', AUDIO_KEY: KEY, AUDIO_ALLOWED: srv.data, AUDIO_CACHE: cache, AUDIO_WORKER: JSON.stringify([process.execPath, path.join(root, 'dev', 'fake-audio-worker.mjs')]) }),
});
let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};
const call = (token, name, ...args) => srv.rpc(token, name, ...args);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function sendFile(token, bookId, ord, name, content) {
  const form = new FormData();
  form.append('book', bookId); form.append('ord', String(ord));
  form.append('file', new Blob([content]), name);
  const res = await fetch(srv.base + '/api/ra-audio', { method: 'POST', headers: token ? { Authorization: token } : {}, body: form });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const getFile = async (token, id) => { const r = await fetch(srv.base + '/api/ra-audio-file/' + id, { headers: token ? { Authorization: token } : {} }); return { status: r.status, size: (await r.arrayBuffer()).byteLength, type: r.headers.get('content-type') }; };

try {
  for (let i = 0; i < 40 && !(await fetch('http://127.0.0.1:8192/health').then(r => r.ok, () => false)); i++) await sleep(100);
  await srv.admin('/api/collections/teachers/records', { name: 'Owner T', email: 'owner@test.example', password: 'owner-pass-1', passwordConfirm: 'owner-pass-1', owner: true });
  await srv.admin('/api/collections/teachers/records', { name: 'Other T', email: 'other@test.example', password: 'other-pass-1', passwordConfirm: 'other-pass-1' });
  const t1 = await srv.signIn('teachers', 'owner@test.example', 'owner-pass-1');
  const t2 = await srv.signIn('teachers', 'other@test.example', 'other-pass-1');
  const c1 = (await call(t1, 'apiTeacherAddClass', 'Period 1')).data.result;
  const c2 = (await call(t1, 'apiTeacherAddClass', 'Period 2')).data.result;
  const a = await srv.firstSignIn((await call(t1, 'apiTeacherAddStudents', c1.id, 'Alex Wahl')).data.result[0]);
  const b = await srv.firstSignIn((await call(t1, 'apiTeacherAddStudents', c2.id, 'Bea Lee')).data.result[0]);

  // a book of two chapters of invented text
  const words = (seed, n) => Array.from({ length: n }, (_, i) => 'w' + ((seed * 7919 + i * 104729) % 9973).toString(36)).join(' ');
  const texts = [words(1, 300) + '\n\n' + words(2, 100), words(3, 250), words(4, 120)];
  const book = (await call(t1, 'apiTeacherSaveBook', { title: 'Audio Book' }, texts.map((t, i) => ({ title: 'Ch ' + (i + 1), passages: [t] })))).data.result;
  const open = (await call(t1, 'apiTeacherBook', book.id)).data.result;
  const [ch1, ch2, ch3] = open.chapters;

  // --- sending recordings
  check('a student cannot send a recording', (await sendFile(a, book.id, 1, 'x.mp3', 'hello')).status === 403);
  check('signed-out cannot either', (await sendFile('', book.id, 1, 'x.mp3', 'hello')).status === 401);
  check('another teacher cannot send one to my book', (await sendFile(t2, book.id, 1, 'x.mp3', 'hello')).status === 404);
  check('a file that is not audio is refused', (await sendFile(t1, book.id, 1, 'notes.pdf', 'hello')).status === 400);
  const halves = texts[0].split('\n\n');
  const up = [await sendFile(t1, book.id, 1, 'Chapter 1.mp3', halves[0]), await sendFile(t1, book.id, 2, 'Chapter 2.mp3', halves[1]), await sendFile(t1, book.id, 3, 'Chapter 3.mp3', texts[1]), await sendFile(t1, book.id, 4, 'Chapter 4.mp3', 'FAIL please')];
  check('recordings are accepted', up.every(r => r.status === 200 && r.data.id), up.map(r => r.status));

  // --- the listener does its work
  let list;
  for (let i = 0; i < 80; i++) { list = (await call(t1, 'apiTeacherAudioList', book.id)).data.result; if (list.files.every(f => f.status !== 'queued')) break; await sleep(150); }
  check('they are listened to, in order', list.ready && list.files.map(f => f.name).join() === 'Chapter 1.mp3,Chapter 2.mp3,Chapter 3.mp3,Chapter 4.mp3', list);
  check('good ones are done with a length', list.files.slice(0, 3).every(f => f.status === 'done' && f.duration > 20), list.files);
  check('a bad one is marked failed with a reason', list.files[3].status === 'failed' && /cannot be listened/.test(list.files[3].message), list.files[3]);
  check('another teacher sees no recordings of mine', (await call(t2, 'apiTeacherAudioList', book.id)).status === 404);
  const heard = [];
  for (const f of list.files.slice(0, 3)) heard.push(Object.assign({ id: f.id, name: f.name }, (await call(t1, 'apiTeacherAudioHeard', book.id, f.id)).data.result));
  check('what was heard can be read back', heard[0].words.length > 300 && heard[0].words[0][0] === 'Chapter', heard[0].words.slice(0, 2));
  check('a student cannot read what was heard', (await call(a, 'apiTeacherAudioHeard', book.id, list.files[0].id)).status === 403);

  // --- match to the book (the same code the teacher's page runs), then save
  const result = mapBook(open.chapters.map(c => ({ id: c.id, title: c.title, text: c.passages.map(p => p.text).join('\n\n') })), heard);
  check('the matching finds Chapters 1 and 2', result.maps.length === 2 && result.report.find(r => r.chapter === ch1.id).files === 2 && result.report.find(r => r.chapter === ch1.id).coverage > 0.95, result.report);
  const maps = result.maps;
  check('a wrong number of times is refused', (await call(t1, 'apiTeacherSaveAudioMaps', book.id, [Object.assign({}, maps[0], { times: maps[0].times.slice(1) })])).status === 400);
  check('a recording from nowhere is refused', (await call(t1, 'apiTeacherSaveAudioMaps', book.id, [Object.assign({}, maps[0], { files: ['nonexistent1'] })])).status === 400);
  check('another teacher cannot save maps', (await call(t2, 'apiTeacherSaveAudioMaps', book.id, maps)).status === 404);
  // one word stamped far too late (a listening slip): students must still get times that only go forward
  const bad = JSON.parse(JSON.stringify(maps));
  bad[0].times[50] = bad[0].times[390];
  const saved = await call(t1, 'apiTeacherSaveAudioMaps', book.id, bad);
  check('the maps are saved', saved.status === 200, saved.data);
  const summary = (await call(t1, 'apiTeacherAudioMaps', book.id)).data.result;
  check('the teacher can see which chapters have audio', summary.length === 2 && summary.find(m => m.chapter === ch1.id).files === 2, summary);

  // --- who may hear what
  await call(t1, 'apiTeacherStartSession', c1.id, ch1.id);
  const file1 = maps[0].files[0];
  check('nothing is open to students until audio is switched on', (await getFile(a, file1)).status === 403);
  const on = await call(t1, 'apiTeacherSessionControl', c1.id, 'audio', true);
  check('the teacher can switch the audiobook on', on.status === 200 && on.data.result.session.audio === true && on.data.result.session.span > 20, on.data);
  const s1 = (await call(a, 'apiStudentSession', '', '')).data.result;
  check('students get the recordings and a time for every word', s1.audioInfo && s1.audioInfo.files.length === 2 && s1.audioInfo.times.length === 400 && s1.audioInfo.files[1].offset > 0, s1.audioInfo && s1.audioInfo.files);
  check('a stray time is smoothed so the highlight cannot freeze', s1.audioInfo.times.every((v, i, a) => i === 0 || v >= a[i - 1]) && s1.audioInfo.times[50] < s1.audioInfo.times[52], s1.audioInfo.times.slice(48, 54));
  // a map saved by the old code: one stray time copied onto the words after it (the server's own smoothing is bypassed by writing the record)
  const rec = (await srv.admin('/api/collections/audio_maps/records?perPage=50')).items.find(m => m.chapter === ch1.id);
  const flat = rec.times.slice();
  for (let i = 60; i < 200; i++) flat[i] = flat[200];
  await srv.rest(await srv.signIn('_superusers', 'admin@test.example', 'test-only-admin-password'), '/api/collections/audio_maps/records/' + rec.id, { times: flat }, 'PATCH');
  const healed = (await call(a, 'apiStudentSession', '', '')).data.result.audioInfo.times;
  check('an old flat stretch is spread out again, so the highlight keeps moving', healed.every((v, i, a) => i === 0 || v >= a[i - 1]) && healed.slice(60, 200).every((v, i, a) => i === 0 || v > a[i - 1]) && Math.abs(healed[130] - rec.times[130]) < 2, [healed[60], healed[130], rec.times[130], healed[199]]);
  await srv.rest(await srv.signIn('_superusers', 'admin@test.example', 'test-only-admin-password'), '/api/collections/audio_maps/records/' + rec.id, { times: rec.times }, 'PATCH');
  check('and are not sent them again once they have them', (await call(a, 'apiStudentSession', ch1.id, ch1.id)).data.result.audioInfo === undefined);
  const mine = await getFile(a, file1);
  check('a student in the class can fetch a released recording', mine.status === 200 && mine.size > 100, mine);
  check('a student in another class cannot', (await getFile(b, file1)).status === 403);
  check('a recording of an unreleased chapter is closed', (await getFile(a, maps[1].files[0])).status === 403);
  check('signed-out cannot fetch', (await getFile('', file1)).status === 401);
  check('the owner can fetch their recording', (await getFile(t1, file1)).status === 200);
  check('another teacher cannot', (await getFile(t2, file1)).status === 403);

  // --- the audio clock
  const seek = (await call(t1, 'apiTeacherSessionControl', c1.id, 'seek', 100)).data.result.session;
  const word100 = s1.audioInfo.times[100];
  check('clicking a line moves the audio to that word (a moment early)', Math.abs(seek.startWord - (word100 - 0.2)) < 0.02, [seek.startWord, word100]);
  check('speed in words a minute is not allowed while the audio leads', (await call(t1, 'apiTeacherSessionControl', c1.id, 'wpm', 120)).status === 400);
  const rate = (await call(t1, 'apiTeacherSessionControl', c1.id, 'rate', 110)).data.result.session;
  check('playback speed can change', rate.rate === 110);
  check('playback speed has limits', (await call(t1, 'apiTeacherSessionControl', c1.id, 'rate', 300)).status === 400);
  const off = (await call(t1, 'apiTeacherSessionControl', c1.id, 'audio', false)).data.result.session;
  check('switching the audio off goes back to the word that was being read', off.audio === false && off.startWord >= 99 && off.startWord <= 101 && off.span === 399, off);
  check('and then the recordings are closed again', (await getFile(a, file1)).status === 403);
  check('a chapter with no audio cannot have it switched on', (await call(t1, 'apiTeacherSessionControl', c1.id, 'release', ch3.id)).status === 200 && (await call(t1, 'apiTeacherSessionControl', c1.id, 'audio', true)).status === 400);
  check('students cannot switch it', (await call(a, 'apiTeacherSessionControl', c1.id, 'audio', true)).status === 403);

  // --- following the audio into the next chapter, and deleting
  await call(t1, 'apiTeacherSessionControl', c1.id, 'release', ch1.id);
  await call(t1, 'apiTeacherSessionControl', c1.id, 'audio', true);
  const next = (await call(t1, 'apiTeacherSessionControl', c1.id, 'release', ch2.id, true)).data.result.session;
  check('releasing the next chapter keeps the audiobook on when it has one', next.audio === true && next.startWord === 0 && next.span > 10, next);
  await call(t1, 'apiTeacherSessionControl', c1.id, 'release', ch1.id);
  await call(t1, 'apiTeacherSessionControl', c1.id, 'audio', true);
  await call(t1, 'apiTeacherSessionControl', c1.id, 'seek', 100);
  await call(t1, 'apiTeacherSessionControl', c1.id, 'end');
  await call(t1, 'apiTeacherStartSession', c1.id, ch1.id);
  const resumed = (await call(t1, 'apiTeacherSession', c1.id)).data.result.session;
  check('a reading with the audiobook is resumed at the same words', !resumed.audio && resumed.startWord >= 97 && resumed.startWord <= 100, resumed);

  const del = await call(t1, 'apiTeacherAudioDelete', book.id, maps[1].files[0]);
  check('deleting a recording removes the chapter map that used it', del.status === 200 && (await call(t1, 'apiTeacherAudioMaps', book.id)).data.result.length === 1);
  check('another teacher cannot delete', (await call(t2, 'apiTeacherAudioDelete', book.id, maps[0].files[0])).status === 404);
  check('clearing needs the exact title', (await call(t1, 'apiTeacherAudioClear', book.id, 'nope')).status === 400);
  check('clearing removes the lot', (await call(t1, 'apiTeacherAudioClear', book.id, 'Audio Book')).status === 200 && (await call(t1, 'apiTeacherAudioList', book.id)).data.result.files.length === 0);
  const direct = await srv.rest(a, '/api/collections/audio_files/records');
  check('the audio collections are locked', direct.status === 403 || direct.status === 404, direct.status);
  const wrongKey = await fetch('http://127.0.0.1:8192/jobs', { method: 'POST', headers: { 'X-Audio-Key': 'wrong' }, body: '{}' });
  check('the listener refuses callers without the key', wrongKey.status === 404);
} catch (e) {
  console.log('FAIL test crashed: ' + (e.stack || e));
  failed++;
} finally {
  listener.kill();
  srv.stop();
  setTimeout(() => { try { fs.rmSync(cache, { recursive: true, force: true }); } catch (e) { /* later */ } }, 700);
}
console.log(failed ? '\n' + failed + ' check(s) failed' : '\nAll checks passed');
process.exit(failed ? 1 : 0);
