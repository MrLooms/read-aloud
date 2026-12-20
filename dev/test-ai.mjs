// Checks the AI clean-up of scanned text against a pretend Claude API (nothing real is called).   node dev/test-ai.mjs
import http from 'node:http';
import { startTestServer } from './test-lib.mjs';

let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};

// The pretend API: fixes "rn" in the word "rnorning", and misbehaves when asked to.
const seen = [];
const fake = http.createServer((req, res) => {
  let raw = '';
  req.on('data', d => { raw += d; });
  req.on('end', () => {
    const body = JSON.parse(raw);
    seen.push({ headers: req.headers, body: body });
    if (body.output_config.format.schema.properties.chapters) {           // finding chapter breaks
      seen[seen.length - 1].breaks = true;
      const text = body.messages[0].content;
      if (req.headers['x-api-key'] === 'rejected-key-0123456789abcdef') { res.statusCode = 401; return res.end('{}'); }
      const rows = text.split('\n').filter(l => /^\d+\|\d+\|/.test(l)).map(l => { const [i, w, ...t] = l.split('|'); return { i: Number(i), t: t.join('|') }; });
      let found = rows.filter(r => /^(part|chapter) \S+/i.test(r.t)).map(r => ({ start: r.i, body: r.i + 1, title: r.t, story: true }));
      if (text.includes('BADORDER')) found = found.reverse().concat([{ start: 99999, body: 100000, title: 'Nowhere', story: true }, { start: 1.5, body: 2, title: 'Odd', story: true }]);
      return res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ chapters: found }) }] }));
    }
    const paras = JSON.parse(body.messages[0].content);
    const reply = (obj, stop) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ stop_reason: stop || 'end_turn', content: [{ type: 'text', text: JSON.stringify(obj) }] })); };
    if (req.headers['x-api-key'] === 'rejected-key-0123456789abcdef') { res.statusCode = 401; return res.end('{}'); }
    if (paras.some(p => p.includes('BADCOUNT'))) return reply({ paragraphs: paras.slice(1) });
    if (paras.some(p => p.includes('REFUSE'))) return reply({ paragraphs: [] }, 'refusal');
    if (paras.some(p => p.includes('REWRITE'))) return reply({ paragraphs: paras.map(p => (p.includes('REWRITE') ? 'Something completely different and much shorter.' : p.replace(/rnorning/g, 'morning'))) });
    reply({ paragraphs: paras.map(p => p.replace(/rnorning/g, 'morning').replace(/Chaptcr/g, 'Chapter')) });
  });
});
await new Promise(r => fake.listen(8212, '127.0.0.1', r));

const good = await startTestServer(8211, null, { env: { RA_AI_KEY: 'test-ai-key-0123456789abcdef0123456789', RA_AI_URL: 'http://127.0.0.1:8212' } });
const rejected = await startTestServer(8213, null, { env: { RA_AI_KEY: 'rejected-key-0123456789abcdef', RA_AI_URL: 'http://127.0.0.1:8212' } });
const off = await startTestServer(8214);
const down = await startTestServer(8215, null, { env: { RA_AI_KEY: 'test-ai-key-0123456789abcdef0123456789', RA_AI_URL: 'http://127.0.0.1:1' } });

