// Reactions. Student: a row of buttons under the text; a tap lights up, starts a wait, and leaves the emoji at that spot on their own screen.
// Teacher: a tally during a reading and, if switched on, where in the text each reaction was sent (never on the projector).
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = sel => document.querySelector(sel);
  const LIST = [['love', '❤️', 'Love it'], ['funny', '😂', 'Funny'], ['surprised', '😮', 'Surprised'], ['sad', '😢', 'Sad'], ['wonder', '🤔', 'I wonder'], ['confused', '😕', 'Confused']];
  const marker = () => (window.Reader && Reader.current()) || null;

  // one marker per word: its emojis (counted when repeated) and a note for the pointer
  function marks(rows, note) {
    const at = {};
    rows.forEach(r => { (at[r.word] = at[r.word] || []).push(r); });
    return Object.keys(at).map(w => {
      const n = {};
      at[w].forEach(r => { n[r.kind] = (n[r.kind] || 0) + 1; });
      return { word: Number(w), text: LIST.filter(k => n[k[0]]).map(k => k[1] + (n[k[0]] > 1 ? n[k[0]] : '')).join(''), title: note(at[w]) };
    });
  }

  /* ================= the student ================= */

  let mine = [], until = 0, picked = '', sending = false;

  function barHtml() {
    return '<div class="reactbar" role="group" aria-label="React to the story"><span class="muted">React:</span>' +
      LIST.map(r => '<button type="button" class="react" data-act="react" data-kind="' + r[0] + '" title="' + r[2] + '" aria-label="' + r[2] + '">' + r[1] + '</button>').join('') +
      '<span id="reactwait" class="muted" aria-live="polite"></span></div>';
  }

  function paintBar() {
    const bar = $('.reactbar');
    if (!bar) return;
    const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    bar.querySelectorAll('.react').forEach(b => {
      b.disabled = left > 0 || sending;
      b.classList.toggle('on', (left > 0 || sending) && b.dataset.kind === picked);
    });
    const note = $('#reactwait');
    const words = left > 0 ? 'Next one in ' + left + 's' : '';
    if (note && note.textContent !== words) note.textContent = words;
  }
  setInterval(paintBar, 500);

  function paintMine() { const r = marker(); if (r && $('.reactbar')) r.mark(marks(mine, () => 'Your reaction')); }

  // data is what the poll returns: { mine: [{kind, word}], wait: seconds }
  function show(data) {
    if (!data) return;
    mine = data.mine;
    if (data.wait > 0) until = Math.max(until, Date.now() + (data.wait - 1) * 1000);
    paintBar(); paintMine();
  }
  function forget() { mine = []; until = 0; picked = ''; }

  /* ================= the teacher ================= */

  const SHOW = 'read-aloud-reactspots';
  const spotsOn = () => localStorage.getItem(SHOW) === 'on';
  let con = null;   // { classId, timer, last }

  const consoleHtml = () => '<div class="card" id="reactcard"><h2>Reactions</h2><div id="rtally"></div></div>';
  const spotsHtml = () => '<label class="check"><input type="checkbox" id="rspots"' + (spotsOn() ? ' checked' : '') + '> Show on the text where students reacted</label>';

  function paintSpots() {
    const r = marker();
    if (!r || !con || !con.last) return;
    r.mark(spotsOn() ? marks(con.last.spots, rows => LIST.filter(k => rows.some(x => x.kind === k[0])).map(k => k[1] + ' ' + rows.filter(x => x.kind === k[0]).map(x => x.name).join(', ')).join('\n')) : []);
  }

  function paintTally(d) {
    const box = $('#rtally');
    if (!box) return;
    const html = '<div class="row rtally">' + LIST.map(r => '<span class="rcell" title="' + esc(d.names[r[0]].join(', ')) + '"><span class="remoji">' + r[1] + '</span> <b>' + d.counts[r[0]] + '</b> <span class="muted">' + r[2] + '</span></span>').join('') + '</div>' +
      (d.confusedNow.length ? '<p class="muted">Confused in the last 3 minutes: ' + esc(d.confusedNow.join(', ')) + '</p>' : '');
    if (box.dataset.key !== html) { box.dataset.key = html; box.innerHTML = html; }
  }

  async function poll() {
    if (!con || !$('#reactcard')) { stopConsole(); return; }
    const classId = con.classId;
    let d;
    try { d = await Net.call('apiTeacherReactions', classId); } catch (e) { return; }
    if (!con || con.classId !== classId || !d.active) return;
    con.last = d;
    paintTally(d); paintSpots();
  }

  function mountConsole(classId) { stopConsole(); con = { classId: classId, last: null, timer: setInterval(poll, 2500) }; poll(); }
  function stopConsole() { if (con) { clearInterval(con.timer); con = null; } }

  document.addEventListener('change', ev => {
    if (ev.target.id !== 'rspots') return;
    localStorage.setItem(SHOW, ev.target.checked ? 'on' : 'off');
    paintSpots();
  });

  const acts = {
    async react(b) {
      if (sending || until > Date.now()) return;
      sending = true; picked = b.dataset.kind; paintBar();
      const r = marker();
      try {
        const sent = await Net.call('apiStudentReact', picked, r ? r.word() : -1);
        until = Date.now() + sent.wait * 1000;
        if (sent.word >= 0) { mine = mine.concat([{ kind: sent.kind, word: sent.word }]); paintMine(); }
      } catch (e) { const note = $('#reactwait'); if (note) note.textContent = e.message; }
      sending = false; paintBar();
    },
  };

  window.Reactions = { acts: acts, barHtml: barHtml, show: show, forget: forget, consoleHtml: consoleHtml, spotsHtml: spotsHtml, mountConsole: mountConsole, stopConsole: stopConsole };
})();
