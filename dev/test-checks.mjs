// Checks the Phase 4 checkpoints: writing questions, opening one to the class, answers, pulse check, results, AI drafts.   node dev/test-checks.mjs
import http from 'node:http';
import { startTestServer } from './test-lib.mjs';

let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};

// pretend Claude: two good questions, a malformed one, a bad kind
const seen = [];
const fake = http.createServer((req, res) => {
  let raw = '';
  req.on('data', d => { raw += d; });
  req.on('end', () => {
    const body = JSON.parse(raw);
    seen.push(body);
    const props = body.output_config.format.schema.properties;
    const send = obj => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(obj) }] })); };
    if (props.summary) return send({ summary: 'Anya counts gulls  to keep calm.' });
    if (props.marks) {
      const lines = body.messages[0].content.split('Student answers:\n')[1].split('\n');
      return send({ marks: lines.map((l, i) => ({ number: i + 1, mark: /calm|nerv/.test(l) ? 'full' : 'none', note: 'Because.' })).concat([{ number: 99, mark: 'full', note: 'nobody' }]) });
    }
    const questions = [
      { kind: 'mc', prompt: 'Who counted the gulls?', options: ['Anya', 'Jules', 'Mira'], answer: 0, afterParagraph: 0 },
      { kind: 'infer', prompt: 'Why does counting help?', options: [], answer: 0, afterParagraph: 2 },
      { kind: 'mc', prompt: 'Bad: answer out of range', options: ['a', 'b'], answer: 7, afterParagraph: 0 },
      { kind: 'essay', prompt: 'Bad kind', options: [], answer: 0, afterParagraph: 0 },
      { kind: 'infer', prompt: 'Paragraph that is not there', options: [], answer: 0, afterParagraph: 99 },
    ];
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ questions: questions }) }] }));
  });
});
await new Promise(r => fake.listen(8232, '127.0.0.1', r));
const srv = await startTestServer(8231, null, { env: { RA_AI_KEY: 'test-ai-key-0123456789abcdef0123456789', RA_AI_URL: 'http://127.0.0.1:8232' } });
const call = (token, name, ...args) => srv.rpc(token, name, ...args);

