// The class report: what each student in a class has done, across readings. Only that class's teacher reads it.
// Nothing here is sent to the AI or anywhere outside the server.

const ra = require(`${__hooks}/ra_lib.js`);
const { list } = ra;

// "2026-12-22 14:03:00.000Z" (how PocketBase writes its dates) in milliseconds
const stamp = rec => Date.parse(rec.getString('created').replace(' ', 'T')) || 0;

const API = {
  // since: only what happened after this time (ms); 0 for everything that is still kept.
  apiTeacherReport: (ctx, classId, since) => {
    const cls = ra.ownClass(ctx, classId);
    const from = Math.max(0, Number(since) || 0);
    const db = ctx.db;
    const now = Date.now();
    const students = list(db, 'students', 'class = {:c}', { c: cls.id }, 'name').map(s => ({
      id: s.id, name: s.getString('name'), username: s.getString('username'),
      answers: [], comments: [], tracked: [], reactions: {}, words: [], away: [], sketches: 0,
    }));
    const byId = {};
    students.forEach(s => { byId[s.id] = s; });
    // every table below holds rows by class and student; a student who has left the class is skipped
    const each = (table, sort, when, take) => list(db, table, 'class = {:c}', { c: cls.id }, sort).forEach(r => {
      const s = byId[r.getString('student')];
      const ts = when(r);
      if (s && ts >= from) take(s, r, ts);
    });

    const questions = {}, chapters = {};
    const chapterName = id => {
      if (!(id in chapters)) { const c = ra.find(db, 'chapters', 'id = {:id}', { id: id }); chapters[id] = c ? c.getString('title') : ''; }
      return chapters[id];
    };
    const questionOf = id => {
      if (!(id in questions)) {
        const q = ra.find(db, 'checkpoints', 'id = {:id}', { id: id });
        let options = [];
        try { options = JSON.parse(q.getString('options') || '[]'); } catch (e) { /* none */ }
        questions[id] = q ? { prompt: q.getString('prompt'), mc: q.getString('kind') === 'mc', options: options, chapter: chapterName(q.getString('chapter')) } : null;
      }
      return questions[id];
    };

    each('responses', 'created', stamp, (s, r, ts) => {
      const q = questionOf(r.getString('checkpoint'));
      if (!q) return;
      s.answers.push({
        ts: ts, chapter: q.chapter, question: q.prompt, mc: q.mc,
        answer: q.mc ? String(q.options[Number(r.getString('answer'))] || '') : r.getString('answer'),
        correct: q.mc && r.getBool('correct'), mark: q.mc ? '' : r.getString('mark'),
      });
    });
    each('comments', 'ts', r => r.getFloat('ts'), (s, r, ts) => s.comments.push({ ts: ts, body: r.getString('body'), quote: r.getString('quote') }));
    each('tracker', 'ts', r => r.getFloat('ts'), (s, r, ts) => s.tracked.push({ ts: ts, kind: r.getString('kind'), name: r.getString('name'), note: r.getString('note'), chapter: r.getString('chapter') }));
    each('reactions', 'ts', r => r.getFloat('ts'), (s, r) => { const k = r.getString('kind'); s.reactions[k] = (s.reactions[k] || 0) + 1; });
    each('lookups', 'created', stamp, (s, r) => { const w = r.getString('word'); if (s.words.indexOf(w) < 0) s.words.push(w); });
    each('sketches', 'ts', r => r.getFloat('ts'), s => { s.sketches++; });
    each('aways', 'start', r => r.getFloat('start'), (s, r, ts) => s.away.push({ ts: ts, seconds: Math.round(Math.max(0, (r.getFloat('end') || now) - ts) / 1000) }));

    return { className: cls.getString('name'), since: from, now: now, students: students };
  },
};

module.exports = { API: API };
