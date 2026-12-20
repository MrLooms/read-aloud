// The live read: the teacher's console, and the student's screen that follows it.
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = sel => document.querySelector(sel);
  const WPM_STEP = 10;

  /* ---------- the teacher's class card ---------- */

  const chapterOptions = list => list.map(c => '<option value="' + c.id + '">' + esc(c.title) + ' (' + c.words + ' words, about ' + Math.max(1, Math.round(c.words / 150)) + ' min)</option>').join('');

  async function cardHtml(classId) {
    let sess = { active: false };
    try { sess = await Net.call('apiTeacherSession', classId); } catch (e) { /* the card just offers to start */ }
    if (sess.active) {
      return '<div class="card"><h2>Reading together</h2><p><strong>Live now:</strong> ' + esc(sess.bookTitle) + ' &ndash; ' + esc(sess.chapterTitle) + '</p>' +
        '<div class="row"><button data-act="liveopen" data-id="' + classId + '">Open the reading</button>' +
        '<button class="danger" data-act="liveend" data-id="' + classId + '">End the reading</button></div></div>';
    }
    let books = [], chapters = [];
    try { books = await Net.call('apiTeacherBooks'); } catch (e) { /* none */ }
    if (!books.length) return '<div class="card"><h2>Reading together</h2><p class="muted">Add a book first (on the main page), then you can start reading it with this class.</p></div>';
    try { chapters = await Net.call('apiTeacherChapterList', books[0].id); } catch (e) { /* empty */ }
    return '<div class="card"><h2>Reading together</h2><form id="livestart"><label for="lbook">Book</label>' +
      '<select id="lbook" data-live-book>' + books.map(b => '<option value="' + b.id + '">' + esc(b.title) + '</option>').join('') + '</select>' +
      '<label for="lchap">Start with</label><select id="lchap">' + chapterOptions(chapters) + '</select><div id="msg"></div>' +
      '<p><button type="submit" data-class="' + classId + '">Start reading</button></p>' +
      '<p class="muted">Students see only the chapter you release, when you release it.</p></form></div>';
  }

  document.addEventListener('change', async ev => {
    const sel = ev.target.closest && ev.target.closest('[data-live-book]');
    if (!sel) return;
    const target = $('#lchap');
    try { target.innerHTML = chapterOptions(await Net.call('apiTeacherChapterList', sel.value)); } catch (e) { target.innerHTML = ''; }
  });

  /* ---------- the teacher's console ---------- */

  let con = null;   // { classId, data, st, offset }

  const offsetFrom = (serverNow, t0) => serverNow - (t0 + Date.now()) / 2;

  async function openConsole(classId) {
    Reader.unmount();
    const t0 = Date.now();
    const data = await Net.call('apiTeacherSession', classId);
    if (!data.active) return RA.viewClass(classId);
    con = { classId: classId, data: data, st: data.session, offset: offsetFrom(data.session.now, t0) };
    const idx = data.chapters.findIndex(c => c.id === data.session.chapter);
    const next = data.chapters[idx + 1];
    RA.page(RA.top('', '<button class="secondary" data-act="liveback">Back to the class</button>') +
      '<div id="liveconsole"><h1>' + esc(data.bookTitle) + ' &ndash; ' + esc(data.chapterTitle) + '</h1>' +
      '<p class="muted">' + esc(data.className) + ' &middot; ' + data.students + ' students. Click a line to move the class there.</p>' +
      '<div class="consolebar card"><div class="row">' +
        '<button id="cplay" data-act="livetoggle"></button>' +
        '<span class="row" role="group" aria-label="Reading speed"><button class="secondary" data-act="livewpm" data-d="-' + WPM_STEP + '" aria-label="Slower">&minus;</button>' +
          '<span id="cwpm" class="wpm" aria-live="polite"></span><button class="secondary" data-act="livewpm" data-d="' + WPM_STEP + '" aria-label="Faster">+</button></span>' +
        '<button class="secondary" data-act="livestartover">To the start</button>' +
        '<button class="secondary" data-act="liveprojector">Projector view</button>' +
      '</div><div class="row" style="margin-top:8px">' +
        '<select id="crel" aria-label="Chapter to release">' + data.chapters.map(c => '<option value="' + c.id + '"' + (next && c.id === next.id ? ' selected' : '') + '>' + esc(c.title) + (c.id === data.session.chapter ? ' (now)' : '') + '</option>').join('') + '</select>' +
        '<label class="check"><input type="checkbox" id="ckeep" checked> Keep earlier chapters open to students</label>' +
        '<button data-act="liverelease">Release this chapter</button>' +
        '<button class="danger" data-act="liveend" data-id="' + classId + '" data-console="1">End the reading</button>' +
      '</div><div id="cmsg"></div></div>' + Reader.prefsHtml() + '<div id="rbox"></div></div>', false);
    document.querySelector('.page').classList.add('wide');
    Reader.mount($('#rbox'), { text: data.text, copyable: true, clock: Reader.clockFor(() => con && con.st, () => con ? con.offset : 0), onPick: word => control('seek', word) });
    paintControls();
  }

  function paintControls() {
    if (!con || !$('#cplay')) return;
    $('#cplay').textContent = con.st.paused ? '▶ Play' : '❚❚ Pause';
    $('#cwpm').textContent = con.st.wpm + ' words/min';
  }

  async function control(action, value, keep) {
    if (!con) return;
    const t0 = Date.now();
    // move locally at once so the page feels instant; the server's answer then replaces it
    if (action === 'seek') con.st = Object.assign({}, con.st, { startWord: value, startedAt: Date.now() + con.offset });
    try {
      const r = await Net.call('apiTeacherSessionControl', con.classId, action, value, !!keep);
      if (r.session) { con.st = r.session; con.offset = offsetFrom(r.session.now, t0); }
      const box = $('#cmsg'); if (box) box.innerHTML = '';
    } catch (e) { const box = $('#cmsg'); if (box) box.innerHTML = '<div class="error" role="alert">' + esc(e.message) + '</div>'; }
    paintControls();
    if (Reader.current()) Reader.current().refresh();
  }

  // Space plays and pauses, unless a control has the keyboard.
  document.addEventListener('keydown', ev => {
    if (!con || !$('#liveconsole')) return;
    if (ev.key === 'Escape' && document.body.classList.contains('projector')) return setProjector(false);
    if (ev.key !== ' ' || /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(ev.target.tagName)) return;
    ev.preventDefault();
    control(con.st.paused ? 'play' : 'pause');
  });

  function setProjector(on) {
    document.body.classList.toggle('projector', on);
    if (on && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
    if (!on && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    let bar = $('#projbar');
    if (on && !bar) {
      bar = document.createElement('div'); bar.id = 'projbar'; bar.className = 'projbar';
      // this bar sits outside the app area, so it has its own buttons
      bar.innerHTML = '<button type="button" id="pplay"></button> <button type="button" class="secondary" id="pexit">Exit projector view</button>';
      bar.querySelector('#pplay').addEventListener('click', () => control(con.st.paused ? 'play' : 'pause'));
      bar.querySelector('#pexit').addEventListener('click', () => setProjector(false));
      document.body.appendChild(bar);
    }
    if (!on && bar) bar.remove();
    if (Reader.current()) Reader.current().relayout();
  }
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('projector')) setProjector(false); });
  setInterval(() => { const b = $('#pplay'); if (b && con) b.textContent = con.st.paused ? '▶ Play' : '❚❚ Pause'; if (!$('#liveconsole') && document.body.classList.contains('projector')) setProjector(false); }, 400);

  /* ---------- the student's screen ---------- */

  let on = false, st = null, offset = 0, have = '', liveTitle = '', liveBook = '', liveText = '', kept = [], mode = 'home', failures = 0;

  function readerPage(title, bookTitle, text, isKept) {
    RA.page(RA.top('') + '<span id="livemark" hidden></span>' +
      '<h1>' + esc(title) + '</h1><p class="muted">' + esc(bookTitle) + '</p>' +
      '<div class="row space livebar"><span id="livestate" class="livestate" aria-live="polite"></span><span id="liveconn"></span>' +
        (isKept ? '<button data-act="livenow">Back to the live reading</button>' : '<span id="keptslot"></span>') + '</div>' +
      Reader.prefsHtml() + '<div id="rbox"></div>');
    document.querySelector('.page').classList.add('wide');
    Reader.mount($('#rbox'), { text: text, clock: isKept ? null : Reader.clockFor(() => st, () => offset) });
    paintKept(); paintState();
  }

  function paintKept() {
    const slot = $('#keptslot');
    if (!slot) return;
    slot.innerHTML = kept.length ? '<label class="inline" for="keptsel">Earlier chapters</label> <select id="keptsel"><option value="">Choose…</option>' +
      kept.map(k => '<option value="' + k.id + '">' + esc(k.title) + '</option>').join('') + '</select>' : '';
  }

  function paintState() {
    const el = $('#livestate');
    if (!el || mode !== 'read') return;
    el.textContent = st && st.paused ? '⏸ Paused. The highlight will move when your teacher starts reading.' : '● Follow the highlighted line';
  }

  document.addEventListener('change', async ev => {
    if (ev.target.id !== 'keptsel' || !ev.target.value) return;
    try {
      const r = await Net.call('apiStudentChapter', ev.target.value);
      mode = 'kept';
      readerPage(r.title, 'An earlier chapter', r.text, true);
    } catch (e) { alert(e.message); }
  });

  async function loop() {
    const here = $('#livemark');
    if (!here || !Net.signedIn() || Net.role() !== 'student') { on = false; Reader.unmount(); return; }
    let delay = 2000;
    try {
      const t0 = Date.now();
      const r = await Net.call('apiStudentSession', have);
      const t1 = Date.now();
      failures = 0;
      const conn = $('#liveconn'); if (conn) conn.textContent = '';
      if (!r.active) {
        if (mode !== 'home') { mode = 'home'; have = ''; st = null; Reader.unmount(); on = false; return RA.home(); }
      } else {
        st = r.session; offset = st.now - (t0 + t1) / 2; kept = r.visible || [];
        if (r.text !== undefined) { have = st.chapter; liveTitle = r.title; liveBook = r.bookTitle; liveText = r.text; if (mode !== 'kept') { mode = 'read'; readerPage(liveTitle, liveBook, liveText, false); } }
        else if (mode === 'read') { paintKept(); paintState(); }
      }
    } catch (e) {
      failures++;
      const conn = $('#liveconn');
      if (conn && failures >= 2) conn.innerHTML = '<span class="muted">Reconnecting…</span>';
      delay = Math.min(8000, 2000 + failures * 1000);
    }
    setTimeout(loop, delay);
  }

  function watch() {
    if (!on) { on = true; mode = 'home'; have = ''; st = null; setTimeout(loop, 0); }
  }

  /* ---------- clicks and forms ---------- */

  const acts = {
    async liveopen(b) { await openConsole(b.dataset.id); },
    async liveend(b) {
      if (!confirm('End the reading for this class? Students go back to their home page.')) return;
      await Net.call('apiTeacherSessionControl', b.dataset.id, 'end');
      Reader.unmount(); con = null; setProjector(false);
      await RA.viewClass(b.dataset.id);
    },
    async liveback() { const id = con && con.classId; Reader.unmount(); con = null; setProjector(false); if (id) await RA.viewClass(id); },
    async livetoggle() { await control(con.st.paused ? 'play' : 'pause'); },
    async livewpm(b) { await control('wpm', con.st.wpm + Number(b.dataset.d)); },
    async livestartover() { await control('seek', 0); },
    async liveprojector() { setProjector(!document.body.classList.contains('projector')); },
    async liverelease() {
      const id = $('#crel').value;
      if (id === con.st.chapter && !confirm('Start this chapter again from the beginning?')) return;
      await control('release', id, $('#ckeep').checked);
      await openConsole(con.classId);
    },
    async livenow() { mode = 'read'; readerPage(liveTitle, liveBook, liveText, false); },
  };
  const forms = {
    async livestart(form, btn) {
      await Net.call('apiTeacherStartSession', btn.dataset.class, $('#lchap').value);
      await openConsole(btn.dataset.class);
    },
  };

  window.Live = { acts: acts, forms: forms, cardHtml: cardHtml, watch: watch };
})();
