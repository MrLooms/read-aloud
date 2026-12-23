// Word tools. Students: tap a word for a short definition, hear it, keep it in "My words". Teachers: the word list for a book
// (written by hand or suggested by AI and approved here) and a heatmap of the words students tapped in a live read.
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = sel => document.querySelector(sel);

  function wordKey(raw) {
    let t = String(raw == null ? '' : raw).toLowerCase().replace(/[\u2019\u2018`]/g, "'");
    t = t.replace(/^[^a-z\u00c0-\u024f]+|[^a-z\u00c0-\u024f]+$/g, '').replace(/'s$/, '');
    return /^[a-z\u00c0-\u024f]+(?:['-][a-z\u00c0-\u024f]+)*$/.test(t) && t.length <= 40 ? t : '';
  }

  /* ---------- speaking (the browser's own voice) ---------- */

  const canSpeak = () => 'speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function';
  function say(text) {
    if (!canSpeak()) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US'; u.rate = 0.9;
    speechSynthesis.speak(u);
  }

  /* ---------- the student's word sheet ---------- */

  let sheet = null, current = null, tappedSpan = null;

  function closeSheet() {
    if (sheet) { sheet.remove(); sheet = null; }
    if (tappedSpan) { tappedSpan.classList.remove('tapped'); tappedSpan = null; }
    current = null;
    if (canSpeak()) speechSynthesis.cancel();
  }

  function sheetHtml(w, state) {
    const speak = canSpeak();
    return '<div class="wsheet-head"><strong class="wsheet-word">' + esc(w.word) + '</strong>' + (w.pos ? ' <span class="muted">' + esc(w.pos) + '</span>' : '') +
      '<button type="button" class="secondary small" data-w="close" aria-label="Close">✕</button></div>' +
      (state === 'loading' ? '<p class="muted">Looking…</p>' :
        state === 'error' ? '<p>' + esc(w.message) + '</p>' :
        w.found ? '<p class="wsheet-def">' + esc(w.definition) + '</p>' + (w.source === 'dictionary' ? '<p class="muted">From the dictionary. It might not match this story.</p>' : '') : '<p class="muted">No help for this word yet. Your teacher can see you tapped it.</p>') +
      '<div class="row">' + (speak ? '<button type="button" class="secondary small" data-w="sayword">🔊 Hear the word</button>' : '') +
      (speak && w.found ? '<button type="button" class="secondary small" data-w="saydef">🔊 Hear it explained</button>' : '') +
      (state === 'ok' ? '<button type="button" class="small" data-w="save"' + (w.saved ? ' disabled' : '') + '>' + (w.saved ? '✓ In My words' : '☆ Keep in My words') + '</button>' : '') + '</div>';
  }

  function paintSheet(state) {
    if (!sheet) {
      sheet = document.createElement('div');
      sheet.className = 'wsheet'; sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-label', 'Word help');
      sheet.addEventListener('click', onSheetClick);
      document.body.appendChild(sheet);
    }
    sheet.innerHTML = sheetHtml(current, state);
  }

  async function onSheetClick(ev) {
    const b = ev.target.closest('[data-w]');
    if (!b) return;
    const act = b.dataset.w;
    if (act === 'close') return closeSheet();
    if (act === 'sayword') return say(current.word);
    if (act === 'saydef') return say(current.word + '. ' + current.definition);
    if (act === 'save') {
      b.disabled = true;
      try { await Net.call('apiStudentGlossarySave', current.word); current.saved = true; paintSheet('ok'); }
      catch (e) { b.disabled = false; alert(e.message); }
    }
  }
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') { closeSheet(); closeGlossary(); } });

  // Called by the reader when a student taps a word.
  async function tap(index, token, span) {
    const key = wordKey(token);
    if (!key || document.body.classList.contains('nowords')) return;
    closeSheet();
    tappedSpan = span; span.classList.add('tapped');
    current = { word: key };
    paintSheet('loading');
    const mine = current;
    try {
      const r = await Net.call('apiStudentDefine', key);
      if (current !== mine) return;
      current = r;
      paintSheet('ok');
    } catch (e) {
      if (current !== mine) return;
      current = { word: key, message: e.message };
      paintSheet('error');
    }
  }

  /* ---------- My words ---------- */

  let gloss = null;
  function closeGlossary() { if (gloss) { gloss.remove(); gloss = null; } }

  async function openGlossary() {
    closeSheet(); closeGlossary();
    gloss = document.createElement('div');
    gloss.className = 'gloss'; gloss.setAttribute('role', 'dialog'); gloss.setAttribute('aria-label', 'My words');
    gloss.addEventListener('click', async ev => {
      const b = ev.target.closest('[data-g]');
      if (!b) return;
      if (b.dataset.g === 'close') return closeGlossary();
      if (b.dataset.g === 'say') return say(b.dataset.text);
      if (b.dataset.g === 'remove') { try { await Net.call('apiStudentGlossaryRemove', b.dataset.id); await paintGlossary(); } catch (e) { alert(e.message); } }
    });
    document.body.appendChild(gloss);
    await paintGlossary();
  }

  async function paintGlossary() {
    let items = [];
    try { items = await Net.call('apiStudentGlossary'); } catch (e) { if (gloss) gloss.innerHTML = '<p>' + esc(e.message) + '</p>'; return; }
    if (!gloss) return;
    gloss.innerHTML = '<div class="gloss-card"><div class="row space"><h2 style="margin:0">My words</h2><button type="button" data-g="close">Close</button></div>' +
      (items.length ? '<table><tbody>' + items.map(g => '<tr><td><strong>' + esc(g.word) + '</strong></td><td>' + (g.definition ? esc(g.definition) : '<span class="muted">no help yet</span>') + '</td><td class="row">' +
        (canSpeak() ? '<button type="button" class="secondary small" data-g="say" data-text="' + esc(g.word) + '" aria-label="Hear ' + esc(g.word) + '">🔊</button>' : '') +
        '<button type="button" class="secondary small" data-g="remove" data-id="' + g.id + '" aria-label="Remove ' + esc(g.word) + '">Remove</button></td></tr>').join('') + '</tbody></table>'
        : '<p class="muted">Tap a word while you read, then choose "Keep in My words". It will be here.</p>') + '</div>';
  }

  /* ---------- the teacher's word list (on a saved book) ---------- */

  let vs = { bookId: '', chapters: [], list: [], dictionary: true, ai: false, chapter: '', suggestions: null, working: '' };

  function vocabHtml() {
    return '<div class="card"><h2>Word help</h2><p class="muted">Words you list here get a short definition when a student taps them. A word you have not defined shows a plain dictionary meaning instead (if you leave that on below), marked as the dictionary\'s. ' +
      'The AI can draft definitions for a chapter\'s hard words (it sees only that chapter\'s text); you read and change them before they are saved.</p>' +
      (vs.ai ? '<div class="row"><select id="vchap" aria-label="Chapter to suggest words for">' + vs.chapters.map(c => '<option value="' + c.id + '"' + (c.id === vs.chapter ? ' selected' : '') + '>' + esc(c.title) + '</option>').join('') + '</select>' +
        '<button data-act="vsuggest"' + (vs.working ? ' disabled' : '') + '>Suggest words with AI</button> <span class="muted">' + esc(vs.working) + '</span></div>' : '') +
      (vs.suggestions ? suggestionsHtml() : '') +
      '<p><label class="check"><input type="checkbox" id="vdict"' + (vs.dictionary ? ' checked' : '') + '> Show a dictionary meaning for words I have not defined</label></p>' +
      (vs.list.length ? '<details><summary><strong>' + vs.list.length + ' words defined</strong></summary><table><tbody>' + vs.list.map(v => '<tr><td><strong>' + esc(v.word) + '</strong></td><td>' + esc(v.definition) + '</td><td class="row">' +
        '<button class="secondary small" data-act="vedit" data-id="' + v.id + '">Edit</button><button class="secondary small" data-act="vdel" data-id="' + v.id + '">Remove</button></td></tr>').join('') + '</tbody></table></details>' : '<p class="muted">No words defined yet.</p>') +
      '<form id="vadd"><div class="row"><div style="flex:1;min-width:8em"><label for="vword">Word</label><input id="vword" type="text" maxlength="40" required></div>' +
      '<div style="flex:4;min-width:16em"><label for="vdef">Definition</label><input id="vdef" type="text" maxlength="400" required></div></div><div class="msg"></div><p><button type="submit" class="secondary">Add a word</button></p></form></div>';
  }

  function suggestionsHtml() {
    const s = vs.suggestions;
    if (!s.length) return '<div class="notice">The AI found no new words to suggest in that chapter.</div>';
    return '<div class="notice"><strong>' + s.length + ' suggestions.</strong> Untick any you do not want and change any definition, then add them.</div>' +
      '<table><tbody>' + s.map((x, i) => '<tr><td><input type="checkbox" data-sug="' + i + '" checked aria-label="Add ' + esc(x.forms.join(', ')) + '"></td><td><strong>' + esc(x.forms.join(', ')) + '</strong>' + (x.pos ? ' <span class="muted">' + esc(x.pos) + '</span>' : '') + '</td>' +
        '<td style="width:60%"><input type="text" data-sugdef="' + i + '" maxlength="300" value="' + esc(x.definition) + '"></td></tr>').join('') + '</tbody></table>' +
      '<p class="row"><button data-act="vaddsug">Add the ticked words</button><button class="secondary" data-act="vcancelsug">Cancel</button></p>';
  }

  function paintVocab() { const slot = $('#vocabslot'); if (!slot) return; if (document.activeElement && slot.contains(document.activeElement) && /INPUT/.test(document.activeElement.tagName)) return; slot.innerHTML = vocabHtml(); }

  async function reloadVocab() { const r = await Net.call('apiTeacherVocab', vs.bookId); vs.list = r.words; vs.dictionary = r.dictionary; paintVocab(); }

  async function mountVocab(bookId, chapters) {
    vs = { bookId: bookId, chapters: chapters.map(c => ({ id: c.id, title: c.title })), list: [], dictionary: true, ai: false, chapter: chapters[0] ? chapters[0].id : '', suggestions: null, working: '' };
    try { vs.ai = (await Net.call('apiTeacherAiReady')).ready; } catch (e) { /* no AI */ }
    try { const r = await Net.call('apiTeacherVocab', bookId); vs.list = r.words; vs.dictionary = r.dictionary; } catch (e) { /* empty */ }
    paintVocab();
  }

  const acts = {
    async vsuggest() {
      vs.chapter = $('#vchap').value; vs.working = 'Asking the AI…'; paintVocab();
      try { vs.suggestions = (await Net.call('apiTeacherAiVocab', vs.bookId, vs.chapter, null)).suggestions; }
      catch (e) { alert(e.message); }
      vs.working = ''; paintVocab();
    },
    async vcancelsug() { vs.suggestions = null; paintVocab(); },
    async vaddsug() {
      const items = [];
      (vs.suggestions || []).forEach((x, i) => {
        const box = $('[data-sug="' + i + '"]'), def = $('[data-sugdef="' + i + '"]');
        if (box && box.checked && def && def.value.trim()) x.forms.forEach(f => items.push({ word: f, definition: def.value.trim(), pos: x.pos }));
      });
      if (!items.length) return alert('Tick at least one word.');
      for (let i = 0; i < items.length; i += 300) await Net.call('apiTeacherVocabSave', vs.bookId, items.slice(i, i + 300));
      vs.suggestions = null;
      await reloadVocab();
    },
    async vdel(b) { await Net.call('apiTeacherVocabDelete', vs.bookId, b.dataset.id); await reloadVocab(); },
    async vedit(b) {
      const v = vs.list.find(x => x.id === b.dataset.id);
      const next = prompt('Definition of "' + v.word + '":', v.definition);
      if (next == null || !next.trim()) return;
      await Net.call('apiTeacherVocabSave', vs.bookId, [{ word: v.word, definition: next.trim(), pos: v.pos }]);
      await reloadVocab();
    },
    async wordsopen() { await openGlossary(); },

    // ---- the heatmap in the live console
    async heatrefresh() { await loadHeat(); },
    async heatdefine(b) {
      const word = b.dataset.word;
      b.disabled = true;
      try {
        const r = await Net.call('apiTeacherAiVocab', heat.bookId, heat.chapterId, [word]);
        const s = r.suggestions[0];
        const given = prompt('Definition of "' + word + '" (change it if you like):', s ? s.definition : '');
        if (given && given.trim()) await Net.call('apiTeacherVocabSave', heat.bookId, [{ word: word, definition: given.trim(), pos: s ? s.pos : '' }]);
      } catch (e) { alert(e.message); }
      await loadHeat();
    },
    async heatwrite(b) {
      const given = prompt('Definition of "' + b.dataset.word + '":', '');
      if (given && given.trim()) { try { await Net.call('apiTeacherVocabSave', heat.bookId, [{ word: b.dataset.word, definition: given.trim() }]); } catch (e) { alert(e.message); } }
      await loadHeat();
    },
  };
  document.addEventListener('change', async ev => {
    if (ev.target.id !== 'vdict') return;
    try { await Net.call('apiTeacherVocabDictionary', vs.bookId, ev.target.checked); vs.dictionary = ev.target.checked; } catch (e) { ev.target.checked = !ev.target.checked; alert(e.message); }
  });
  const forms = {
    async vadd(form) {
      try {
        await Net.call('apiTeacherVocabSave', vs.bookId, [{ word: $('#vword').value, definition: $('#vdef').value }]);
        $('#vword').value = ''; $('#vdef').value = '';
        await reloadVocab();
      } catch (e) { form.querySelector('.msg').innerHTML = '<div class="error" role="alert">' + esc(e.message) + '</div>'; }
    },
  };

  /* ---------- heatmap (the teacher's console) ---------- */

  let heat = { classId: '', bookId: '', chapterId: '', ai: false };

  function heatCard(classId, bookId, chapterId) {
    heat = { classId: classId, bookId: bookId, chapterId: chapterId, ai: false };
    Net.call('apiTeacherAiReady').then(r => { heat.ai = r.ready; }).catch(() => {});
    return '<details class="card" id="heatcard"><summary><strong>Words students looked up</strong></summary><div id="heat"><p class="muted">Open to see.</p></div>' +
      '<p><button class="secondary small" data-act="heatrefresh">Refresh</button></p></details>';
  }

  async function loadHeat() {
    const box = $('#heat');
    if (!box) return;
    try {
      const rows = await Net.call('apiTeacherLookups', heat.classId, heat.chapterId);
      box.innerHTML = rows.length ? '<table><thead><tr><th>Word</th><th>Students</th><th>Taps</th><th></th></tr></thead><tbody>' + rows.map(r =>
        '<tr><td><strong>' + esc(r.word) + '</strong></td><td>' + r.students + '</td><td>' + r.count + '</td><td class="row">' +
        (r.defined ? '<span class="muted">defined</span>' : (heat.ai ? '<button class="small" data-act="heatdefine" data-word="' + esc(r.word) + '">Define with AI</button>' : '') +
          '<button class="secondary small" data-act="heatwrite" data-word="' + esc(r.word) + '">Write a definition</button>') + '</td></tr>').join('') + '</tbody></table>'
        : '<p class="muted">No words looked up yet in this chapter.</p>';
    } catch (e) { box.innerHTML = '<div class="error">' + esc(e.message) + '</div>'; }
  }
  document.addEventListener('toggle', ev => { if (ev.target.id === 'heatcard' && ev.target.open) loadHeat(); }, true);

  window.Words = { tap: tap, acts: acts, forms: forms, mountVocab: mountVocab, heatCard: heatCard, openGlossary: openGlossary, close: () => { closeSheet(); closeGlossary(); }, wordKey: wordKey, closeSheet: closeSheet };
})();
