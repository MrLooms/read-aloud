// The audiobook card on a saved book: send the recordings, wait while the server listens, match them to the book's text, save.
(function () {
  const ui = () => window.RA;
  const num = n => Number(n).toLocaleString();
  let st = { bookId: '', chapters: [], title: '', list: null, maps: [], result: null, sending: '', working: '' };
  let timer = null;

  const naturalSort = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  const clock = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

  // A recording made in the app says in its name which chapter it reads, and is matched to that chapter alone.
  const OWN = /\[([a-z0-9]{15})\]\.wav$/;
  const ownName = c => 'My reading - ' + c.title.replace(/[\\/:*?"<>|\[\]]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) + ' [' + c.id + '].wav';

  // chapters: [{ id, title, text }]; recordings: [{ id, ord, name, duration, words }]; mapBook: Align.mapBook.
  // Audiobook files are matched against the whole book; the teacher's own recording of a chapter (the newest) then wins for it.
  function combine(chapters, recordings, mapBook) {
    const others = recordings.filter(r => !OWN.test(r.name));
    const res = others.length ? mapBook(chapters, others)
      : { maps: [], report: chapters.map(c => ({ chapter: c.id, title: c.title, files: 0, coverage: 0, note: '' })), unmatched: [] };
    chapters.forEach(c => {
      const mine = recordings.filter(r => { const m = OWN.exec(r.name); return m && m[1] === c.id; }).sort((a, b) => b.ord - a.ord)[0];
      if (!mine) return;
      const one = mapBook([c], [mine]);
      const row = res.report.findIndex(x => x.chapter === c.id);
      if (!one.maps.length) { res.unmatched.push(mine.name); return; }
      res.maps = res.maps.filter(m => m.chapter !== c.id).concat(one.maps);
      res.report[row] = Object.assign({}, one.report[0], { note: ('Your own recording. ' + one.report[0].note).trim() });
    });
    return res;
  }

  function html() {
    const { esc } = ui();
    const l = st.list;
    if (!l) return '<div class="card"><h2>Audiobook</h2><p class="muted">Loading…</p></div>';
    if (!l.ready) return '<div class="card"><h2>Audiobook</h2><p class="muted">The audiobook listener is not set up on this server yet. See SETUP.md ("Audiobook alignment").</p></div>';
    const done = l.files.filter(f => f.status === 'done').length, waiting = l.files.filter(f => f.status === 'queued').length, failed = l.files.filter(f => f.status === 'failed').length;
    const covered = st.maps.length;
    const r = st.result;
    return '<div class="card" id="audiocard"><h2>Audiobook</h2>' +
      '<p class="muted">Send the chapter recordings you have the right to use in class (MP3 files). The server listens to each one, then they are matched to this book\'s text so the highlight follows the narrator exactly. Students can only hear the chapter you release.</p>' +
      (covered ? '<div class="notice"><strong>Audio is ready for ' + covered + ' of ' + st.chapters.length + ' chapters.</strong> ' +
        st.maps.filter(m => m.note).length + ' have a warning. <details><summary>Details</summary>' + st.chapters.map(c => { const m = st.maps.find(x => x.chapter === c.id); return '<div>' + esc(c.title) + ': ' + (m ? Math.round(m.coverage * 100) + '% matched, ' + m.files + ' recording' + (m.files > 1 ? 's' : '') + (m.note ? ' (' + esc(m.note) + ')' : '') : '<span class="muted">no audio</span>') + '</div>'; }).join('') + '</details></div>' : '') +
      (l.files.length ? '<p><strong>' + l.files.length + ' recordings:</strong> ' + done + ' listened to' + (waiting ? ', ' + waiting + ' waiting' : '') + (failed ? ', <span style="color:var(--danger)">' + failed + ' failed</span>' : '') + '.</p>' +
        '<details><summary>Show the recordings</summary><table><tbody>' + l.files.map(f => '<tr><td>' + f.ord + '</td><td>' + esc(f.name) + '</td><td class="muted">' + (f.status === 'done' ? clock(f.duration) : esc(f.message || f.status)) + '</td>' +
          '<td><button class="secondary small" data-act="audiodel" data-id="' + f.id + '">Remove</button></td></tr>').join('') + '</tbody></table></details>' : '') +
      (window.Recorder && Recorder.can() ? '<div class="row"><label class="inline" for="recch">Read a chapter yourself</label><select id="recch">' + st.chapters.map(c => '<option value="' + c.id + '"' + (c.id === st.recChapter ? ' selected' : '') + '>' + esc(c.title) + '</option>').join('') + '</select><button type="button" class="secondary" data-act="recopen">🎙 Record</button></div>' : '') +
      '<form id="audiosend"><label for="afiles">Choose recordings (you can pick many at once; they are sent in name order)</label>' +
      '<input id="afiles" type="file" accept="audio/*,.mp3,.m4a,.wav,.ogg,.flac" multiple><div class="msg"></div>' +
      '<p><button type="submit"' + (st.sending ? ' disabled' : '') + '>Send recordings</button> <span id="asending" class="muted">' + esc(st.sending) + '</span></p></form>' +
      (done && !waiting ? '<p><button data-act="audiomatch"' + (st.working ? ' disabled' : '') + '>' + (covered ? 'Match again' : 'Match recordings to the book') + '</button> <span class="muted">' + esc(st.working) + '</span></p>' : '') +
      (r ? '<div class="card"><h3>Match result</h3><table><thead><tr><th>Chapter</th><th>Recordings</th><th>Matched</th><th></th></tr></thead><tbody>' +
        r.report.map(x => '<tr><td>' + esc(x.title) + '</td><td>' + x.files + '</td><td>' + (x.files ? Math.round(x.coverage * 100) + '%' : '—') + '</td><td class="muted">' + esc(x.note || (x.files ? '' : '')) + '</td></tr>').join('') + '</tbody></table>' +
        (r.unmatched.length ? '<div class="notice">Not found in this book: ' + r.unmatched.map(esc).join(', ') + '. (An introduction, credits or a different edition?)</div>' : '') +
        (r.maps.length ? '<p><button data-act="audiosave">Save audio for ' + r.maps.length + ' chapter' + (r.maps.length > 1 ? 's' : '') + '</button></p>' : '<p class="muted">Nothing matched, so there is nothing to save.</p>') + '<div class="msg"></div></div>' : '') +
      (l.files.length ? '<form id="audioclear"><details><summary class="muted">Remove all the audio for this book</summary><label for="aclr">Type the book title to confirm</label><input id="aclr" type="text" autocomplete="off"><div class="msg"></div><p><button class="danger" type="submit">Remove all audio</button></p></details></form>' : '') +
      '</div>';
  }

  function paint() {
    const slot = document.getElementById('audioslot');
    if (!slot) { stopPolling(); return false; }
    // do not wipe what someone is typing or the files they chose
    if (document.activeElement && slot.contains(document.activeElement) && /INPUT/.test(document.activeElement.tagName) && document.activeElement.type !== 'file') return true;
    const files = document.getElementById('afiles');
    if (files && files.files && files.files.length) return true;
    slot.innerHTML = html();
    return true;
  }

  async function refresh() {
    if (!document.getElementById('audioslot')) return stopPolling();
    try {
      const [list, maps] = await Promise.all([Net.call('apiTeacherAudioList', st.bookId), Net.call('apiTeacherAudioMaps', st.bookId)]);
      st.list = list; st.maps = maps;
    } catch (e) { /* try again next time */ }
    paint();
    if (st.list && st.list.files.some(f => f.status === 'queued')) { if (!timer) timer = setInterval(refresh, 4000); }
    else stopPolling();
  }
  function stopPolling() { if (timer) { clearInterval(timer); timer = null; } }

  // chapters: [{ id, title, passages: [{ text }] }] from apiTeacherBook
  function mount(bookId, title, chapters) {
    st = { bookId: bookId, title: title, chapters: chapters, list: null, maps: [], result: null, sending: '', working: '' };
    stopPolling();
    paint();
    refresh();
  }

  async function send(form) {
    const input = form.querySelector('#afiles');
    const files = Array.prototype.slice.call(input.files).sort(naturalSort);
    if (!files.length) throw new Error('Choose the recordings first.');
    const base = st.list ? st.list.files.reduce((n, f) => Math.max(n, f.ord), 0) : 0;
    stopPolling();
    for (let i = 0; i < files.length; i++) {
      st.sending = 'Sending ' + (i + 1) + ' of ' + files.length + ': ' + files[i].name;
      const note = document.getElementById('asending'); if (note) note.textContent = st.sending;
      const body = new FormData();
      body.append('book', st.bookId); body.append('ord', String(base + i + 1)); body.append('file', files[i]);
      try { await Net.upload('/api/ra-audio', body); }
      catch (e) { st.sending = ''; input.value = ''; await refresh(); throw new Error('"' + files[i].name + '" could not be sent: ' + e.message + (i ? ' (' + i + ' were sent before it.)' : '')); }
    }
    st.sending = ''; input.value = '';
    await refresh();
    if (!timer) timer = setInterval(refresh, 4000);
  }

  const textOf = c => c.passages.map(p => p.text).join('\n\n');

  async function sendOwn(chapter, blob) {
    const ord = (st.list ? st.list.files.reduce((n, f) => Math.max(n, f.ord), 0) : 0) + 1;
    const body = new FormData();
    body.append('book', st.bookId); body.append('ord', String(ord)); body.append('file', blob, ownName(chapter));
    await Net.upload('/api/ra-audio', body);
    await refresh();
    if (!timer) timer = setInterval(refresh, 4000);
  }

  document.addEventListener('change', ev => { if (ev.target.id === 'recch') st.recChapter = ev.target.value; });

  async function match() {
    const done = st.list.files.filter(f => f.status === 'done');
    const recordings = [];
    for (let i = 0; i < done.length; i++) {
      st.working = 'Reading ' + (i + 1) + ' of ' + done.length + '…'; paint();
      const h = await Net.call('apiTeacherAudioHeard', st.bookId, done[i].id);
      recordings.push({ id: done[i].id, ord: done[i].ord, name: done[i].name, duration: h.duration, words: h.words });
    }
    st.working = 'Matching to the book…'; paint();
    await new Promise(r => setTimeout(r, 30));          // let the page draw before the work
    st.result = combine(st.chapters.map(c => ({ id: c.id, title: c.title, text: textOf(c) })), recordings, Align.mapBook);
    st.working = '';
    paint();
  }

  const acts = {
    async recopen() {
      const pick = document.getElementById('recch').value, c = st.chapters.find(x => x.id === pick);
      if (c) Recorder.open({ title: c.title, text: textOf(c) }, blob => sendOwn(c, blob));
    },
    async audiomatch() { try { await match(); } catch (e) { st.working = ''; paint(); alert(e.message); } },
    async audiosave(b) {
      const box = b.closest('.card').querySelector('.msg');
      try {
        await Net.call('apiTeacherSaveAudioMaps', st.bookId, st.result.maps);
        st.result = null;
        await refresh();
      } catch (e) { box.innerHTML = '<div class="error" role="alert">' + ui().esc(e.message) + '</div>'; }
    },
    async audiodel(b) {
      if (!confirm('Remove this recording? Any chapter that uses it loses its audio until you match again.')) return;
      await Net.call('apiTeacherAudioDelete', st.bookId, b.dataset.id);
      st.result = null;
      await refresh();
    },
  };
  const forms = {
    async audiosend(form) { try { await send(form); } catch (e) { form.querySelector('.msg').innerHTML = '<div class="error" role="alert">' + ui().esc(e.message) + '</div>'; } },
    async audioclear(form) {
      try {
        await Net.call('apiTeacherAudioClear', st.bookId, form.querySelector('#aclr').value);
        st.result = null; await refresh();
      } catch (e) { form.querySelector('.msg').innerHTML = '<div class="error" role="alert">' + ui().esc(e.message) + '</div>'; }
    },
  };

  window.Audiobook = { combine: combine, ownName: ownName, mount: mount, acts: acts, forms: forms };
})();
