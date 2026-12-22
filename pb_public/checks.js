// Checkpoints. Teacher: write questions for a chapter (or have the AI draft them), open one to the class during a reading, watch the answers and the
// pulse check, see results afterwards. Student: a question sheet that appears when the teacher opens one, and four pulse buttons.
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = sel => document.querySelector(sel);
  const KIND = { mc: 'Multiple choice', short: 'Short answer', infer: 'Pause and infer' };
  const PULSES = [['confused', '😕', 'Confused'], ['gotit', '👍', 'Got it'], ['loving', '😍', 'Loving it'], ['surprised', '😮', 'Surprised']];
  const LETTERS = 'ABCDE';

  /* ================= the student ================= */

  // Questions wait in the panel beside the text; the reading carries on. "later" shrinks one without losing it.
  let waiting = [], later = {}, drafts = {}, pulseMine = '', tab = 'q';

  function pulseBar() {
    return '<div class="pulsebar row" role="group" aria-label="How is it going?"><span class="muted">How is it going?</span>' +
      PULSES.map(p => '<button type="button" class="secondary small' + (pulseMine === p[0] ? ' on' : '') + '" data-act="pulse" data-kind="' + p[0] + '" aria-pressed="' + (pulseMine === p[0]) + '">' + p[1] + ' ' + p[2] + '</button>').join('') + '</div>';
  }

  // the side panel; the live page puts it beside the text
  function panelHtml() {
    const button = (id, label) => '<button type="button" class="sidetab' + (tab === id ? ' on' : '') + '" data-act="sidetab" data-tab="' + id + '" aria-pressed="' + (tab === id) + '">' + label + '</button>';
    return '<aside id="qpanel" class="sidepanel" aria-label="Questions and discussion">' + Discuss.shownHtml() +
      '<div class="sidetabs">' + button('q', 'Questions <span id="qbadge" class="badge" hidden></span>') + button('d', 'Discuss') + '</div>' +
      '<div id="qlist" class="qstack" aria-live="polite"' + (tab === 'q' ? '' : ' hidden') + '></div><div id="dview"' + (tab === 'd' ? '' : ' hidden') + '>' + Discuss.paneHtml() + '</div></aside>';
  }

  function cardBody(q) {
    const done = q.mine !== null;
    if (later[q.id] && !done) return '<p class="qprompt small">' + esc(q.prompt) + '</p><p class="row"><button type="button" class="small" data-q="open">Answer it</button></p>';
    let body = '<p class="muted">' + esc(KIND[q.kind] || 'Question') + '</p><p class="qprompt">' + esc(q.prompt) + '</p>';
    if (q.kind === 'mc') {
      body += '<div class="qopts">' + q.options.map((o, i) => {
        let cls = 'qopt';
        if (done) { if (i === q.answer) cls += ' right'; else if (String(i) === q.mine) cls += ' wrong'; }
        return '<button type="button" class="' + cls + '" data-q="choose" data-i="' + i + '"' + (done ? ' disabled' : '') + '><b>' + LETTERS[i] + '</b> ' + esc(o) + '</button>';
      }).join('') + '</div>' + (done ? '<p class="qfeed ' + (q.correct ? 'good' : '') + '">' + (q.correct ? 'Yes! That is right.' : 'Not quite. The right answer is shown in green.') + '</p>'
        : '<p class="row"><button type="button" class="secondary small" data-q="later">Later</button></p>');
    } else {
      const value = drafts[q.id] !== undefined ? drafts[q.id] : q.mine || '';
      body += '<textarea rows="3" maxlength="2000" aria-label="Your answer" placeholder="' + (q.kind === 'infer' ? 'What do you think? Use clues from the text.' : 'Your answer') + '">' + esc(value) + '</textarea>' +
        '<p class="row"><button type="button" data-q="send">' + (done ? 'Change my answer' : 'Send') + '</button>' + (done ? '<span class="good">✓ Sent</span>' : '<button type="button" class="secondary small" data-q="later">Later</button>') + '</p>';
    }
    return body + '<p class="qmsg error" role="alert"></p>';
  }

  // draws the waiting questions, newest first. A card is only redrawn when it changes, and never while it is being typed in.
  function paintQuestions() {
    const box = $('#qlist');
    if (!box) return;
    if (!box.dataset.ready) { box.dataset.ready = '1'; box.addEventListener('click', onCard); box.addEventListener('input', ev => { const card = ev.target.closest('.qcard'); if (card) drafts[card.dataset.id] = ev.target.value; }); }
    const cards = {};
    box.querySelectorAll('.qcard').forEach(el => { cards[el.dataset.id] = el; });
    const empty = box.querySelector('.qempty');
    if (empty) empty.remove();
    let before = box.firstChild;
    waiting.slice().reverse().forEach(q => {
      let el = cards[q.id];
      delete cards[q.id];
      if (!el) { el = document.createElement('div'); el.className = 'qcard'; el.dataset.id = q.id; }
      // only what is drawn, in a fixed order: the server does not keep the order of fields from one poll to the next
      const key = JSON.stringify([q.kind, q.prompt, q.options, q.mine, q.correct, q.answer, !!later[q.id]]);
      if (el.dataset.key !== key && !(el.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA')) { el.dataset.key = key; el.innerHTML = cardBody(q); el.classList.toggle('todo', q.mine === null); }
      if (el === before) before = el.nextSibling; else box.insertBefore(el, before);
    });
    Object.keys(cards).forEach(id => cards[id].remove());
    if (!waiting.length) box.innerHTML = '<p class="muted qempty">No questions yet. They show up here while you read.</p>';
    const n = waiting.filter(q => q.mine === null).length, badge = $('#qbadge');
    if (badge) { badge.hidden = !n; badge.textContent = n; }
  }

  // list: the open questions from the poll
  function show(list) { waiting = list || []; paintQuestions(); }

  function forgetQuestions() { waiting = []; later = {}; drafts = {}; }

  async function onCard(ev) {
    const b = ev.target.closest('[data-q]');
    if (!b) return;
    const card = b.closest('.qcard'), id = card.dataset.id, q = waiting.find(x => x.id === id);
    if (!q) return;
    if (b.dataset.q === 'later' || b.dataset.q === 'open') { later[id] = b.dataset.q === 'later'; b.blur(); paintQuestions(); return; }
    try {
      b.disabled = true;
      if (b.dataset.q === 'choose') {
        const r = await Net.call('apiStudentAnswer', id, Number(b.dataset.i));
        q.mine = b.dataset.i; q.correct = r.correct; q.answer = r.answer;
      } else {
        const value = card.querySelector('textarea').value;
        await Net.call('apiStudentAnswer', id, value);
        q.mine = value.trim(); delete drafts[id];
      }
      if (card.contains(document.activeElement)) document.activeElement.blur();
      card.dataset.key = ''; paintQuestions();
    } catch (e) {
      card.querySelector('.qmsg').textContent = e.message;
      b.disabled = false;
    }
  }

  /* ================= the teacher: writing questions ================= */

  let ed = { bookId: '', chapters: [], list: [], ai: false, suggestions: null, suggestChapter: '', working: '', editing: null, chapter: '', summaries: [], earlier: null, sumOpen: false, sumWorking: '' };

  const suggested = q => q.model ? '<p class="muted">Suggested answer: ' + esc(q.model) + '</p>' : '';

  // one written answer with its mark; the teacher can set or clear it
  const MARKS = [['full', '✓ Full'], ['partial', '½ Part'], ['none', '✗ No']];
  function answerRow(a) {
    return '<div class="qrow"><div><b>' + esc(a.name) + ':</b> ' + esc(a.answer) + (a.note ? '<br><span class="muted">AI: ' + esc(a.note) + '</span>' : '') + '</div><div class="row qmarks">' +
      MARKS.map(m => '<button type="button" class="secondary small mark-' + m[0] + (a.mark === m[0] ? ' on' : '') + '" data-act="qmark" data-id="' + a.id + '" data-mark="' + (a.mark === m[0] ? '' : m[0]) + '" aria-pressed="' + (a.mark === m[0]) + '">' + m[1] + '</button>').join('') + '</div></div>';
  }
  const aiMarkButton = (q, classId, ai) => ai && q.kind !== 'mc' && q.answers.some(a => !a.mark) ? '<button class="small" data-act="qaimark" data-id="' + q.id + '" data-class="' + classId + '">Mark with AI</button>' : '';

  function qLine(q) {
    return '<tr><td><span class="muted">' + esc(KIND[q.kind]) + (q.afterPara ? ', after paragraph ' + q.afterPara : '') + '</span><br>' + esc(q.prompt) +
      (q.kind === 'mc' ? '<ol class="qlist" type="A">' + q.options.map((o, i) => '<li' + (i === q.answer ? ' class="good"><b>' : '>') + esc(o) + (i === q.answer ? '</b> ✓' : '') + '</li>').join('') + '</ol>' : '') + suggested(q) + '</td>' +
      '<td class="row"><button class="secondary small" data-act="qedit" data-id="' + q.id + '">Edit</button><button class="secondary small" data-act="qdel" data-id="' + q.id + '">Remove</button></td></tr>';
  }

  function formHtml() {
    const q = ed.editing || { kind: 'mc', prompt: '', options: ['', '', ''], answer: 0, afterPara: 0, chapter: ed.chapter };
    const opts = q.options.length ? q.options : ['', '', ''];
    return '<form id="qform"><div class="row"><div><label for="qchap">Chapter</label><select id="qchap">' + ed.chapters.map(c => '<option value="' + c.id + '"' + (c.id === (q.chapter || ed.chapter) ? ' selected' : '') + '>' + esc(c.title) + '</option>').join('') + '</select></div>' +
      '<div><label for="qkind">Kind</label><select id="qkind">' + Object.keys(KIND).map(k => '<option value="' + k + '"' + (q.kind === k ? ' selected' : '') + '>' + KIND[k] + '</option>').join('') + '</select></div>' +
      '<div><label for="qpara">Ask after paragraph (0 = only by hand)</label><input id="qpara" type="number" min="0" max="999" value="' + (q.afterPara || 0) + '" style="width:6em"></div></div>' +
      '<p class="muted" id="qparahint"></p>' +
      '<label for="qprompt">Question</label><textarea id="qprompt" rows="2" maxlength="600" required>' + esc(q.prompt) + '</textarea>' +
      '<div id="qmodelwrap"' + (q.kind === 'mc' ? ' hidden' : '') + '><label for="qmodel">Suggested answer (only you see it)</label><textarea id="qmodel" rows="2" maxlength="1000">' + esc(q.model || '') + '</textarea></div>' +
      '<div id="qoptwrap"' + (q.kind === 'mc' ? '' : ' hidden') + '><label for="qopts">Choices, one per line</label><textarea id="qopts" rows="4">' + esc(opts.join('\n')) + '</textarea>' +
      '<label for="qright">Right answer (line number)</label><input id="qright" type="number" min="1" max="5" value="' + (q.answer + 1) + '" style="width:6em"></div>' +
      '<div class="msg" id="qformmsg"></div><p class="row"><button type="submit">' + (ed.editing ? 'Save changes' : 'Add question') + '</button>' + (ed.editing ? '<button type="button" class="secondary" data-act="qcancel">Cancel</button>' : '') + '</p></form>';
  }

  function sugHtml() {
    const s = ed.suggestions;
    if (!s.length) return '<div class="notice">The AI had no questions to suggest.</div>';
    return '<div class="notice"><strong>' + s.length + ' drafts.</strong> Untick any you do not want. Nothing is saved until you add them, and you can edit each one afterwards.' + (ed.earlier && ed.earlier.total ? ' The AI had approved summaries of ' + ed.earlier.used + ' of the ' + ed.earlier.total + ' earlier chapters.' : '') + '</div><table><tbody>' +
      s.map((q, i) => '<tr><td><input type="checkbox" data-qsug="' + i + '" checked aria-label="Add this question"></td><td><span class="muted">' + esc(KIND[q.kind]) + (q.afterPara ? ', after paragraph ' + q.afterPara : '') + '</span><br>' + esc(q.prompt) +
        (q.kind === 'mc' ? '<ol class="qlist" type="A">' + q.options.map((o, j) => '<li' + (j === q.answer ? ' class="good"><b>' : '>') + esc(o) + (j === q.answer ? '</b> ✓' : '') + '</li>').join('') + '</ol>' : '') + suggested(q) + '</td></tr>').join('') +
      '</tbody></table><p class="row"><button data-act="qaddsug">Add the ticked questions</button><button class="secondary" data-act="qcancelsug">Cancel</button></p>';
  }

  function summaryHtml() {
    const drafts = ed.summaries.filter(s => s.text && !s.approved).length, missing = ed.summaries.filter(s => !s.text).length;
    return '<details id="sumbox"' + (ed.sumOpen ? ' open' : '') + '><summary><strong>Chapter summaries</strong> (' + ed.summaries.filter(s => s.approved).length + ' of ' + ed.summaries.length + ' approved)</summary>' +
      '<p class="muted">Short summaries let the AI ask questions that reach back to earlier chapters, and mark answers that mention them, without sending the whole book. ' +
      'Each chapter\'s text is sent once to write its summary. Only summaries you have approved are used, and only for chapters after them.</p><p class="row">' +
      (ed.ai && missing ? '<button type="button" data-act="sumall"' + (ed.sumWorking ? ' disabled' : '') + '>Draft the ' + missing + ' missing</button>' : '') +
      (drafts ? '<button type="button" data-act="sumapprove">Approve all ' + drafts + ' drafts</button>' : '') + ' <span class="muted">' + esc(ed.sumWorking) + '</span></p>' +
      ed.summaries.map(s => '<div class="sumrow"><label for="sum-' + s.chapter + '">' + esc(s.title) + ' <span class="muted">' + (s.approved ? '✓ approved' : s.text ? 'draft, not used yet' : 'none') + '</span></label>' +
        '<textarea id="sum-' + s.chapter + '" rows="' + (s.text ? 4 : 1) + '" maxlength="2000">' + esc(s.text) + '</textarea><p class="row">' +
        '<button type="button" class="secondary small" data-act="sumsave" data-id="' + s.chapter + '">Save and approve</button>' +
        (ed.ai ? '<button type="button" class="secondary small" data-act="sumdraft" data-id="' + s.chapter + '">Draft with AI</button>' : '') + '</p></div>').join('') + '</details>';
  }

  async function reloadSummaries() { ed.summaries = await Net.call('apiTeacherSummaries', ed.bookId); paintEditor(); }

  function paintEditor() {
    const slot = $('#checkslot');
    if (!slot) return;
    if (document.activeElement && slot.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    // keep summary wording that was typed but not saved yet
    const typed = Array.prototype.filter.call(slot.querySelectorAll('.sumrow textarea'), t => t.value !== t.defaultValue).map(t => [t.id, t.value]);
    const byChapter = {};
    ed.list.forEach(q => { (byChapter[q.chapter] = byChapter[q.chapter] || []).push(q); });
    slot.innerHTML = '<div class="card"><h2>Questions</h2><p class="muted">Questions for students during a reading. You open one at a time from the reading console; students never see the right answer before they answer. ' +
      '"Pause and infer" questions ask the class what they think at the paragraph you choose. The reading only stops if you tick "Pause" on the reading console.</p>' +
      (ed.ai ? '<div class="row"><select id="qsugchap" aria-label="Chapter to draft questions for">' + ed.chapters.map(c => '<option value="' + c.id + '"' + (c.id === ed.suggestChapter ? ' selected' : '') + '>' + esc(c.title) + '</option>').join('') + '</select>' +
        '<button data-act="qsuggest"' + (ed.working ? ' disabled' : '') + '>Draft questions with AI</button> <span class="muted">' + esc(ed.working) + '</span></div>' : '') +
      (ed.suggestions ? sugHtml() : '') + summaryHtml() +
      (ed.list.length ? ed.chapters.filter(c => byChapter[c.id]).map(c => '<details><summary><strong>' + esc(c.title) + '</strong> (' + byChapter[c.id].length + ')</summary><table><tbody>' + byChapter[c.id].map(qLine).join('') + '</tbody></table></details>').join('') : '<p class="muted">No questions yet.</p>') +
      '<h3>' + (ed.editing ? 'Edit question' : 'Write a question') + '</h3>' + formHtml() + '</div>';
    paintHint();
    typed.forEach(x => { const t = document.getElementById(x[0]); if (t) t.value = x[1]; });
  }

  // shows where the chosen paragraph ends, so a number can be picked without counting
  function paintHint() {
    const el = $('#qparahint'), chap = $('#qchap'), box = $('#qpara');
    if (!el || !chap || !box) return;
    const c = ed.chapters.find(x => x.id === chap.value), n = Number(box.value);
    if (!c || !n) { el.textContent = c ? 'This chapter has ' + c.paras.length + ' paragraphs.' : ''; return; }
    const p = c.paras[n - 1];
    el.textContent = p ? 'Paragraph ' + n + ' ends: “…' + p.trim().split(/\s+/).slice(-14).join(' ') + '”' : 'This chapter has only ' + c.paras.length + ' paragraphs.';
  }
  document.addEventListener('input', ev => { if (ev.target.id === 'qpara') paintHint(); });

  async function reloadEditor() { ed.list = await Net.call('apiTeacherQuestions', ed.bookId); paintEditor(); }

  async function mountEditor(bookId, chapters) {
    ed = { bookId: bookId, chapters: chapters.map(c => ({ id: c.id, title: c.title, paras: (c.passages || []).map(p => p.text).join('\n\n').split(/\n{2,}/).filter(p => p.trim()) })), list: [], ai: false, suggestions: null, suggestChapter: chapters[0] ? chapters[0].id : '', working: '', editing: null, chapter: chapters[0] ? chapters[0].id : '' };
    try { ed.ai = (await Net.call('apiTeacherAiReady')).ready; } catch (e) { /* no AI */ }
    try { ed.list = await Net.call('apiTeacherQuestions', bookId); } catch (e) { /* none */ }
    try { ed.summaries = await Net.call('apiTeacherSummaries', bookId); } catch (e) { /* none */ }
    paintEditor();
  }

  document.addEventListener('toggle', ev => { if (ev.target.id === 'sumbox') ed.sumOpen = ev.target.open; }, true);

  document.addEventListener('change', ev => {
    if (ev.target.id === 'qauto') { localStorage.setItem(AUTO, ev.target.checked ? 'on' : 'off'); }
    if (ev.target.id === 'qpause') localStorage.setItem(PAUSE, ev.target.checked ? 'on' : 'off');
    if (ev.target.id === 'qchap') paintHint();
    if (ev.target.id === 'qkind') {
      const k = ev.target.value;
      const o = $('#qoptwrap');
      if (o) o.hidden = k !== 'mc';
      const m = $('#qmodelwrap'); if (m) m.hidden = k === 'mc';
    }
  });

  /* ================= the teacher: during a reading ================= */

  let cs = null;   // { classId, bookId, chapterId, list, open: [], timer, asked: {}, lastPos }

  // "Ask at their spots" is remembered on this computer; on unless the teacher turns it off.
  const AUTO = 'read-aloud-autoask';
  const autoOn = () => localStorage.getItem(AUTO) !== 'off';
  // Off unless the teacher turns it on: a question does not stop the reading.
  const PAUSE = 'read-aloud-askpause';
  const pauseOn = () => localStorage.getItem(PAUSE) === 'on';

  function consoleHtml() {
    return '<div class="card" id="checkscard"><h2>Questions and pulse</h2><label class="check"><input type="checkbox" id="qauto"' + (autoOn() ? ' checked' : '') + '> Ask questions automatically at their spots</label><label class="check"><input type="checkbox" id="qpause"' + (pauseOn() ? ' checked' : '') + '> Pause the reading when a question goes out</label><div id="pulseboard"></div><div id="qconsole"></div></div>';
  }

  function paintConsole(live) {
    const pb = $('#pulseboard'), qc = $('#qconsole');
    if (!pb || !qc || !cs) return;
    pb.innerHTML = '<div class="row pulseboard">' + PULSES.map(p => '<span class="pulsecell" title="' + esc((live.pulseNames[p[0]] || []).join(', ')) + '"><span class="pulseemoji">' + p[1] + '</span> <b>' + live.pulse[p[0]] + '</b> <span class="muted">' + p[2] + '</span></span>').join('') +
      '<button class="secondary small" data-act="pulsereset">Clear</button></div>' +
      (['confused'].some(k => live.pulse[k] > 0) ? '<p class="muted">Confused: ' + esc(live.pulseNames.confused.join(', ')) + '</p>' : '');
    const open = live.open;
    const key = JSON.stringify([open.map(q => [q.id, q.prompt, q.count, q.counts, q.answers.map(a => [a.id, a.name, a.answer, a.mark, a.note])]), live.total]);
    if (key === cs.painted) return;
    cs.painted = key;
    const ids = open.map(q => q.id);
    const rest = cs.list.filter(q => q.chapter === cs.chapterId && ids.indexOf(q.id) < 0);
    qc.innerHTML = open.map(q => '<div class="notice"><strong>Open:</strong> ' + esc(q.prompt) + ' <span class="muted">(' + q.count + ' of ' + live.total + ' answered)</span>' +
        (q.kind === 'mc' ? '<ol class="qlist" type="A">' + q.options.map((o, i) => '<li' + (i === q.answer ? ' class="good"' : '') + '>' + esc(o) + (i === q.answer ? ' ✓' : '') + ' <b>' + q.counts[i] + '</b><span class="bar" style="width:' + (q.count ? Math.round(q.counts[i] / q.count * 100) : 0) + '%"></span></li>').join('') + '</ol>'
          : suggested(q) + '<div class="qanswers">' + q.answers.map(answerRow).join('') + '</div>') +
        '<p class="row"><button class="secondary" data-act="qclose" data-id="' + q.id + '">Close this question</button>' + aiMarkButton(q, cs.classId, cs.ai) + '</p></div>').join('') +
      (rest.length ? '<table><tbody>' + rest.map(q => '<tr><td><span class="muted">' + esc(KIND[q.kind]) + (q.afterPara ? ', after paragraph ' + q.afterPara : '') + '</span><br>' + esc(q.prompt) + '</td><td><button class="small" data-act="qask" data-id="' + q.id + '">Ask now</button></td></tr>').join('') + '</tbody></table>'
        : open.length ? '' : '<p class="muted">No questions written for this chapter. Add them on the book\'s page.</p>');
  }

  async function poll() {
    if (!cs || !$('#checkscard')) { stopConsole(); return; }
    try { const live = await Net.call('apiTeacherLive', cs.classId); if (live.active) { cs.open = live.open; paintConsole(live); } } catch (e) { /* try again */ }
  }

  // When the class reaches the end of a question's paragraph, pause the reading and open it. Several at one spot are asked one after another.
  function watchPosition() {
    if (!cs || !$('#checkscard')) return;
    const L = window.Live && Live.console && Live.console();
    if (!autoOn() || !L || !L.clock || !L.st || L.st.paused) { cs.lastPos = null; return; }
    const pos = L.clock();
    if (pos == null) return;
    const last = cs.lastPos;
    cs.lastPos = pos;
    if (last == null || pos - last > 40 || pos < last) return;                 // a jump (seek) is not reading past it
    const end = Math.max(0, L.st.wordCount - 1);          // the clock stops on the last word, so a spot at the very end is reached there
    const due = cs.list.filter(x => {
      const at = Math.min(end, x.afterWord + 1);
      return x.chapter === cs.chapterId && x.afterPara > 0 && !cs.asked[x.id] && last < at && pos >= at;
    });
    if (!due.length) return;
    due.forEach(x => { cs.asked[x.id] = true; });
    (async () => { if (pauseOn()) await Live.control('pause'); for (const x of due) await ask(x.id); })().catch(() => {});
  }

  async function askNow(id) { if (pauseOn()) await Live.control('pause'); await ask(id); }

  async function ask(id) { try { await Net.call('apiTeacherAsk', cs.classId, id); await poll(); } catch (e) { alert(e.message); } }

  async function mountConsole(classId, bookId, chapterId) {
    stopConsole();
    cs = { ai: false, painted: '', classId: classId, bookId: bookId, chapterId: chapterId, list: [], open: [], asked: {}, lastPos: null, timer: null, timer2: null };
    try { cs.list = await Net.call('apiTeacherQuestions', bookId); } catch (e) { /* none */ }
    try { const r = await Net.call('apiTeacherAiReady'); if (cs) cs.ai = r.ready; } catch (e) { /* no AI */ }
    await poll();
    cs.timer = setInterval(poll, 2500);
    cs.timer2 = setInterval(watchPosition, 300);
  }
  function stopConsole() { if (cs) { clearInterval(cs.timer); clearInterval(cs.timer2); cs = null; } }

  /* ================= the teacher: results on the class page ================= */

  async function mountResults(classId) {
    const slot = $('#resultslot');
    if (!slot) return;
    let books = [];
    try { books = await Net.call('apiTeacherBooks'); } catch (e) { return; }
    if (!books.length) return;
    slot.innerHTML = '<div class="card"><h2>Question results</h2><div class="row"><select id="rbook" aria-label="Book">' + books.map(b => '<option value="' + b.id + '">' + esc(b.title) + '</option>').join('') + '</select>' +
      '<button class="secondary" data-act="showresults" data-id="' + classId + '">Show results</button></div><div id="resultbody"></div></div>';
  }

  async function showResults(classId) {
    const body = $('#resultbody');
    if (!body.firstChild) body.innerHTML = '<p class="muted">Loading…</p>';
    const openIds = Array.prototype.map.call(body.querySelectorAll('details[open]'), d => d.dataset.q);
    try {
      let ai = false;
      try { ai = (await Net.call('apiTeacherAiReady')).ready; } catch (e) { /* no AI */ }
      const rows = (await Net.call('apiTeacherQuestionResults', classId, $('#rbook').value)).filter(q => q.count > 0);
      if (!rows.length) { body.innerHTML = '<p class="muted">No answers yet from this class for that book.</p>'; return; }
      let chap = '';
      body.innerHTML = rows.map(q => {
        const head = q.chapterTitle !== chap ? '<h3>' + esc(q.chapterTitle) + '</h3>' : '';
        chap = q.chapterTitle;
        return head + '<details data-q="' + q.id + '"' + (openIds.indexOf(q.id) >= 0 ? ' open' : '') + '><summary>' + esc(q.prompt) + ' <span class="muted">(' + q.count + ' of ' + q.total + (q.kind === 'mc' ? ', ' + q.correct + ' right' : ', ' + q.answers.filter(a => a.mark).length + ' marked') + ')</span></summary>' + suggested(q) +
          (q.kind === 'mc' ? '<ol class="qlist" type="A">' + q.options.map((o, i) => '<li' + (i === q.answer ? ' class="good"' : '') + '>' + esc(o) + (i === q.answer ? ' ✓' : '') + ' <b>' + q.counts[i] + '</b></li>').join('') + '</ol>' : '') +
          (q.kind === 'mc' ? '<table><tbody>' + q.answers.map(a => '<tr><td>' + esc(a.name) + '</td><td>' + esc(a.answer) + (a.correct ? ' <span class="good">✓</span>' : ' ✗') + '</td></tr>').join('') + '</tbody></table>'
            : q.answers.map(answerRow).join('') + '<p>' + aiMarkButton(q, classId, ai) + '</p>') + '</details>';
      }).join('');
    } catch (e) { body.innerHTML = '<div class="error">' + esc(e.message) + '</div>'; }
  }

  /* ================= clicks and forms (app.js calls these) ================= */

  const acts = {
    async sidetab(b) {
      tab = b.dataset.tab;
      document.querySelectorAll('.sidetab').forEach(x => { const on = x.dataset.tab === tab; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
      $('#qlist').hidden = tab !== 'q'; $('#dview').hidden = tab !== 'd';
    },
    async pulse(b) {
      pulseMine = b.dataset.kind;
      document.querySelectorAll('.pulsebar button').forEach(x => { const on = x.dataset.kind === pulseMine; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
      await Net.call('apiStudentPulse', pulseMine);
    },
    async qsuggest() {
      ed.suggestChapter = $('#qsugchap').value; ed.working = 'Asking the AI…'; paintEditor();
      try { const r = await Net.call('apiTeacherAiQuestions', ed.bookId, ed.suggestChapter); ed.suggestions = r.suggestions; ed.earlier = r.earlier; } catch (e) { alert(e.message); }
      ed.working = ''; paintEditor();
    },
    async qcancelsug() { ed.suggestions = null; paintEditor(); },
    async qaddsug() {
      const items = (ed.suggestions || []).filter((q, i) => { const box = $('[data-qsug="' + i + '"]'); return box && box.checked; });
      if (!items.length) return alert('Tick at least one question.');
      await Net.call('apiTeacherQuestionsSave', ed.bookId, ed.suggestChapter, items);
      ed.suggestions = null;
      await reloadEditor();
    },
    async qedit(b) { ed.editing = ed.list.find(q => q.id === b.dataset.id) || null; paintEditor(); const f = $('#qform'); if (f) f.scrollIntoView({ block: 'center' }); },
    async qcancel() { ed.editing = null; paintEditor(); },
    async qdel(b) { if (!confirm('Remove this question and the answers students gave to it?')) return; await Net.call('apiTeacherQuestionDelete', ed.bookId, b.dataset.id); await reloadEditor(); },
    async qask(b) { cs.asked[b.dataset.id] = true; await askNow(b.dataset.id); },
    async qclose(b) { await Net.call('apiTeacherAsk', cs.classId, b.dataset.id, true); await poll(); },
    async pulsereset() { await Net.call('apiTeacherPulseReset', cs.classId); await poll(); },
    async showresults(b) { await showResults(b.dataset.id); },
    async qmark(b) {
      const classId = cs && b.closest('#checkscard') ? cs.classId : $('[data-act=showresults]').dataset.id;
      await Net.call('apiTeacherMark', classId, b.dataset.id, b.dataset.mark);
      if (b.closest('#checkscard')) await poll(); else await showResults(classId);
    },
    async qaimark(b) {
      const inConsole = !!b.closest('#checkscard'), classId = b.dataset.class;
      b.disabled = true; b.textContent = 'Marking…';
      try { await Net.call('apiTeacherAiMark', classId, b.dataset.id); }
      catch (e) { alert(e.message); b.disabled = false; b.textContent = 'Mark with AI'; return; }
      if (inConsole) { cs.painted = ''; await poll(); } else await showResults(classId);
    },
    async sumdraft(b) {
      ed.sumOpen = true; b.disabled = true; b.textContent = 'Asking the AI…';
      try { await Net.call('apiTeacherAiSummary', ed.bookId, b.dataset.id); } catch (e) { alert(e.message); }
      await reloadSummaries();
    },
    async sumall() {
      const todo = ed.summaries.filter(s => !s.text);
      ed.sumOpen = true;
      for (let i = 0; i < todo.length; i++) {
        if (!$('#checkslot')) return;                                  // left the page
        ed.sumWorking = 'Drafting ' + (i + 1) + ' of ' + todo.length + '…'; paintEditor();
        try { await Net.call('apiTeacherAiSummary', ed.bookId, todo[i].chapter); } catch (e) { alert(e.message); break; }
        ed.summaries = await Net.call('apiTeacherSummaries', ed.bookId);
      }
      ed.sumWorking = ''; await reloadSummaries();
    },
    async sumsave(b) { ed.sumOpen = true; await Net.call('apiTeacherSummarySave', ed.bookId, b.dataset.id, $('#sum-' + b.dataset.id).value); b.blur(); await reloadSummaries(); },
    async sumapprove() { ed.sumOpen = true; await Net.call('apiTeacherSummaryApproveAll', ed.bookId); await reloadSummaries(); },
  };
  const forms = {
    async qform(form) {
      const msg = $('#qformmsg');
      const kind = $('#qkind').value;
      const q = { id: ed.editing ? ed.editing.id : '', kind: kind, prompt: $('#qprompt').value, afterPara: Number($('#qpara').value) || 0 };
      if (kind !== 'mc') q.model = $('#qmodel').value;
      if (kind === 'mc') { q.options = $('#qopts').value.split('\n').map(x => x.trim()).filter(Boolean); q.answer = Number($('#qright').value) - 1; }
      try {
        const saved = await Net.call('apiTeacherQuestionSave', ed.bookId, $('#qchap').value, q);
        ed.editing = null; ed.chapter = saved.chapter;
        await reloadEditor();
      } catch (e) { msg.innerHTML = '<div class="error" role="alert">' + esc(e.message) + '</div>'; }
    },
  };

  window.Checks = { acts: acts, forms: forms, pulseBar: pulseBar, panelHtml: panelHtml, show: show, forgetQuestions: forgetQuestions, mountEditor: mountEditor, consoleHtml: consoleHtml, mountConsole: mountConsole, stopConsole: stopConsole, mountResults: mountResults,
    resetPulse: () => { pulseMine = ''; } };
})();
