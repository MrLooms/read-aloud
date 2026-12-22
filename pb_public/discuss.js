// Discuss. Student: a box to send a question or comment (only the teacher reads it) and the ones the teacher has put up.
// Teacher: the inbox during a reading and on the class page, with "show on screen".
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = sel => document.querySelector(sel);
  const quote = q => q ? '<span class="dquote">' + esc(q) + '</span>' : '';

  /* ================= the student ================= */

  let data = { mine: [], shown: [] }, draft = '';

  // what the teacher has put up; it sits above the tabs so it is seen from any of them
  const shownHtml = () => '<div id="dshown" aria-live="polite"></div>';
  const paneHtml = () => '<div class="dpane"><div class="qcard"><textarea id="dtext" rows="3" maxlength="500" aria-label="A question or comment" placeholder="A question or comment for discussion">' + esc(draft) + '</textarea>' +
    '<p class="row"><button type="button" data-act="dsend">Send</button><span class="muted">Only your teacher sees it.</span></p><p id="dmsg" class="error" role="alert"></p></div><div id="dmine" class="qstack"></div></div>';

  // redraws a list only when it has changed, so nothing flickers on every poll
  function fill(el, key, html) { if (el && el.dataset.key !== key) { el.dataset.key = key; el.innerHTML = html; } }

  function paint() {
    fill($('#dshown'), JSON.stringify(data.shown.map(c => [c.id, c.body, c.quote])), data.shown.length
      ? '<div class="dpicks"><strong>For discussion</strong>' + data.shown.map(c => '<div class="dpick">' + esc(c.body) + quote(c.quote) + '</div>').join('') + '</div>' : '');
    fill($('#dmine'), JSON.stringify(data.mine.map(c => [c.id, c.body])), data.mine.slice().reverse().map(c => '<div class="qcard"><p class="muted">Sent ✓</p>' + esc(c.body) + '</div>').join(''));
  }

  function show(d) { data = d || { mine: [], shown: [] }; paint(); }
  function forget() { data = { mine: [], shown: [] }; draft = ''; }
  document.addEventListener('input', ev => { if (ev.target.id === 'dtext') draft = ev.target.value; });

  /* ================= the teacher ================= */

  let box = null;   // { classId, screen, timer }   screen: the reading screen, which only shows the picks

  const consoleHtml = () => '<div class="card" id="discusscard"><h2>Discussion</h2><div id="dinbox"><p class="muted">Questions and comments from students show up here.</p></div></div>';

  function row(c, classId, when) {
    return '<div class="qrow' + (c.shown && !when ? ' dshowing' : '') + '"><div><b>' + esc(c.name) + ':</b> ' + esc(c.body) + quote(c.quote) +
      (when ? '<span class="muted">' + esc(new Date(c.ts).toLocaleString()) + '</span>' : '') + '</div><div class="row qmarks">' +
      (when ? '' : '<button type="button" class="small' + (c.shown ? '' : ' secondary') + '" data-act="dshow" data-id="' + c.id + '" data-on="' + (c.shown ? '' : '1') + '" data-class="' + classId + '">' + (c.shown ? 'Take off screen' : 'Show on screen') + '</button>') +
      '<button type="button" class="secondary small" data-act="ddel" data-id="' + c.id + '" data-class="' + classId + '">Delete</button></div></div>';
  }

  // the picks, large, over the projector view
  function projector(picks) {
    let el = $('#dproj');
    if (!picks.length) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.id = 'dproj'; document.body.appendChild(el); }
    fill(el, JSON.stringify(picks.map(c => [c.id, c.body, c.quote])), '<strong>For discussion</strong>' + picks.map(c => '<div class="dpick">' + esc(c.body) + quote(c.quote) + '</div>').join(''));
  }

  async function poll() {
    if (!box || !$(box.screen ? '#screen' : '#discusscard')) { stopConsole(); return; }
    const classId = box.classId;
    let all;
    try { all = await Net.call('apiTeacherComments', classId); } catch (e) { return; }
    if (!box || box.classId !== classId) return;
    const live = all.filter(c => c.live);
    if (box.screen) { projector(live.filter(c => c.shown).reverse()); return; }
    if (!$('#dinbox')) return;
    Live.note('comments', live.map(c => 'c' + c.id));
    fill($('#dinbox'), JSON.stringify(live.map(c => [c.id, c.name, c.body, c.shown])), live.length
      ? '<div class="qanswers">' + live.map(c => row(c, classId)).join('') + '</div>' : '<p class="muted">Questions and comments from students show up here.</p>');
  }

  function mount(classId, screen) { stopConsole(); box = { classId: classId, screen: screen, timer: setInterval(poll, screen ? 1500 : 2500) }; poll(); }
  const mountConsole = classId => mount(classId, false), mountScreen = classId => mount(classId, true);
  function stopConsole() { if (box) { clearInterval(box.timer); box = null; } const el = $('#dproj'); if (el) el.remove(); }

  // the class page: everything sent, so it can be read after class
  async function mountList(classId) {
    const slot = $('#commentslot');
    if (!slot) return;
    let all;
    try { all = await Net.call('apiTeacherComments', classId); } catch (e) { return; }
    const open = !!slot.querySelector('details[open]');
    slot.innerHTML = all.length ? '<div class="card"><details' + (open ? ' open' : '') + '><summary><strong>Student questions and comments</strong> (' + all.length + ')</summary><div class="qanswers">' + all.map(c => row(c, classId, true)).join('') + '</div></details></div>' : '';
  }

  const acts = {
    async dsend(b) {
      const area = $('#dtext'), msg = $('#dmsg');
      msg.textContent = '';
      if (!area.value.trim()) { msg.textContent = 'Write something first.'; return; }
      b.disabled = true;
      const reader = window.Reader && Reader.current();
      try {
        const sent = await Net.call('apiStudentComment', area.value, reader ? reader.word() : -1);
        area.value = ''; draft = '';
        if (!data.mine.some(c => c.id === sent.id)) data.mine.push(sent);
        paint();
      } catch (e) { msg.textContent = e.message; }
      b.disabled = false;
    },
    async dshow(b) { await Net.call('apiTeacherCommentShow', b.dataset.class, b.dataset.id, !!b.dataset.on); await poll(); },
    async ddel(b) {
      if (!confirm('Delete this comment?')) return;
      await Net.call('apiTeacherCommentDelete', b.dataset.class, b.dataset.id);
      if (b.closest('#commentslot')) await mountList(b.dataset.class); else await poll();
    },
  };

  window.Discuss = { acts: acts, shownHtml: shownHtml, paneHtml: paneHtml, paint: paint, show: show, forget: forget, consoleHtml: consoleHtml, mountConsole: mountConsole, mountScreen: mountScreen, stopConsole: stopConsole, mountList: mountList };
})();
