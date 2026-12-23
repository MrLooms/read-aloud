// The live read: the teacher's console, and the student's screen that follows it.
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = sel => document.querySelector(sel);
  const WPM_STEP = 10;

  /* ---------- the teacher's class card ---------- */

  // remembered on this computer; on unless the teacher turns it off
  const KEEP = 'read-aloud-keep';
  const keepOn = () => localStorage.getItem(KEEP) !== 'off';
  const chapterOptions = (list, chosen) => list.map(c => '<option value="' + c.id + '"' + (c.id === chosen ? ' selected' : '') + '>' + esc(c.title) + ' (' + c.words + ' words, about ' + Math.max(1, Math.round(c.words / 150)) + ' min)</option>').join('');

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
    // open the list where this class is: the chapter it did not finish, or the one after the last it did
    const last = sess.last;
    const book = books.find(b => last && b.id === last.book) || books[0];
    try { chapters = await Net.call('apiTeacherChapterList', book.id); } catch (e) { /* empty */ }
    const at = last ? chapters.findIndex(c => c.id === last.chapter) : -1;
    const pick = at < 0 ? 0 : Math.min(chapters.length - 1, at + (last.finished ? 1 : 0));
    return '<div class="card"><h2>Reading together</h2>' + (at < 0 ? '' : '<p>Last time: <strong>' + esc(chapters[at].title) + '</strong> (' + (last.finished ? 'finished' : 'not finished; starting it carries on where you stopped') + ').</p>') +
      '<form id="livestart"><label for="lbook">Book</label>' +
      '<select id="lbook" data-live-book>' + books.map(b => '<option value="' + b.id + '"' + (b.id === book.id ? ' selected' : '') + '>' + esc(b.title) + '</option>').join('') + '</select>' +
      '<label for="lchap">Read</label><select id="lchap">' + chapterOptions(chapters, chapters[pick] && chapters[pick].id) + '</select>' +
      '<label class="check"><input type="checkbox" id="lkeep"' + (keepOn() ? ' checked' : '') + '> Students can reread the chapters they have already had</label><div id="msg"></div>' +
      '<p><button type="submit" data-class="' + classId + '">Start reading</button></p>' +
      '<p class="muted">Students see only the chapter being read, and earlier ones if ticked.</p></form></div>';
  }

  document.addEventListener('change', async ev => {
    const sel = ev.target.closest && ev.target.closest('[data-live-book]');
    if (!sel) return;
    const target = $('#lchap');
    try { target.innerHTML = chapterOptions(await Net.call('apiTeacherChapterList', sel.value)); } catch (e) { target.innerHTML = ''; }
  });

  /* ---------- the teacher's console (the control window) ---------- */

  let con = null;   // { classId, data, st, offset }

  const offsetFrom = (serverNow, t0) => serverNow - (t0 + Date.now()) / 2;

  // The reading screen is its own window. The two talk so that it follows at once instead of at its next check.
  const chan = window.BroadcastChannel ? new BroadcastChannel('read-aloud-screen') : null;
  const tellScreen = () => { if (chan) chan.postMessage({ changed: true }); };
  if (chan) chan.addEventListener('message', ev => {
    if (ev.data && ev.data.toggle && con && ev.data.toggle === con.classId && $('#liveconsole')) control(con.st.paused ? 'play' : 'pause');
  });

  const TABS = [['text', 'Text'], ['responses', 'Responses'], ['class', 'Class'], ['settings', 'Settings']];
  let contab = 'text', current = {}, seen = new Set();

  // Discussion, sketches and answers report what they hold, so the Responses tab can show how many are new.
  function note(kind, ids) { current[kind] = ids; paintBadge(); }
  function paintBadge() {
    const badge = $('#respbadge');
    if (!badge) return;
    const all = [].concat(...Object.values(current));
    if (contab === 'responses') all.forEach(id => seen.add(id));
    const n = all.filter(id => !seen.has(id)).length;
    badge.textContent = n; badge.hidden = !n;
  }
  function showTab(id) {
    contab = id;
    document.querySelectorAll('.contab').forEach(b => { const on = b.dataset.tab === id; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    document.querySelectorAll('.conpane').forEach(p => { p.hidden = p.dataset.pane !== id; });
    paintBadge();
    if (id === 'text' && Reader.current()) { Reader.current().relayout(); Reader.current().jump(); }
  }

  const switchesHtml = (classId, off) => '<div class="card"><h2>Students in this class can</h2>' +
    [['words', 'Tap words for meanings'], ['sketch', 'Sketch']].map(x => '<label class="check"><input type="checkbox" data-switch="' + x[0] + '"' + (off && off[x[0]] ? '' : ' checked') + '> ' + x[1] + '</label>').join('') + '</div>';

  async function openConsole(classId) {
    Reader.unmount();
    const t0 = Date.now();
    const data = await Net.call('apiTeacherSession', classId);
    if (!data.active) return RA.viewClass(classId);
    stopConsoleAudio();
    if (!con || con.classId !== classId) { contab = 'text'; seen = new Set(); }
    current = {};
    con = { classId: classId, data: data, st: data.session, offset: offsetFrom(data.session.now, t0), audioInfo: data.audioInfo || null, engine: null };
    const idx = data.chapters.findIndex(c => c.id === data.session.chapter);
    const next = data.chapters[idx + 1];
    con.next = next || null;
    const pane = (id, html) => '<div class="conpane" data-pane="' + id + '">' + html + '</div>';
    RA.page(RA.top('', '<button class="secondary" data-act="liveback">Back to the class</button>') +
      '<div id="liveconsole"><h1>' + esc(data.bookTitle) + ' &ndash; ' + esc(data.chapterTitle) + '</h1>' +
      '<p class="muted">' + esc(data.className) + ' &middot; ' + data.students + ' students.</p>' +
      '<div class="consolebar card"><div class="row">' +
        '<button id="cplay" data-act="livetoggle"></button>' +
        '<span class="row" role="group" aria-label="Reading speed"><button class="secondary" data-act="livewpm" data-d="-' + WPM_STEP + '" aria-label="Slower">&minus;</button>' +
          '<span id="cwpm" class="wpm" aria-live="polite"></span><button class="secondary" data-act="livewpm" data-d="' + WPM_STEP + '" aria-label="Faster">+</button></span>' +
        '<button class="secondary" data-act="livestartover">To the start</button>' +
        '<button data-act="livescreen">Reading screen ↗</button>' +
      '</div>' + (data.audioInfo ? '<div class="row" style="margin-top:8px"><label class="check"><input type="checkbox" id="caudio"> Read with the audiobook</label>' +
        '<label for="crate" class="inline">Speed</label><select id="crate">' + [70, 80, 90, 100, 110, 120, 130].map(v => '<option value="' + v + '"' + (v === (data.session.rate || 100) ? ' selected' : '') + '>' + v + '%</option>').join('') + '</select>' +
        '<label class="check"><input type="checkbox" id="csound"> Play the sound on this computer</label></div>' : '') +
      (next ? '<div class="row" style="margin-top:8px"><button id="cnext" data-act="livenext" hidden>Next chapter: ' + esc(next.title) + ' &rarr;</button></div>' : '') +
      '<div class="contabs" role="group" aria-label="What to see">' + TABS.map(t => '<button type="button" class="contab" data-act="livetab" data-tab="' + t[0] + '">' + t[1] + (t[0] === 'responses' ? ' <span id="respbadge" class="badge awaynow" hidden></span>' : '') + '</button>').join('') +
      '</div><div id="cmsg"></div></div>' +
      pane('text', '<p class="muted">Click a line to move the class there.</p>' + Reactions.spotsHtml() + '<div id="rbox"></div>') +
      pane('responses', (window.Checks ? Checks.consoleHtml() : '') + Discuss.consoleHtml() + Sketch.consoleHtml()) +
      pane('class', Reactions.consoleHtml() + Away.consoleHtml() + (window.Words && Net.role() !== 'sub' ? Words.heatCard(classId, data.bookId, data.session.chapter) : '')) +
      pane('settings', '<div class="card"><h2>While reading</h2>' + (window.Checks ? Checks.settingsHtml() : '') + '</div>' + switchesHtml(classId, data.off) + Reader.prefsHtml() +
        '<p><button class="danger" data-act="liveend" data-id="' + classId + '" data-console="1">End the reading</button></p>') +
      '</div>', false);
    document.querySelector('.page').classList.add('wide');
    con.clock = Reader.clockFor(() => con && con.st, () => con ? con.offset : 0, () => con && con.audioInfo && con.audioInfo.times);
    Reader.mount($('#rbox'), { text: data.text, copyable: true, clock: con.clock, onPick: word => control('seek', word) });
    showTab(contab);
    paintControls();
    if (window.Checks) Checks.mountConsole(classId, data.bookId, data.session.chapter);
    Discuss.mountConsole(classId);
    Reactions.mountConsole(classId);
    Sketch.mountConsole(classId);
    Away.mountConsole(classId);
    tellScreen();
  }

  /* ---------- the reading screen (its own window, for the projector) ---------- */

  let screen = null;    // { classId, st, offset, key, audioInfo, timer, busy }

  function openScreen(classId) {
    screen = { classId: classId, st: null, offset: 0, key: '', audioInfo: null, timer: null, busy: false };
    document.body.classList.add('projector', 'screenwin');
    document.title = 'Reading screen';
    RA.page('<div id="screen"><div class="screenbar row"><button type="button" id="sfull">⛶ Full screen</button><span class="muted">Drag this window to the projector first. Space plays and pauses.</span></div>' +
      Reader.prefsHtml() + '<p id="sstate" class="muted" aria-live="polite"></p><div id="rbox"></div></div>', false);
    $('#sfull').addEventListener('click', () => document.documentElement.requestFullscreen().catch(() => {}));
    Discuss.mountScreen(classId);
    Sketch.mountScreen(classId);
    screenPoll();
    screen.timer = setInterval(screenPoll, 1000);
  }

  async function screenPoll() {
    if (!screen || screen.busy) return;
    screen.busy = true;
    try {
      const t0 = Date.now();
      const data = await Net.call('apiTeacherSession', screen.classId, screen.key);
      const note_ = $('#sstate');
      if (!data.active) {
        if (screen.key !== 'none') { screen.key = 'none'; screen.st = null; Reader.unmount(); $('#rbox').innerHTML = ''; }
        note_.textContent = 'No reading right now. It shows up here when you start one.';
      } else {
        screen.st = data.session; screen.offset = offsetFrom(data.session.now, t0);
        note_.textContent = '';
        if (!data.same) {
          screen.key = data.key; screen.audioInfo = data.audioInfo || null;
          Reader.mount($('#rbox'), { text: data.text, copyable: true, clock: Reader.clockFor(() => screen && screen.st, () => screen.offset, () => screen.audioInfo && screen.audioInfo.times) });
        } else if (Reader.current()) Reader.current().refresh();
      }
    } catch (e) { const el = $('#sstate'); if (el) el.textContent = 'Reconnecting…'; }
    screen.busy = false;
  }
  if (chan) chan.addEventListener('message', ev => { if (ev.data && ev.data.changed) screenPoll(); });
  document.addEventListener('keydown', ev => {
    if (!screen || ev.key !== ' ' || /^(INPUT|SELECT|TEXTAREA|BUTTON|SUMMARY)$/.test(ev.target.tagName)) return;
    ev.preventDefault();
    if (chan) chan.postMessage({ toggle: screen.classId });     // the control window does the pausing, and its sound follows
  });
  document.addEventListener('fullscreenchange', () => {
    document.body.classList.toggle('full', !!document.fullscreenElement);
    if (Reader.current()) Reader.current().relayout();
  });

  function paintControls() {
    if (!con || !$('#cplay')) return;
    $('#cplay').textContent = con.st.paused ? '▶ Play' : '❚❚ Pause';
    $('#cwpm').textContent = con.st.audio ? 'set by the audio' : con.st.wpm + ' words/min';
    document.querySelectorAll('[data-act=livewpm]').forEach(b => { b.disabled = !!con.st.audio; });
    const a = $('#caudio'); if (a) a.checked = !!con.st.audio;
    const r = $('#crate'); if (r) { r.value = String(con.st.rate || 100); r.disabled = !con.st.audio; }
  }

  // "Next chapter" shows once the reading is in the last lines of this one.
  function paintNext() {
    const b = $('#cnext');
    if (!b || !con || !con.clock) return;
    const pos = con.clock();
    b.hidden = !(pos !== null && pos >= con.st.wordCount - 30);
  }
  setInterval(paintNext, 500);

  function stopConsoleAudio() { if (con && con.engine) { con.engine.stop(); con.engine = null; } }

  document.addEventListener('change', async ev => {
    if (!con) return;
    const sw = ev.target.dataset && ev.target.dataset.switch;
    if (sw) {
      try { await Net.call('apiTeacherSwitch', con.classId, sw, ev.target.checked); }
      catch (e) { ev.target.checked = !ev.target.checked; alert(e.message); }
      return;
    }
    if (ev.target.id === 'caudio') await control('audio', ev.target.checked);
    else if (ev.target.id === 'crate') await control('rate', Number(ev.target.value));
    else if (ev.target.id === 'csound') {
      if (ev.target.checked) {
        con.engine = con.engine || AudioPlay.create(() => con.st, () => con.offset, (state, msg) => { const box = $('#cmsg'); if (box && state === 'error') box.innerHTML = '<div class="error" role="alert">' + esc(msg) + '</div>'; });
        con.engine.setInfo(con.audioInfo); con.engine.start();
      } else stopConsoleAudio();
    }
  });

  async function control(action, value, keep) {
    if (!con) return;
    const t0 = Date.now();
    // move locally at once so the page feels instant; the server's answer then replaces it
    if (action === 'seek') {
      const sec = con.st.audio && con.audioInfo ? Math.max(0, con.audioInfo.times[value] - 0.2) : value;
      con.st = Object.assign({}, con.st, { startWord: sec, startedAt: Date.now() + con.offset });
    }
    try {
      const r = await Net.call('apiTeacherSessionControl', con.classId, action, value, !!keep);
      if (r.session) { con.st = r.session; con.offset = offsetFrom(r.session.now, t0); }
      const box = $('#cmsg'); if (box) box.innerHTML = '';
    } catch (e) { const box = $('#cmsg'); if (box) box.innerHTML = '<div class="error" role="alert">' + esc(e.message) + '</div>'; }
    tellScreen();
    paintControls();
    if (Reader.current()) Reader.current().refresh();
  }

  // Space plays and pauses, unless a control has the keyboard.
  document.addEventListener('keydown', ev => {
    if (!con || !$('#liveconsole')) return;
    if (ev.key !== ' ' || /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(ev.target.tagName)) return;
    ev.preventDefault();
    control(con.st.paused ? 'play' : 'pause');
  });

  /* ---------- the student's screen ---------- */

  let liveTap = [];
  let audioInfo = null, haveAudio = '', engine = null, soundMuted = false, audStatus = '';
  let on = false, st = null, offset = 0, have = '', liveTitle = '', liveBook = '', liveText = '', kept = [], mode = 'home', failures = 0;

  function readerPage(title, bookTitle, text, isKept, tappable) {
    RA.page(RA.top('') + '<span id="livemark" hidden></span>' +
      '<h1>' + esc(title) + '</h1><p class="muted">' + esc(bookTitle) + ' <span class="taphint"> &middot; Tap a word to see what it means.</span></p>' + Away.noticeHtml() +
      '<div class="row space livebar"><span id="livestate" class="livestate" aria-live="polite"></span><span id="aud"></span><span id="liveconn"></span><button class="secondary small" data-act="wordsopen">My words</button>' +
        (isKept ? '<button data-act="livenow">Back to the live reading</button>' : '<span id="keptslot"></span>') + '</div>' +
      Reader.prefsHtml() + '<div class="livecols"><div class="livemain"><div id="rbox"></div>' + (isKept ? '' : Reactions.barHtml()) + '</div>' + (window.Checks ? Checks.panelHtml() : '') + '</div>');
    document.querySelector('.page').classList.add('wide', 'live');
    if (window.Checks) Checks.show(st && st.questions);
    Discuss.show(st && st.discuss);
    Sketch.mount(); Sketch.show(st && st.sketch);
    Tracker.mount();
    Reader.mount($('#rbox'), { text: text, tappable: tappable || [], onWord: window.Words ? Words.tap : null, clock: isKept ? null : Reader.clockFor(() => st, () => offset, () => audioInfo && audioInfo.times) });
    if (!isKept) Reactions.show(st && st.react);
    if (engine) engine.setMuted(isKept || soundMuted);
    paintKept(); paintState(); paintAudio();
  }

  function paintAudio() {
    const el = $('#aud');
    if (!el) return;
    if (!st || !st.audio || !audioInfo) { el.innerHTML = ''; return; }
    if (!engine || (engine.isBlocked() && audStatus === 'blocked')) el.innerHTML = '<button data-act="audiojoin">🔊 ' + (engine ? 'Tap to start the sound' : 'Join the audio (use headphones)') + '</button>';
    else el.innerHTML = '<button class="secondary" data-act="audiomute">' + (soundMuted ? '🔇 Sound off' : '🔊 Sound on') + '</button>' + (audStatus === 'error' ? ' <span class="muted">The recording could not load. Retrying…</span>' : '');
  }

  function stopSound() { if (engine) { engine.stop(); engine = null; } audStatus = ''; }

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
      readerPage(r.title, 'An earlier chapter', r.text, true, r.tappable);
    } catch (e) { alert(e.message); }
  });

  async function loop() {
    const here = $('#livemark');
    if (!here || !Net.signedIn() || Net.role() !== 'student') { Away.stop(); on = false; stopSound(); Reader.unmount(); paintSwitches(); return; }
    let delay = 2000;
    try {
      const t0 = Date.now();
      const r = await Net.call('apiStudentSession', have, haveAudio);
      const t1 = Date.now();
      failures = 0;
      const conn = $('#liveconn'); if (conn) conn.textContent = '';
      paintSwitches(r.off);
      if (!r.active) {
        if (window.Checks) Checks.forgetQuestions();
        Discuss.forget();
        Tracker.forget();
        Away.stop();
        Reactions.forget();
        if (mode !== 'home') { mode = 'home'; have = ''; haveAudio = ''; audioInfo = null; st = null; stopSound(); Reader.unmount(); on = false; return RA.home(); }
      } else {
        st = r.session; st.questions = r.questions || []; st.discuss = r.discuss; st.react = r.react; st.sketch = r.sketch; if (st.sketch) st.sketch.pad = r.pad; offset = st.now - (t0 + t1) / 2; kept = r.visible || [];
        if (window.Checks) { if (r.text !== undefined) { Checks.forgetQuestions(); Reactions.forget(); } Checks.show(st.questions); }
        Discuss.show(st.discuss);
        Reactions.show(st.react);
        Sketch.show(st.sketch);
        Away.tick();
        if (r.text !== undefined) { audioInfo = null; haveAudio = ''; }
        if (r.audioInfo !== undefined) { audioInfo = r.audioInfo; haveAudio = st.chapter; if (engine) engine.setInfo(audioInfo); }
        if (r.text !== undefined) { have = st.chapter; liveTitle = r.title; liveBook = r.bookTitle; liveText = r.text; liveTap = r.tappable; if (mode !== 'kept') { mode = 'read'; readerPage(liveTitle, liveBook, liveText, false, liveTap); } }
        else if (mode === 'read') { paintKept(); paintState(); paintAudio(); }
      }
    } catch (e) {
      failures++;
      const conn = $('#liveconn');
      if (conn && failures >= 2) conn.innerHTML = '<span class="muted">Reconnecting…</span>';
      delay = Math.min(8000, 2000 + failures * 1000);
    }
    setTimeout(loop, delay);
  }

  // what the teacher has turned off disappears from the student's page
  function paintSwitches(off) {
    const c = document.body.classList;
    c.toggle('nowords', !!(off && off.words));
    c.toggle('nosketch', !!(off && off.sketch));
    if (off && off.words && window.Words) Words.closeSheet();
    const open = document.querySelector('.sidetab.on[data-tab=k]');
    if (off && off.sketch && open) document.querySelector('.sidetab[data-tab=q]').click();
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
      Reader.unmount(); stopConsoleAudio(); con = null; tellScreen();
      await RA.viewClass(b.dataset.id);
    },
    async liveback() { const id = con && con.classId; Reader.unmount(); stopConsoleAudio(); con = null; if (id) await RA.viewClass(id); },
    async livetoggle() { await control(con.st.paused ? 'play' : 'pause'); },
    async livewpm(b) { await control('wpm', con.st.wpm + Number(b.dataset.d)); },
    async livestartover() { await control('seek', 0); },
    async livescreen() {
      // a window of its own to drag to the projector; it carries this sign-in with it
      if (!window.open('?screen=reading&class=' + encodeURIComponent(con.classId), 'ra-reading', 'popup,width=1100,height=750')) alert('The browser blocked the new window. Allow pop-ups for this site, then try again.');
    },
    async livetab(b) { showTab(b.dataset.tab); },
    async livenext() {
      if (!con.next || !confirm('Move the class on to ' + con.next.title + '? Any open question closes.')) return;
      await control('release', con.next.id, keepOn());
      await openConsole(con.classId);
    },
    async audiojoin() {
      engine = engine || AudioPlay.create(() => st, () => offset, state => { audStatus = state; paintAudio(); });
      engine.setInfo(audioInfo); engine.setMuted(soundMuted || mode === 'kept'); engine.start(); audStatus = ''; paintAudio();
    },
    async audiomute() { soundMuted = !soundMuted; if (engine) engine.setMuted(soundMuted || mode === 'kept'); paintAudio(); },
    async livenow() { mode = 'read'; readerPage(liveTitle, liveBook, liveText, false, liveTap); },
  };
  const forms = {
    async livestart(form, btn) {
      const keep = $('#lkeep').checked;
      localStorage.setItem(KEEP, keep ? 'on' : 'off');
      await Net.call('apiTeacherStartSession', btn.dataset.class, $('#lchap').value, keep);
      await openConsole(btn.dataset.class);
    },
  };

  window.Live = { acts: acts, forms: forms, cardHtml: cardHtml, watch: watch, console: () => con, control: control, note: note, openScreen: openScreen };
})();