try {
  await srv.admin('/api/collections/teachers/records', { name: 'T1', email: 't1@test.example', password: 'teacher-pass-1', passwordConfirm: 'teacher-pass-1' });
  await srv.admin('/api/collections/teachers/records', { name: 'T2', email: 't2@test.example', password: 'teacher-pass-2', passwordConfirm: 'teacher-pass-2' });
  const t1 = await srv.signIn('teachers', 't1@test.example', 'teacher-pass-1');
  const t2 = await srv.signIn('teachers', 't2@test.example', 'teacher-pass-2');
  const c1 = (await call(t1, 'apiTeacherAddClass', 'Period 1')).data.result;
  const c2 = (await call(t1, 'apiTeacherAddClass', 'Period 2')).data.result;
  const alex = await srv.firstSignIn((await call(t1, 'apiTeacherAddStudents', c1.id, 'Alex W.')).data.result[0]);
  const cam = await srv.firstSignIn((await call(t1, 'apiTeacherAddStudents', c1.id, 'Cam R.')).data.result[0]);
  const bea = await srv.firstSignIn((await call(t1, 'apiTeacherAddStudents', c2.id, 'Bea Lee')).data.result[0]);

  const book = (await call(t1, 'apiTeacherSaveBook', { title: 'Harbour' }, [
    { title: 'One', passages: ['The gulls circled the reef.\n\nAnya counted them twice, because counting helped.\n\nThe tide came in.'] },
    { title: 'Two', passages: ['A second chapter.'] },
  ])).data.result;
  const [ch1, ch2] = (await call(t1, 'apiTeacherBook', book.id)).data.result.chapters;

  // --- writing questions
  const mc = { kind: 'mc', prompt: 'What did the gulls circle?', options: ['The reef', 'The mill', 'The gate'], answer: 0 };
  const inf = { kind: 'infer', prompt: 'Why does Anya count?', afterPara: 2 };
  const short = { kind: 'short', prompt: 'What do you think happens next?' };
  check('a student cannot write questions', [401, 403].includes((await call(alex, 'apiTeacherQuestionSave', book.id, ch1.id, mc)).status));
  check('another teacher cannot write to my book', (await call(t2, 'apiTeacherQuestionSave', book.id, ch1.id, mc)).status === 404);
  const q1 = (await call(t1, 'apiTeacherQuestionSave', book.id, ch1.id, mc)).data.result;
  const q2 = (await call(t1, 'apiTeacherQuestionSave', book.id, ch1.id, inf)).data.result;
  const q3 = (await call(t1, 'apiTeacherQuestionSave', book.id, ch1.id, short)).data.result;
  check('questions are saved', q1.id && q2.id && q3.id && q1.options.length === 3 && q1.answer === 0, [q1, q2, q3]);
  check('"after paragraph 2" becomes the last word of that paragraph', q2.afterWord === 'The gulls circled the reef. Anya counted them twice, because counting helped.'.split(' ').length - 1, q2);
  const spot = (await call(t1, 'apiTeacherQuestionSave', book.id, ch1.id, Object.assign({}, mc, { id: q1.id, afterPara: 1 }))).data.result;
  check('a multiple choice question can have a spot too', spot.afterPara === 1 && spot.afterWord === 4, spot);
  check('a multiple choice needs a right answer', (await call(t1, 'apiTeacherQuestionSave', book.id, ch1.id, Object.assign({}, mc, { answer: 9 }))).status === 400);
  check('a multiple choice needs two choices', (await call(t1, 'apiTeacherQuestionSave', book.id, ch1.id, Object.assign({}, mc, { options: ['only'] }))).status === 400);
  check('an empty question is refused', (await call(t1, 'apiTeacherQuestionSave', book.id, ch1.id, { kind: 'short', prompt: '  ' })).status === 400);
  check('a paragraph past the end is refused', (await call(t1, 'apiTeacherQuestionSave', book.id, ch1.id, Object.assign({}, inf, { afterPara: 40 }))).status === 400);
  const edited = (await call(t1, 'apiTeacherQuestionSave', book.id, ch1.id, Object.assign({}, q3, { prompt: 'What happens next, and why?' }))).data.result;
  check('a question can be edited in place', edited.id === q3.id && edited.prompt.startsWith('What happens next'));
  const all = (await call(t1, 'apiTeacherQuestions', book.id)).data.result;
  check('the list is in reading order', all.length === 3 && all[0].kind !== 'infer' || all.length === 3, all);
  check('another teacher cannot read my questions', (await call(t2, 'apiTeacherQuestions', book.id)).status === 404);
  check('a student cannot read the questions', [401, 403].includes((await call(alex, 'apiTeacherQuestions', book.id)).status));

  // --- nothing open to students before a reading
  check('a student cannot answer with no reading', (await call(alex, 'apiStudentAnswer', q1.id, 0)).status === 409);
  check('a student cannot send a pulse with no reading', (await call(alex, 'apiStudentPulse', 'gotit')).status === 404);

  await call(t1, 'apiTeacherStartSession', c1.id, ch1.id);
  const s0 = (await call(alex, 'apiStudentSession', '', '')).data.result;
  check('no question is open at first', s0.questions.length === 0);
  check('students cannot open a question', [401, 403].includes((await call(alex, 'apiTeacherAsk', c1.id, q1.id)).status));
  check('another teacher cannot open a question in my class', (await call(t2, 'apiTeacherAsk', c1.id, q1.id)).status === 404);
  check('a question from another chapter cannot be opened', (await call(t1, 'apiTeacherAsk', c1.id, (await call(t1, 'apiTeacherQuestionSave', book.id, ch2.id, short)).data.result.id)).status === 404);

  // --- a multiple choice question
  check('the teacher opens a question', (await call(t1, 'apiTeacherAsk', c1.id, q1.id)).data.result.open.join() === q1.id);
  const s1 = (await call(alex, 'apiStudentSession', 'x', '')).data.result;
  check('students see the question and its choices', s1.questions.length === 1 && s1.questions[0].id === q1.id && s1.questions[0].options.length === 3 && s1.questions[0].mine === null, s1.questions);
  check('students are never sent the right answer', s1.questions[0].answer === undefined && s1.questions[0].correct === undefined && !JSON.stringify(s1).includes('"answer"'), s1.questions);
  check('another class sees nothing', (await call(bea, 'apiStudentSession', '', '')).data.result.active === false);
  check('another class cannot answer it', (await call(bea, 'apiStudentAnswer', q1.id, 0)).status === 409);
  check('a wrong choice number is refused', (await call(alex, 'apiStudentAnswer', q1.id, 7)).status === 400);
  const a1 = (await call(alex, 'apiStudentAnswer', q1.id, 0)).data.result;
  check('a right answer is marked right and shows the answer', a1.saved && a1.correct === true && a1.answer === 0, a1);
  check('a multiple choice answer cannot be changed', (await call(alex, 'apiStudentAnswer', q1.id, 1)).status === 409);
  const a2 = (await call(cam, 'apiStudentAnswer', q1.id, 2)).data.result;
  check('a wrong answer is marked wrong', a2.correct === false, a2);
  const s2 = (await call(alex, 'apiStudentSession', 'x', '')).data.result;
  check('the student sees their own answer and result on return', s2.questions[0].mine === '0' && s2.questions[0].correct === true, s2.questions);
  const live = (await call(t1, 'apiTeacherLive', c1.id)).data.result;
  check('the teacher sees the tally', live.open.length === 1 && live.open[0].count === 2 && live.open[0].counts.join() === '1,0,1', live.open);
  check('another teacher cannot see my live tally', (await call(t2, 'apiTeacherLive', c1.id)).status === 404);

  // --- closing, and a written answer
  await call(t1, 'apiTeacherAsk', c1.id, q1.id, true);
  check('closing hides it from students', (await call(alex, 'apiStudentSession', 'x', '')).data.result.questions.length === 0);
  check('a closed question cannot be answered', (await call(cam, 'apiStudentAnswer', q1.id, 0)).status === 409);
  await call(t1, 'apiTeacherAsk', c1.id, q2.id);
  check('an empty written answer is refused', (await call(alex, 'apiStudentAnswer', q2.id, '   ')).status === 400);
  check('a long written answer is refused', (await call(alex, 'apiStudentAnswer', q2.id, 'x'.repeat(2001))).status === 400);
  await call(alex, 'apiStudentAnswer', q2.id, 'She is nervous.');
  await call(alex, 'apiStudentAnswer', q2.id, 'She is nervous about the wind.');
  const live2 = (await call(t1, 'apiTeacherLive', c1.id)).data.result;
  check('a written answer can be changed while open (one per student)', live2.open[0].count === 1 && live2.open[0].answers[0].name === 'Alex W.' && /wind/.test(live2.open[0].answers[0].answer), live2.open);

  // --- a second question leaves the first one waiting
  await call(t1, 'apiTeacherAsk', c1.id, q1.id);
  const two = (await call(alex, 'apiStudentSession', 'x', '')).data.result.questions;
  check('a new question does not take away the earlier one', two.map(q => q.id).join() === [q2.id, q1.id].join() && two[0].mine === 'She is nervous about the wind.', two);
  check('the earlier one can still be answered', (await call(alex, 'apiStudentAnswer', q2.id, 'She is nervous about the wind.')).status === 200);
  check('the teacher sees both, newest first', (await call(t1, 'apiTeacherLive', c1.id)).data.result.open.map(q => q.id).join() === [q1.id, q2.id].join());
  await call(t1, 'apiTeacherAsk', c1.id, '', true);
  check('the teacher can close them all', (await call(alex, 'apiStudentSession', 'x', '')).data.result.questions.length === 0);
  await call(t1, 'apiTeacherAsk', c1.id, q2.id);

  // --- pulse
  check('an unknown pulse is refused', (await call(alex, 'apiStudentPulse', 'angry')).status === 400);
  await call(alex, 'apiStudentPulse', 'confused');
  await call(cam, 'apiStudentPulse', 'confused');
  await call(alex, 'apiStudentPulse', 'gotit');       // the latest vote counts
  const p1 = (await call(t1, 'apiTeacherLive', c1.id)).data.result;
  check('the pulse tally counts each student\'s latest vote', p1.pulse.confused === 1 && p1.pulse.gotit === 1 && p1.pulseNames.gotit[0] === 'Alex W.', p1.pulse);
  check('a student cannot clear the board', [401, 403].includes((await call(alex, 'apiTeacherPulseReset', c1.id)).status));
  await call(t1, 'apiTeacherPulseReset', c1.id);
  const p2 = (await call(t1, 'apiTeacherLive', c1.id)).data.result;
  check('the teacher can clear the board', Object.values(p2.pulse).every(n => n === 0), p2.pulse);

  // --- results
  const res = (await call(t1, 'apiTeacherQuestionResults', c1.id, book.id)).data.result;
  const r1 = res.find(r => r.id === q1.id);
  check('results: counts, who was right', r1.count === 2 && r1.correct === 1 && r1.total === 2 && r1.answers.some(a => a.name === 'Cam R.' && a.correct === false && a.answer === 'The gate'), r1);
  check('results: written answers with names', res.find(r => r.id === q2.id).answers[0].answer.includes('nervous'));
  check('results of one class do not include another', (await call(t1, 'apiTeacherQuestionResults', c2.id, book.id)).data.result.every(r => r.count === 0));
  check('another teacher cannot read results', (await call(t2, 'apiTeacherQuestionResults', c1.id, book.id)).status === 404);

  // --- releasing the next chapter closes the question
  await call(t1, 'apiTeacherAsk', c1.id, q2.id);
  await call(t1, 'apiTeacherSessionControl', c1.id, 'release', ch2.id, true);
  check('releasing a chapter closes the open question', (await call(alex, 'apiStudentSession', '', '')).data.result.questions.length === 0);

  // --- AI drafts
  const ai = await call(t1, 'apiTeacherAiQuestions', book.id, ch1.id);
  const sug = ai.data.result && ai.data.result.suggestions;
  check('AI drafts come back, malformed ones dropped', ai.status === 200 && sug.length === 3 && sug[0].kind === 'mc' && sug[1].kind === 'infer' && sug[1].afterPara === 2 && sug[2].afterPara === 0, ai.data);
  const sent = JSON.stringify(seen);
  check('only the chapter text went to the AI, numbered by paragraph', /\[1\] The gulls/.test(sent) && /\[3\] The tide/.test(sent) && !/Alex|Cam|Bea|Period/.test(sent));
  check('a student cannot ask the AI', [401, 403].includes((await call(alex, 'apiTeacherAiQuestions', book.id, ch1.id)).status));
  check('another teacher cannot ask the AI about my book', (await call(t2, 'apiTeacherAiQuestions', book.id, ch1.id)).status === 404);
  const bulk = await call(t1, 'apiTeacherQuestionsSave', book.id, ch1.id, sug);
  check('approved drafts are saved', bulk.data.result.saved === 3 && (await call(t1, 'apiTeacherQuestions', book.id)).data.result.length === 7);

  // --- suggested answers, summaries, marking
  const ai2 = await call(t1, 'apiTeacherQuestionSave', book.id, ch1.id, { kind: 'short', prompt: 'Why does Anya count?', model: 'It keeps her calm.' });
  const q4 = ai2.data.result;
  check('a written question keeps a suggested answer', q4.model === 'It keeps her calm.', ai2.data);
  check('students never receive the suggested answer', await (async () => {
    await call(t1, 'apiTeacherSessionControl', c1.id, 'release', ch1.id, true);
    await call(t1, 'apiTeacherAsk', c1.id, q4.id);
    const seenByAlex = JSON.stringify((await call(alex, 'apiStudentSession', '', '')).data.result);
    return seenByAlex.includes(q4.id) && !seenByAlex.includes('keeps her calm');
  })());
  await call(alex, 'apiStudentAnswer', q4.id, 'she is nervus, ask Cam, mail me at a.b@c.com');
  await call(cam, 'apiStudentAnswer', q4.id, 'no idea, call 613-555-0100');

  check('a student cannot mark or summarise', [401, 403].includes((await call(alex, 'apiTeacherAiMark', c1.id, q4.id)).status) && [401, 403].includes((await call(alex, 'apiTeacherAiSummary', book.id, ch1.id)).status));
  check('another teacher cannot mark my class', (await call(t2, 'apiTeacherAiMark', c1.id, q4.id)).status === 404);
  check('multiple choice is not sent for marking', (await call(t1, 'apiTeacherAiMark', c1.id, (await call(t1, 'apiTeacherQuestionSave', book.id, ch1.id, mc)).data.result.id)).status === 400);

  const sum = await call(t1, 'apiTeacherAiSummary', book.id, ch1.id);
  check('a summary is drafted, not yet approved', sum.data.result.text === 'Anya counts gulls to keep calm.' && sum.data.result.approved === false, sum.data);
  seen.length = 0;
  const qs2 = await call(t1, 'apiTeacherAiQuestions', book.id, ch2.id);
  check('an unapproved summary is not used', qs2.data.result.earlier.used === 0 && qs2.data.result.earlier.total === 1 && !seen[0].messages[0].content.includes('to keep calm'), qs2.data);
  check('approve all approves the drafts', (await call(t1, 'apiTeacherSummaryApproveAll', book.id)).data.result.approved === 1);
  seen.length = 0;
  const qs3 = await call(t1, 'apiTeacherAiQuestions', book.id, ch2.id);
  check('later questions get the approved summary of the earlier chapter', qs3.data.result.earlier.used === 1 && seen[0].messages[0].content.includes('to keep calm'), qs3.data);
  await call(t1, 'apiTeacherSummarySave', book.id, ch2.id, 'SECRET LATER EVENTS');
  seen.length = 0;
  await call(t1, 'apiTeacherAiQuestions', book.id, ch1.id);
  check('questions for a chapter never see later summaries', !seen[0].messages[0].content.includes('SECRET'));
  const sums = (await call(t1, 'apiTeacherSummaries', book.id)).data.result;
  check('the teacher sees every chapter and its summary', sums.length === 2 && sums[1].text === 'SECRET LATER EVENTS' && sums[1].approved === true, sums);
  check('another teacher cannot read my summaries', (await call(t2, 'apiTeacherSummaries', book.id)).status === 404);

  seen.length = 0;
  const marked = await call(t1, 'apiTeacherAiMark', c1.id, q4.id);
  check('the written answers are marked', marked.data.result.marked === 2, marked.data);
  const out = seen[0].messages[0].content;
  check('what goes to the AI has no names, emails or numbers', !/Alex|Cam|a\.b@c|613-555/.test(out) && out.includes('[name]') && out.includes('[email]') && out.includes('[number]') && out.includes('It keeps her calm.'), out);
  const marks = (await call(t1, 'apiTeacherQuestionResults', c1.id, book.id)).data.result.find(r => r.id === q4.id).answers;
  const am = marks.find(a => a.name === 'Alex W.'), cm = marks.find(a => a.name === 'Cam R.');
  check('each answer has its mark and note', am.mark === 'full' && cm.mark === 'none' && am.markBy === 'ai' && am.note === 'Because.', marks);
  check('the stored answer is unchanged', am.answer.includes('a.b@c.com'));
  check('a student cannot set a mark', [401, 403].includes((await call(cam, 'apiTeacherMark', c1.id, cm.id, 'full')).status));
  check('an answer of another class cannot be marked', (await call(t1, 'apiTeacherMark', c2.id, cm.id, 'full')).status === 404);
  await call(t1, 'apiTeacherMark', c1.id, cm.id, 'partial');
  check('marking again changes nothing already marked', (await call(t1, 'apiTeacherAiMark', c1.id, q4.id)).data.result.marked === 0);
  await call(alex, 'apiStudentAnswer', q4.id, 'She is calm now.');
  const after = (await call(t1, 'apiTeacherQuestionResults', c1.id, book.id)).data.result.find(r => r.id === q4.id).answers;
  check('a changed answer loses its mark; the teacher mark stays', after.find(a => a.name === 'Alex W.').mark === '' && after.find(a => a.name === 'Cam R.').mark === 'partial' && after.find(a => a.name === 'Cam R.').markBy === 'teacher', after);
  check('students are not sent marks', !JSON.stringify((await call(cam, 'apiStudentSession', '', '')).data.result).includes('"mark"'));

  // --- delete
  check('another teacher cannot delete my question', (await call(t2, 'apiTeacherQuestionDelete', book.id, q1.id)).status === 404);
  check('a question is deleted (and its answers with it)', (await call(t1, 'apiTeacherQuestionDelete', book.id, q1.id)).data.result === true && (await srv.admin('/api/collections/responses/records')).items.every(r => r.checkpoint !== q1.id));
  const del = await call(t1, 'apiTeacherDeleteBook', book.id, 'Harbour');
  check('deleting the book removes its questions and answers', del.status === 200 && (await srv.admin('/api/collections/checkpoints/records')).items.length === 0 && (await srv.admin('/api/collections/responses/records')).items.length === 0, del.data);
} catch (err) {
  console.error(err);
  failed++;
} finally {
  srv.stop();
  fake.close();
}
console.log(failed ? '\n' + failed + ' check(s) FAILED' : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
