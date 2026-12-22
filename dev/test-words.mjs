// Checks the Phase 3 word tools: definitions, privacy of the lookup, the glossary and the teacher's heatmap.   node dev/test-words.mjs
import http from 'node:http';
import { startTestServer } from './test-lib.mjs';

let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};

// pretend Claude: suggests "gulls" and "reef"; "ghost" is not in the text and "Akira" is a name (must be dropped by the server)
const seen = [];
const fake = http.createServer((req, res) => {
  let raw = '';
  req.on('data', d => { raw += d; });
  req.on('end', () => {
    const body = JSON.parse(raw);
    seen.push(body);
    const only = /^Words to define: (.*)\n/.exec(body.messages[0].content);
    const words = only ? only[1].split(', ').map(w => ({ forms: [w], pos: 'noun', definition: 'A made-up meaning of ' + w + '.' }))
      : [{ forms: ['gull', 'gulls'], pos: 'noun', definition: 'A big sea bird.' }, { forms: ['reef'], pos: 'noun', definition: 'Rock or coral just under the water.' }, { forms: ['ghost'], pos: 'noun', definition: 'Not in the text.' }, { forms: ['two words'], pos: 'noun', definition: 'bad' }];
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ words: words }) }] }));
  });
});
await new Promise(r => fake.listen(8222, '127.0.0.1', r));
const srv = await startTestServer(8221, null, { env: { RA_AI_KEY: 'test-ai-key-0123456789abcdef0123456789', RA_AI_URL: 'http://127.0.0.1:8222' } });
const call = (token, name, ...args) => srv.rpc(token, name, ...args);