try {
  const tokens = {};
  for (const s of [good, rejected, off, down]) {
    await s.admin('/api/collections/teachers/records', { name: 'T', email: 't@test.example', password: 'teacher-pass-1', passwordConfirm: 'teacher-pass-1' });
    tokens[s.base] = await s.signIn('teachers', 't@test.example', 'teacher-pass-1');
  }
  const t = tokens[good.base];
  const cls = (await good.rpc(t, 'apiTeacherAddClass', 'Period 1')).data.result;
  const student = await good.firstSignIn((await good.rpc(t, 'apiTeacherAddStudents', cls.id, 'Alex Wahl')).data.result[0]);

  check('ready: true when a key is set', (await good.rpc(t, 'apiTeacherAiReady')).data.result.ready === true);
  check('ready: false with no key', (await off.rpc(tokens[off.base], 'apiTeacherAiReady')).data.result.ready === false);
  check('a student cannot use it', [401, 403].includes((await good.rpc(student, 'apiTeacherAiTidy', ['Hello there.'])).status));
  check('a student cannot ask if it is ready', [401, 403].includes((await good.rpc(student, 'apiTeacherAiReady')).status));

  const input = ['Chaptcr 1', 'It was a cold rnorning in the town.', 'She said, "Hello," and left.'];
  const ok = await good.rpc(t, 'apiTeacherAiTidy', input);
  const r = ok.data && ok.data.result;
  check('fixes are applied', ok.status === 200 && r.paragraphs[0] === 'Chapter 1' && r.paragraphs[1] === 'It was a cold morning in the town.' && r.paragraphs[2] === input[2], ok.data);
  check('it reports what changed', r.changed === 2 && r.kept === 1 && r.ok === true, r);
  const sent = seen[seen.length - 1];
  check('uses Haiku, the key, no sampling settings, no thinking budget', sent.body.model === 'claude-haiku-5-5' && sent.headers['x-api-key'] === 'test-ai-key-0123456789abcdef0123456789' && !('temperature' in sent.body) && sent.body.thinking.type === 'disabled', sent.body);
  check('asks for a JSON answer by schema', sent.body.output_config && sent.body.output_config.format.type === 'json_schema');
  check('only the paragraphs are sent, nothing about the teacher or students', !/t@test|Alex|Period/.test(JSON.stringify(sent.body)));

  const wrongCount = await good.rpc(t, 'apiTeacherAiTidy', ['BADCOUNT one.', 'Two rnorning.']);
  check('a wrong paragraph count leaves the text untouched', wrongCount.status === 200 && wrongCount.data.result.ok === false && wrongCount.data.result.paragraphs[1] === 'Two rnorning.', wrongCount.data);
  const refused = await good.rpc(t, 'apiTeacherAiTidy', ['REFUSE this.']);
  check('a refusal leaves the text untouched', refused.status === 200 && refused.data.result.ok === false && refused.data.result.paragraphs[0] === 'REFUSE this.', refused.data);
  const rewrite = await good.rpc(t, 'apiTeacherAiTidy', ['REWRITE this long paragraph of the story that the model must not shorten at all.', 'Fine rnorning.']);
  check('a rewrite that is too different is not accepted, other fixes are', rewrite.data.result.paragraphs[0].startsWith('REWRITE this long') && rewrite.data.result.paragraphs[1] === 'Fine morning.', rewrite.data);

  // --- finding chapters
  const rows = ['0|3|The Harbour Counters', '1|2|THE HARBOUR, MORNING', '2|2|PART I', '3|40|Mira walked toward the old mill.', '4|2|PART II', '5|40|Anya counted gulls.'];
  const ch = await good.rpc(t, 'apiTeacherAiChapters', rows, 'Part');
  check('chapter breaks come back in order', ch.status === 200 && ch.data.result.ok && ch.data.result.chapters.map(c => c.title).join('|') === 'PART I|PART II' && ch.data.result.chapters[0].body === 3, ch.data);
  const chSent = seen[seen.length - 1];
  check('only short opening lines are sent, with the teacher\'s hint', chSent.breaks === true && /Teacher's hint: headings start with "Part"/.test(chSent.body.messages[0].content) && !/Alex|t@test/.test(chSent.body.messages[0].content));
  const odd = await good.rpc(t, 'apiTeacherAiChapters', rows.concat(['6|1|BADORDER']));
  check('answers out of order, out of range or not whole numbers are dropped', odd.status === 200 && odd.data.result.chapters.length === 1 && odd.data.result.chapters[0].title === 'PART II' ? true : odd.data.result.chapters.every((c, i, a) => (!i || c.start > a[i - 1].start) && c.body < 7 && Number.isInteger(c.start)), odd.data);
  check('a student cannot ask for chapters', [401, 403].includes((await good.rpc(student, 'apiTeacherAiChapters', rows)).status));
  check('chapters: too many lines is refused', (await good.rpc(t, 'apiTeacherAiChapters', Array(1501).fill('0|1|x'))).status === 400);
  check('chapters: with no key it says so', (await off.rpc(tokens[off.base], 'apiTeacherAiChapters', rows)).status === 503);

  check('no paragraphs is refused', (await good.rpc(t, 'apiTeacherAiTidy', [])).status === 400);
  check('too many paragraphs is refused', (await good.rpc(t, 'apiTeacherAiTidy', Array(81).fill('word'))).status === 400);
  check('too much text is refused', (await good.rpc(t, 'apiTeacherAiTidy', ['x'.repeat(25000)])).status === 400);
  check('with no key it says so', (await off.rpc(tokens[off.base], 'apiTeacherAiTidy', ['Hello.'])).status === 503);
  const bad = await rejected.rpc(tokens[rejected.base], 'apiTeacherAiTidy', ['Hello.']);
  check('a rejected key gives a message about ai-key.txt', bad.status === 503 && /ai-key/.test(bad.data.message), bad.data);
  const gone = await down.rpc(tokens[down.base], 'apiTeacherAiTidy', ['Hello.']);
  check('an unreachable service gives a plain message', gone.status === 503 && /could not be reached/.test(gone.data.message), gone.data);
} finally {
  for (const s of [good, rejected, off, down]) s.stop();
  fake.close();
}
console.log(failed ? '\n' + failed + ' checks failed' : '\nAll checks passed');
process.exit(failed ? 1 : 0);
