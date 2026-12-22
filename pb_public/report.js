// The class report (teacher): one line per student, each student's own page, a spreadsheet file and printing (or saving as PDF).
// The files are made here in the teacher's browser.
(function () {
  const $ = sel => document.querySelector(sel);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DAY = 86400000;
  const RANGES = [['7', 'The last 7 days'], ['30', 'The last 30 days'], ['0', 'Everything kept']];
  const FACES = [['love', '❤️', 'Love it'], ['funny', '😂', 'Funny'], ['surprised', '😮', 'Surprised'], ['sad', '😢', 'Sad'], ['wonder', '🤔', 'I wonder'], ['confused', '😕', 'Confused']];
  const MARKS = { full: 'Full', partial: 'Partial', none: 'Not yet' };

  let data = null, classId = '', range = '30';

  /* ---------- numbers ---------- */

  const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
  function totals(s) {
    const mc = s.answers.filter(a => a.mc), written = s.answers.filter(a => !a.mc);
    const t = {
      answers: s.answers.length, mcRight: mc.filter(a => a.correct).length, mc: mc.length,
      full: written.filter(a => a.mark === 'full').length, partial: written.filter(a => a.mark === 'partial').length,
      none: written.filter(a => a.mark === 'none').length, unmarked: written.filter(a => !a.mark).length,
      comments: s.comments.length, reactions: sum(Object.keys(s.reactions), k => s.reactions[k]),
      tracked: s.tracked.length, sketches: s.sketches, words: s.words.length, awayTimes: s.away.length, awaySeconds: sum(s.away, a => a.seconds),
    };
    t.quiet = !t.answers && !t.comments && !t.reactions && !t.sketches && !t.tracked;
    return t;
  }
  const span = s => s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + (s % 60) + ' s';
  const day = ts => new Date(ts).toLocaleDateString();
  const when = ts => new Date(ts).toLocaleString();
  const written = t => t.full + t.partial + t.none + t.unmarked;
  const marksText = t => !written(t) ? '–' : [[t.full, 'full'], [t.partial, 'partial'], [t.none, 'not yet'], [t.unmarked, 'unmarked']].filter(x => x[0]).map(x => x[0] + ' ' + x[1]).join(', ');
  const rangeName = () => RANGES.find(r => r[0] === range)[1];

  /* ---------- the screen ---------- */

  async function load() {
    const since = range === '0' ? 0 : Date.now() - Number(range) * DAY;
    data = await Net.call('apiTeacherReport', classId, since);
  }

  const bar = extra => '<div class="row noprint">' + extra + '</div>';

  function viewAll() {
    const rows = data.students.map(s => {
      const t = totals(s);
      return '<tr><td><button class="link" data-act="repstudent" data-id="' + s.id + '">' + esc(s.name) + '</button>' + (t.quiet ? ' <span class="badge quiet">nothing sent</span>' : '') + '</td>' +
        '<td>' + t.answers + '</td><td>' + (t.mc ? t.mcRight + ' / ' + t.mc : '–') + '</td><td>' + marksText(t) + '</td><td>' + t.comments + '</td><td>' + t.reactions + '</td><td>' + t.sketches + '</td><td>' + t.tracked + '</td><td>' + t.words + '</td>' +
        '<td>' + (t.awayTimes ? t.awayTimes + ' &times;, ' + span(t.awaySeconds) : '–') + '</td></tr>';
    }).join('');
    RA.page(RA.top('', '<button class="secondary noprint" data-act="open" data-id="' + classId + '">Back to the class</button>') +
      '<h1>Report: ' + esc(data.className) + '</h1>' +
      '<p class="muted">' + esc(rangeName()) + ', made ' + esc(when(data.now)) + '. Time away and sketches are kept for 60 days.</p>' +
      bar('<label for="reprange" class="inline">Show</label><select id="reprange">' + RANGES.map(r => '<option value="' + r[0] + '"' + (r[0] === range ? ' selected' : '') + '>' + r[1] + '</option>').join('') + '</select>' +
        '<button data-act="repcsv">Spreadsheet: totals</button><button class="secondary" data-act="repcsvall">Spreadsheet: every answer and comment</button>' +
        '<button class="secondary" data-act="print">Print or save as PDF</button>') +
      (data.students.length ? '<div class="card scrollx"><table><thead><tr><th>Student</th><th>Answered</th><th>Choice right</th><th>Written marks</th><th>Comments</th><th>Reactions</th><th>Sketches</th><th>Tracker notes</th><th>Words looked up</th><th>Time away</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
        : '<div class="card"><p>No students in this class yet.</p></div>'), false);
    $('.page').classList.add('wide', 'report');
  }

  function viewStudent(id) {
    const s = data.students.find(x => x.id === id);
    if (!s) return viewAll();
    const t = totals(s);
    const faces = FACES.filter(f => s.reactions[f[0]]).map(f => '<span class="tally">' + f[1] + ' ' + s.reactions[f[0]] + ' ' + f[2] + '</span>').join(' ');
    RA.page(RA.top('', '<button class="secondary noprint" data-act="repall">All students</button>') +
      '<h1>' + esc(s.name) + '</h1>' +
      '<p class="muted">' + esc(data.className) + '. ' + esc(rangeName()) + ', made ' + esc(when(data.now)) + '.</p>' +
      bar('<button class="secondary" data-act="print">Print or save as PDF</button>') +
      '<div class="card"><h2>Questions (' + t.answers + ')</h2>' + (s.answers.length ? '<table><thead><tr><th>Date</th><th>Question</th><th>Answer</th><th>Result</th></tr></thead><tbody>' +
        s.answers.map(a => '<tr><td>' + esc(day(a.ts)) + '</td><td>' + esc(a.question) + ' <span class="muted">' + esc(a.chapter) + '</span></td><td>' + esc(a.answer) + '</td><td>' + (a.mc ? (a.correct ? 'Right' : 'Not right') : MARKS[a.mark] || 'Not marked') + '</td></tr>').join('') + '</tbody></table>'
        : '<p class="muted">No answers.</p>') + '</div>' +
      '<div class="card"><h2>Comments and questions (' + t.comments + ')</h2>' + (s.comments.length ? s.comments.map(c => '<p>' + esc(c.body) + '<br><span class="muted">' + esc(when(c.ts)) + (c.quote ? ' – at “' + esc(c.quote) + '”' : '') + '</span></p>').join('') : '<p class="muted">None.</p>') + '</div>' +
      '<div class="card"><h2>Characters and places (' + t.tracked + ')</h2>' + (s.tracked.length ? s.tracked.map(x => '<p><strong>' + esc(x.name) + '</strong> <span class="muted">(' + x.kind + ', ' + esc(x.chapter) + ')</span><br>' + esc(x.note) + '</p>').join('') : '<p class="muted">None.</p>') + '</div>' +
      '<div class="card"><h2>Reactions (' + t.reactions + ')</h2>' + (faces ? '<p>' + faces + '</p>' : '<p class="muted">None.</p>') + '</div>' +
      '<div class="card"><h2>Words looked up (' + t.words + ')</h2><p>' + (s.words.length ? esc(s.words.join(', ')) : '<span class="muted">None.</span>') + '</p></div>' +
      '<div class="card"><h2>Sketches and time away</h2><p>' + t.sketches + ' sketch(es) sent. ' + (t.awayTimes ? 'Left the page ' + t.awayTimes + ' time(s), ' + span(t.awaySeconds) + ' in all.' : 'Never left the page during a reading.') + '</p></div>', false);
    $('.page').classList.add('report');
    window.scrollTo(0, 0);
  }

  /* ---------- spreadsheet files ---------- */

  // A cell that starts like a formula would run in a spreadsheet, so it gets a ' in front: students type these words.
  function cell(v) {
    let s = String(v == null ? '' : v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  const csv = rows => '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';

  const totalRows = d => [['Student', 'Username', 'Answered', 'Multiple choice right', 'Multiple choice answered', 'Written full', 'Written partial', 'Written not yet', 'Written unmarked', 'Comments', 'Reactions', 'Sketches', 'Tracker notes', 'Words looked up', 'Times away', 'Seconds away']]
    .concat(d.students.map(s => { const t = totals(s); return [s.name, s.username, t.answers, t.mcRight, t.mc, t.full, t.partial, t.none, t.unmarked, t.comments, t.reactions, t.sketches, t.tracked, t.words, t.awayTimes, t.awaySeconds]; }));

  function detailRows(d) {
    const rows = [['Student', 'Date', 'Kind', 'Chapter', 'Question or place in the book', 'Answer or comment', 'Result']];
    d.students.forEach(s => {
      s.answers.forEach(a => rows.push([s.name, day(a.ts), 'Answer', a.chapter, a.question, a.answer, a.mc ? (a.correct ? 'Right' : 'Not right') : MARKS[a.mark] || 'Not marked']));
      s.comments.forEach(c => rows.push([s.name, day(c.ts), 'Comment', '', c.quote, c.body, '']));
      s.tracked.forEach(x => rows.push([s.name, day(x.ts), x.kind === 'place' ? 'Place' : 'Character', x.chapter, x.name, x.note, '']));
    });
    return rows;
  }

  function download(name, rows) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv(rows)], { type: 'text/csv;charset=utf-8' }));
    a.download = name.replace(/[\\/:*?"<>|]+/g, ' ').trim() + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const fileName = what => data.className + ' ' + what + ' ' + new Date(data.now).toISOString().slice(0, 10);

  document.addEventListener('change', async ev => {
    if (ev.target.id !== 'reprange') return;
    range = ev.target.value;
    try { await load(); viewAll(); } catch (e) { alert(e.message); }
  });

  const acts = {
    async report(b) { classId = b.dataset.id; await load(); viewAll(); },
    async repall() { viewAll(); },
    async repstudent(b) { viewStudent(b.dataset.id); },
    async repcsv() { download(fileName('totals'), totalRows(data)); },
    async repcsvall() { download(fileName('answers and comments'), detailRows(data)); },
  };

  window.Report = { acts: acts, csv: csv, detailRows: detailRows, totalRows: totalRows };
})();
