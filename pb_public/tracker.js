// Character and place tracker. Student: a tab beside the text to note who and where, kept with the book.
// Teacher: everyone's notes on the class page, gathered by name.
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = sel => document.querySelector(sel);
  const KINDS = [['character', 'Characters'], ['place', 'Places']];
  const quote = q => q ? '<span class="dquote">' + esc(q) + '</span>' : '';

  // notes gathered under their name, names in the order of the alphabet
  function byName(rows, kind) {
    const names = {};
    rows.filter(r => r.kind === kind).forEach(r => {
      const key = r.name.toLowerCase();
      (names[key] = names[key] || { name: r.name, notes: [] }).notes.push(r);
    });
    return Object.keys(names).sort().map(k => names[k]);
  }

  /* ================= the student ================= */

  let mine = [], draft = { kind: 'character', name: '', note: '' }, open = {};

  const paneHtml = () => '<div class="tpane"><form class="qcard" id="tform"><div class="row"><label class="check"><input type="radio" name="tkind" value="character"' + (draft.kind === 'character' ? ' checked' : '') + '> Character</label>' +
    '<label class="check"><input type="radio" name="tkind" value="place"' + (draft.kind === 'place' ? ' checked' : '') + '> Place</label></div>' +
    '<input id="tname" type="text" maxlength="60" autocomplete="off" aria-label="Name" placeholder="Name" value="' + esc(draft.name) + '">' +
    '<textarea id="tnote" rows="3" maxlength="300" aria-label="What you noticed" placeholder="What did you notice?">' + esc(draft.note) + '</textarea>' +
    '<p class="row"><button type="button" data-act="tadd">Add</button><span class="muted">Only you and your teacher see it.</span></p><p id="tmsg" class="error" role="alert"></p></form><div id="tlist" class="qstack"></div></div>';

  function paint() {
    const el = $('#tlist');
    if (!el) return;
    el.innerHTML = KINDS.map(k => {
      const names = byName(mine, k[0]);
      if (!names.length) return '';
      return '<h3>' + k[1] + '</h3>' + names.map(n => {
        const key = k[0] + ':' + n.name.toLowerCase();
        return '<details class="qcard" data-key="' + esc(key) + '"' + (open[key] ? ' open' : '') + '><summary><strong>' + esc(n.name) + '</strong> <span class="muted">' + n.notes.length + '</span></summary>' +
          n.notes.map(r => '<div class="tnote">' + (r.note ? esc(r.note) : '<span class="muted">(no note)</span>') + '<span class="muted tat">' + esc(r.chapter) + '</span>' + quote(r.quote) +
            '<button type="button" class="link" data-act="tdel" data-id="' + r.id + '">Delete</button></div>').join('') +
          '<p><button type="button" class="secondary small" data-act="tmore" data-kind="' + k[0] + '" data-name="' + esc(n.name) + '">Add to ' + esc(n.name) + '</button></p></details>';
      }).join('');
    }).join('') || '<p class="muted">Note the characters and places you meet. They are kept for the whole book.</p>';
    el.querySelectorAll('details').forEach(d => d.addEventListener('toggle', () => { open[d.dataset.key] = d.open; }));
  }

  // called when the live page has drawn the panel
  async function mount() {
    paint();
    try { mine = await Net.call('apiStudentTracker'); paint(); } catch (e) { /* the next chapter asks again */ }
  }
  function forget() { mine = []; open = {}; draft = { kind: 'character', name: '', note: '' }; }

  document.addEventListener('input', ev => {
    if (ev.target.id === 'tname') draft.name = ev.target.value;
    else if (ev.target.id === 'tnote') draft.note = ev.target.value;
    else if (ev.target.name === 'tkind') draft.kind = ev.target.value;
  });
  document.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.id === 'tname') { ev.preventDefault(); $('#tnote').focus(); } });

  /* ================= the teacher ================= */

  // the class page: what everyone noted, gathered by book and name
  async function mountList(classId) {
    const slot = $('#trackerslot');
    if (!slot) return;
    let all;
    try { all = await Net.call('apiTeacherTracker', classId); } catch (e) { return; }
    const wasOpen = !!slot.querySelector('details[open]');
    const books = all.map(r => r.book).filter((b, i, a) => a.indexOf(b) === i);
    slot.innerHTML = all.length ? '<div class="card"><details' + (wasOpen ? ' open' : '') + '><summary><strong>Characters and places students noted</strong> (' + all.length + ')</summary>' +
      books.map(book => '<h3>' + esc(book) + '</h3>' + KINDS.map(k => {
        const names = byName(all.filter(r => r.book === book), k[0]);
        return names.length ? '<h4>' + k[1] + '</h4>' + names.map(n => '<p class="tname"><strong>' + esc(n.name) + '</strong></p><div class="qanswers">' +
          n.notes.map(r => '<div class="qrow"><div><b>' + esc(r.student) + ':</b> ' + (r.note ? esc(r.note) : '<span class="muted">(no note)</span>') + '<span class="muted tat">' + esc(r.chapter) + '</span>' + quote(r.quote) + '</div>' +
            '<div class="row qmarks"><button type="button" class="secondary small" data-act="ttdel" data-id="' + r.id + '" data-class="' + classId + '">Delete</button></div></div>').join('') + '</div>').join('') : '';
      }).join('')).join('') + '</details></div>' : '';
  }

  async function change(b, name, ...args) {
    const msg = $('#tmsg');
    if (msg) msg.textContent = '';
    b.disabled = true;
    try { mine = await Net.call(name, ...args); paint(); return true; } catch (e) { if (msg) msg.textContent = e.message; else alert(e.message); return false; } finally { b.disabled = false; }
  }

  const acts = {
    async tadd(b) {
      const name = $('#tname').value, note = $('#tnote').value, kind = $('input[name=tkind]:checked').value;
      if (!name.trim()) { $('#tmsg').textContent = 'Type a name first.'; return; }
      const reader = window.Reader && Reader.current();
      open[kind + ':' + name.trim().replace(/\s+/g, ' ').toLowerCase()] = true;
      if (await change(b, 'apiStudentTrackerAdd', kind, name, note, reader ? reader.word() : -1)) { draft.name = draft.note = ''; $('#tname').value = ''; $('#tnote').value = ''; }
    },
    async tmore(b) {
      draft.kind = b.dataset.kind; draft.name = b.dataset.name;
      $('input[name=tkind][value=' + draft.kind + ']').checked = true;
      $('#tname').value = draft.name;
      $('#tnote').focus();
    },
    async tdel(b) { if (confirm('Delete this note?')) await change(b, 'apiStudentTrackerDelete', b.dataset.id); },
    async ttdel(b) {
      if (!confirm('Delete this note?')) return;
      await Net.call('apiTeacherTrackerDelete', b.dataset.class, b.dataset.id);
      await mountList(b.dataset.class);
    },
  };

  window.Tracker = { acts: acts, paneHtml: paneHtml, mount: mount, forget: forget, mountList: mountList };
})();