try {
  await srv.admin('/api/collections/teachers/records', { name: 'T1', email: 't1@test.example', password: 'teacher-pass-1', passwordConfirm: 'teacher-pass-1' });
  await srv.admin('/api/collections/teachers/records', { name: 'T2', email: 't2@test.example', password: 'teacher-pass-2', passwordConfirm: 'teacher-pass-2' });
  const t1 = await srv.signIn('teachers', 't1@test.example', 'teacher-pass-1');
  const t2 = await srv.signIn('teachers', 't2@test.example', 'teacher-pass-2');
  const c1 = (await call(t1, 'apiTeacherAddClass', 'Period 1')).data.result;
  const c2 = (await call(t1, 'apiTeacherAddClass', 'Period 2')).data.result;
  const alex = await srv.firstSignIn((await call(t1, 'apiTeacherAddStudents', c1.id, 'Alex Wahl')).data.result[0]);
  const cam = await srv.firstSignIn((await call(t1, 'apiTeacherAddStudents', c1.id, 'Cam Roy')).data.result[0]);
  const bea = await srv.firstSignIn((await call(t1, 'apiTeacherAddStudents', c2.id, 'Bea Lee')).data.result[0]);

  const book = (await call(t1, 'apiTeacherSaveBook', { title: 'Harbour' }, [
    { title: 'One', passages: ['The gulls circled the reef. Akira watched the gull land, "Look!" he said. The ghostly tide crept in.'] },
    { title: 'Two', passages: ['A secret chapter with the word lantern.'] },
  ])).data.result;
  const open = (await call(t1, 'apiTeacherBook', book.id)).data.result;
  const [ch1, ch2] = open.chapters;

  check('a student cannot list or save the word list', [401, 403].includes((await call(alex, 'apiTeacherVocab', book.id)).status) && [401, 403].includes((await call(alex, 'apiTeacherVocabSave', book.id, [{ word: 'x', definition: 'y' }])).status));
  check('another teacher cannot see my word list', (await call(t2, 'apiTeacherVocab', book.id)).status === 404);
  check('another teacher cannot save to my book', (await call(t2, 'apiTeacherVocabSave', book.id, [{ word: 'reef', definition: 'rocks' }])).status === 404);

  // --- teacher builds the word list
  const save = await call(t1, 'apiTeacherVocabSave', book.id, [{ word: 'Reef,', definition: 'Rock or coral just under the water.', pos: 'noun' }, { word: 'gull', definition: 'A big sea bird.' }]);
  check('words are saved (punctuation and capitals cleaned)', save.data.result.saved === 2, save.data);
  check('a word with no definition is refused', (await call(t1, 'apiTeacherVocabSave', book.id, [{ word: 'sea', definition: '  ' }])).status === 400);
  check('two words in one is refused', (await call(t1, 'apiTeacherVocabSave', book.id, [{ word: 'two words', definition: 'x' }])).status === 400);
  await call(t1, 'apiTeacherVocabSave', book.id, [{ word: 'reef', definition: 'A ridge of rock or coral.' }]);
  const list = (await call(t1, 'apiTeacherVocab', book.id)).data.result.words;
  check('saving a word again changes it (no duplicate)', list.length === 2 && list.find(v => v.word === 'reef').definition === 'A ridge of rock or coral.', list);

  // --- before any reading, a student gets nothing
  check('no definition when nothing is being read', (await call(alex, 'apiStudentDefine', 'reef')).status === 404);
  check('the glossary cannot be added to before a reading', (await call(alex, 'apiStudentGlossarySave', 'reef')).status === 404);

  // --- a live reading in period 1 only, chapter one
  await call(t1, 'apiTeacherStartSession', c1.id, ch1.id);
  const d1 = (await call(alex, 'apiStudentDefine', 'Gulls,')).data.result;
  check('a plural finds the definition of its base word', d1.found && d1.definition === 'A big sea bird.' && d1.word === 'gulls', d1);
  const d2 = (await call(alex, 'apiStudentDefine', 'reef')).data.result;
  check('an exact word finds its definition', d2.found && d2.definition === 'A ridge of rock or coral.', d2);
  const d3 = (await call(alex, 'apiStudentDefine', 'tide')).data.result;
  check('a word the teacher has not defined gets the dictionary meaning, marked as such', d3.found && d3.source === 'dictionary' && /sea/.test(d3.definition) && d3.definition.endsWith('.'), d3);
  check('a teacher definition is marked as the teacher\'s', d2.source === 'teacher' && d1.source === 'teacher');
  const d4 = (await call(alex, 'apiStudentDefine', 'circled')).data.result;
  check('an -ed word finds the dictionary meaning of its base', d4.found && d4.source === 'dictionary', d4);
  check('a name cannot be looked up', (await call(alex, 'apiStudentDefine', 'Akira')).status === 404);
  check('little words cannot be looked up', (await call(alex, 'apiStudentDefine', 'the')).status === 404 && (await call(alex, 'apiStudentDefine', 'and')).status === 404);
  check('little words and names cannot be kept either', (await call(alex, 'apiStudentGlossarySave', 'the')).status === 404 && (await call(alex, 'apiStudentGlossarySave', 'Akira')).status === 404);
  const sess = (await call(alex, 'apiStudentSession', '', '')).data.result;
  check('the page is told which words can be tapped', sess.tappable.includes('reef') && sess.tappable.includes('gulls') && !sess.tappable.includes('the') && !sess.tappable.includes('akira') && !sess.tappable.includes('lantern'), sess.tappable);
  await call(t1, 'apiTeacherVocabSave', book.id, [{ word: 'akira', definition: 'A girl in the story.' }]);
  check('a name the teacher defines can be tapped', (await call(alex, 'apiStudentDefine', 'Akira')).data.result.found === true);
  check('dictionary is on by default', (await call(t1, 'apiTeacherVocab', book.id)).data.result.dictionary === true);
  check('another teacher cannot switch my dictionary', (await call(t2, 'apiTeacherVocabDictionary', book.id, false)).status === 404);
  check('a student cannot switch the dictionary', [401, 403].includes((await call(alex, 'apiTeacherVocabDictionary', book.id, false)).status));
  check('a word from a chapter that is not released is refused', (await call(alex, 'apiStudentDefine', 'lantern')).status === 404);
  check('something that is not a word is refused', (await call(alex, 'apiStudentDefine', '12 345')).status === 400);
  check('a student of another class sees nothing', (await call(bea, 'apiStudentDefine', 'reef')).status === 404);
  check('a teacher is not a student', [401, 403].includes((await call(t1, 'apiStudentDefine', 'reef')).status));
  await call(cam, 'apiStudentDefine', 'tide');
  await call(alex, 'apiStudentDefine', 'tide');       // repeat within seconds: counted once

  // --- dictionary off: only the teacher's own words answer
  await call(t1, 'apiTeacherVocabDictionary', book.id, false);
  const off = (await call(alex, 'apiStudentDefine', 'tide')).data.result;
  check('with the dictionary off an undefined word has no help', off.found === false && off.source === '', off);
  check('with the dictionary off a teacher word still answers', (await call(alex, 'apiStudentDefine', 'reef')).data.result.found === true);
  await call(t1, 'apiTeacherVocabDictionary', book.id, true);

  // --- glossary is private to the student
  check('a word is kept', (await call(alex, 'apiStudentGlossarySave', 'reef')).data.result.saved === true);
  await call(alex, 'apiStudentGlossarySave', 'reef');
  const g = (await call(alex, 'apiStudentGlossary')).data.result;
  check('keeping a word twice keeps one', g.length === 1 && g[0].word === 'reef' && g[0].definition.length > 0 && g[0].book === 'Harbour', g);
  check('another student has an empty glossary', (await call(cam, 'apiStudentGlossary')).data.result.length === 0);
  check('define says the word is already kept', (await call(alex, 'apiStudentDefine', 'reef')).data.result.saved === true);
  check('a student cannot remove another student\'s word', (await call(cam, 'apiStudentGlossaryRemove', g[0].id)).status === 404);
  check('a word is removed', (await call(alex, 'apiStudentGlossaryRemove', g[0].id)).data.result === true && (await call(alex, 'apiStudentGlossary')).data.result.length === 0);

  // --- heatmap
  const heat = (await call(t1, 'apiTeacherLookups', c1.id, ch1.id)).data.result;
  const tide = heat.find(r => r.word === 'tide');
  check('heatmap: tide looked up by two students, counted once each', tide && tide.students === 2 && tide.count === 2 && tide.defined === false, heat);
  check('heatmap: a defined word is marked defined', heat.find(r => r.word === 'reef').defined === true, heat);
  check('heatmap: the most students come first', heat[0].word === 'tide', heat);
  check('heatmap: nothing from the other class leaks', (await call(t1, 'apiTeacherLookups', c2.id, '')).data.result.length === 0);
  check('another teacher cannot read my heatmap', (await call(t2, 'apiTeacherLookups', c1.id, '')).status === 404);
  check('a student cannot read the heatmap', [401, 403].includes((await call(alex, 'apiTeacherLookups', c1.id, '')).status));

  // --- AI suggestions: teacher-side, only real single words from the chapter, no student data sent
  const ai = await call(t1, 'apiTeacherAiVocab', book.id, ch1.id, null);
  const sug = ai.data.result && ai.data.result.suggestions;
  check('AI suggestions come back', ai.status === 200 && Array.isArray(sug), ai.data);
  check('AI suggestions skip words already defined', sug && !sug.some(s => s.forms.includes('reef') || s.forms.includes('gull')), sug);
  check('AI suggestions drop words not in the text and two-word entries', sug && !sug.some(s => s.forms.includes('ghost')), sug);
  const only = await call(t1, 'apiTeacherAiVocab', book.id, ch1.id, ['tide', 'lantern']);
  check('defining named words only offers the ones in the chapter', only.data.result.suggestions.length === 1 && only.data.result.suggestions[0].forms[0] === 'tide', only.data);
  const sent = JSON.stringify(seen);
  check('nothing about students went to the AI', !/Alex|Cam|Bea|Period/.test(sent) && seen.length >= 2);
  check('a student cannot ask the AI', [401, 403].includes((await call(alex, 'apiTeacherAiVocab', book.id, ch1.id, null)).status));
  check('another teacher cannot ask the AI about my book', (await call(t2, 'apiTeacherAiVocab', book.id, ch1.id, null)).status === 404);

  // --- removing
  const reefId = list.find(v => v.word === 'reef').id;
  check('another teacher cannot remove my word', (await call(t2, 'apiTeacherVocabDelete', book.id, reefId)).status === 404);
  check('a word is removed from the list', (await call(t1, 'apiTeacherVocabDelete', book.id, reefId)).data.result === true && (await call(t1, 'apiTeacherVocab', book.id)).data.result.words.every(v => v.word !== 'reef'));

  // --- deleting the book clears its words, lookups and glossary
  await call(alex, 'apiStudentGlossarySave', 'gull');
  await call(t1, 'apiTeacherEndSession', c1.id).catch(() => {});
  const del = await call(t1, 'apiTeacherDeleteBook', book.id, 'Harbour');
  check('deleting the book works', del.status === 200, del.data);
  check('its words go with it', (await srv.admin('/api/collections/vocab/records')).items.length === 0);
  check('its glossary goes with it', (await srv.admin('/api/collections/glossary/records')).items.length === 0);
} catch (err) {
  console.error(err);
  failed++;
} finally {
  srv.stop();
  fake.close();
}
console.log(failed ? '\n' + failed + ' check(s) FAILED' : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
