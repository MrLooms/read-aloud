// Sub codes. Teacher: a card on the main page to make and cancel them. Substitute: the box on the sign-in page, then the classes.
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = sel => document.querySelector(sel);
  const when = ts => new Date(ts).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  /* ================= the teacher ================= */

  let fresh = '';    // the code just made, shown once

  const cardHtml = () => '<div class="card" id="subslot"></div>';

  async function mount() {
    const slot = $('#subslot');
    if (!slot) return;
    let all;
    try { all = await Net.call('apiTeacherSubCodes'); } catch (e) { slot.remove(); return; }
    const line = c => '<tr><td>Made ' + esc(when(c.made)) + '</td><td>' + (c.state === 'in use' ? '<strong>In use</strong> since ' + esc(when(c.used))
      : c.state === 'ended' ? 'Used ' + esc(when(c.used)) : c.state === 'not used yet' ? 'Not used yet, good until ' + esc(when(c.expires)) : esc(c.state === 'expired' ? 'Never used' : 'Cancelled' + (c.used ? ', was used ' + when(c.used) : ''))) +
      '</td><td>' + (c.state === 'in use' || c.state === 'not used yet' ? '<button type="button" class="secondary small" data-act="subcancel" data-id="' + c.id + '">Cancel</button>' : '') + '</td></tr>';
    slot.innerHTML = '<h2>Sub code</h2><p class="muted">For a substitute. They can run your classes until the end of the day: start and control the reading, ask questions, and see and show what students send during it. They cannot delete anything, change accounts or passwords, open reports or past records, or download.</p>' +
      (fresh ? '<div class="notice"><p>Write this down now. It is shown only once.</p><p class="kcode">' + esc(fresh) + '</p><p>On the sign-in page at <b>' + esc(location.host) + '</b>, press <b>Use a sub code</b> and type it. It works once, within 48 hours.</p></div>' : '') +
      '<p><button type="button" data-act="submake">Make a sub code</button></p>' + (all.length ? '<table><tbody>' + all.map(line).join('') + '</tbody></table>' : '');
  }

  /* ================= the substitute ================= */

  const signInHtml = message => '<h1>Substitute teacher</h1><p class="muted">Type the code the teacher left for you. It works once, so stay in this tab all day.</p>' +
    '<form id="subform" class="card"><label for="subcode">Sub code</label><input id="subcode" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" placeholder="XXXX-XXXX" required>' +
    '<div id="msg">' + (message ? '<div class="error" role="alert">' + esc(message) + '</div>' : '') + '</div>' +
    '<p><button type="submit">Sign in</button> <button type="button" class="secondary" data-act="back">Back</button></p></form>';

  async function home() {
    const dash = await Net.call('apiTeacherDash');
    RA.page(RA.top('Substitute') + '<h1>' + esc(dash.name) + '’s classes</h1>' +
      '<p class="muted">You can run the reading until the end of today. Keep this tab open: the code cannot be used again.</p>' +
      '<div class="card"><table><tbody>' + dash.classes.map(c => '<tr><td><strong>' + esc(c.name) + '</strong> <span class="muted">' + c.count + ' students</span></td><td><button data-act="open" data-id="' + c.id + '">Open</button></td></tr>').join('') + '</tbody></table></div>');
  }

  async function viewClass(id) {
    const dash = await Net.call('apiTeacherDash');
    const cls = dash.classes.find(c => c.id === id);
    if (!cls) return home();
    const card = await Live.cardHtml(id);
    RA.page(RA.top('Substitute', '<button class="secondary" data-act="home">All classes</button>') + '<h1>' + esc(cls.name) + '</h1>' + card);
  }

  const acts = {
    async submake() { fresh = (await Net.call('apiTeacherSubCodeMake')).code; await mount(); },
    async subcancel(b) {
      if (!confirm('Cancel this code? Anyone signed in with it is signed out.')) return;
      await Net.call('apiTeacherSubCodeCancel', b.dataset.id);
      await mount();
    },
  };

  window.Sub = { acts: acts, cardHtml: cardHtml, mount: mount, signInHtml: signInHtml, home: home, viewClass: viewClass, forget: () => { fresh = ''; } };
})();
