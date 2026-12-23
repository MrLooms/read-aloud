// Read-Aloud: sign in, teacher classes and students, student first password and joining a class.
// books.js (Phase 1) adds the teacher's books. Later phases add the reading screens.
(function () {
  const app = document.getElementById('app');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (sel, root) => (root || app).querySelector(sel);
  const val = sel => ($(sel) ? $(sel).value : '');
  const page = (html, narrow) => { if (window.Words) Words.close(); if (window.Checks) { Checks.stopConsole(); } if (window.Discuss) Discuss.stopConsole(); if (window.Reactions) Reactions.stopConsole(); if (window.Sketch) Sketch.stopConsole(); if (window.Away) Away.stopConsole(); app.innerHTML = '<div class="page' + (narrow ? ' narrow' : '') + '">' + html + '</div>'; };
  const err = msg => '<div class="error" role="alert">' + esc(msg) + '</div>';
  const showError = (e, where) => { const box = $(where || '#msg'); if (box) box.innerHTML = err(e.message || 'Something went wrong.'); };
  const busy = async (btn, fn) => {
    if (btn) btn.disabled = true;
    try { return await fn(); } finally { if (btn) btn.disabled = false; }
  };
  const top = (name, extra) => '<div class="topbar"><div><strong>Read-Aloud</strong> <span class="muted">' + esc(name || '') + '</span></div><div class="row">' + (extra || '') +
    '<button class="secondary" data-act="signout">Sign out</button></div></div>';

  let state = { who: 'student', signup: false, username: '' };

  /* ---------- sign in ---------- */

  function viewLogin(message, good) {
    // nothing of the last person's is left for the next one on a shared computer
    if (window.Sub) Sub.forget(); document.body.classList.remove('sub'); if (window.Sketch) Sketch.reset(); if (window.Tracker) Tracker.forget(); if (window.Away) Away.stop(); if (window.Discuss) Discuss.forget(); if (window.Reactions) Reactions.forget(); if (window.Checks) Checks.forgetQuestions();
    if (state.signup) return viewSignup();
    if (state.sub) { page(Sub.signInHtml(message), true); $('#subcode').focus(); return; }
    const teacher = state.who === 'teacher';
    page('<h1>Read-Aloud</h1><p class="muted">Sign in to follow along with the class novel.</p>' +
      '<div class="tabs" role="group" aria-label="Who are you?">' +
      '<button data-act="who" data-who="student" aria-pressed="' + !teacher + '">Student</button>' +
      '<button data-act="who" data-who="teacher" aria-pressed="' + teacher + '">Teacher</button></div>' +
      '<form id="login" class="card">' +
      '<label for="user">' + (teacher ? 'Email' : 'Username') + '</label>' +
      '<input id="user" type="' + (teacher ? 'email' : 'text') + '" autocomplete="username" autocapitalize="none" required>' +
      '<label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password" required>' +
      '<div id="msg">' + (message ? '<div class="' + (good ? 'notice' : 'error') + '" role="alert">' + esc(message) + '</div>' : '') + '</div>' +
      '<p><button type="submit">Sign in</button></p></form>' +
      (teacher ? '<p class="muted">New teacher? <button class="link" data-act="signup">Sign up with an invite code</button></p>' : '') +
      '<p class="muted">Substitute teacher? <button class="link" data-act="subscreen">Use a sub code</button></p>', true);
    const input = $('#user'); if (input) input.focus();
  }

  function viewSignup() {
    page('<h1>Teacher sign-up</h1><p class="muted">You need an invite code from the person who runs this server.</p>' +
      '<form id="signup" class="card">' +
      '<label for="code">Invite code</label><input id="code" type="text" autocapitalize="characters" placeholder="XXXXX-XXXXX" required>' +
      '<label for="name">Your name</label><input id="name" type="text" autocomplete="name" required>' +
      '<label for="email">Email</label><input id="email" type="email" autocomplete="email" required>' +
      '<label for="pw">Choose a password (8 or more characters)</label><input id="pw" type="password" autocomplete="new-password" required>' +
      '<div id="msg"></div><p><button type="submit">Create my account</button> <button type="button" class="secondary" data-act="back">Back</button></p></form>', true);
  }

  /* ---------- student ---------- */

  async function viewStudent() {
    let me;
    try { me = await Net.call('apiMe'); } catch (e) { return viewLogin(e.message); }
    if (me.role !== 'student') return viewTeacher();
    state.username = me.username;
    if (me.mustChange) return viewChoosePassword(me);
    page(top(me.name) + '<h1>Hello, ' + esc(me.name) + '</h1>' +
      (me.className ? '<div class="card"><p>Your class: <strong>' + esc(me.className) + '</strong></p>' +
        '<p class="muted">When your teacher starts reading, the story will appear here by itself. Keep this page open.</p><span id="livemark" hidden></span></div>'
        : '<div class="card"><p>You are not in a class right now.</p></div>') +
      '<div class="card"><h2>' + (me.className ? 'Join a different class' : 'Join a class') + '</h2>' +
      '<form id="join"><label for="code">Class code from your teacher</label><input id="code" type="text" autocapitalize="characters" maxlength="8" autocomplete="off">' +
      '<div id="msg"></div><p><button type="submit">Join</button></p></form></div>' +
      '<div class="card"><h2>Change my password</h2><form id="change"><label for="cur">Current password</label><input id="cur" type="password" autocomplete="current-password" required>' +
      '<label for="new">New password</label><input id="new" type="password" autocomplete="new-password" required>' +
      '<div id="msg2"></div><p><button type="submit">Change password</button></p></form></div>');
    if (me.className) Live.watch();
  }

  function viewChoosePassword(me) {
    page(top(me.name) + '<h1>Choose your own password</h1><p>Your teacher gave you a one-time password. Pick a new one that only you know. Use at least 4 characters.</p>' +
      '<form id="first" class="card"><label for="new">New password</label><input id="new" type="password" autocomplete="new-password" required>' +
      '<label for="new2">Type it again</label><input id="new2" type="password" autocomplete="new-password" required>' +
      '<div id="msg"></div><p><button type="submit">Save my password</button></p></form>', true);
  }

  /* ---------- teacher ---------- */

  async function viewTeacher() {
    let dash, books = [];
    try { dash = await Net.call('apiTeacherDash'); } catch (e) { return viewLogin(e.message); }
    try { books = await Net.call('apiTeacherBooks'); } catch (e) { /* the class list still works */ }
    page(top(dash.name, dash.owner ? '<button class="secondary" data-act="accounts">Accounts</button>' : '') +
      '<h1>My classes</h1>' +
      (dash.classes.length ? '<div class="card"><table><thead><tr><th>Class</th><th>Students</th><th>Class code</th><th></th></tr></thead><tbody>' +
        dash.classes.map(c => '<tr><td><strong>' + esc(c.name) + '</strong></td><td>' + c.count + '</td><td><code>' + esc(c.code) + '</code>' + (c.locked ? ' <span class="muted">(locked)</span>' : '') +
          '</td><td><button data-act="open" data-id="' + c.id + '">Open</button></td></tr>').join('') + '</tbody></table></div>'
        : '<div class="card"><p>No classes yet. Add your first one below.</p></div>') +
      '<div class="card"><h2>Add a class</h2><form id="addclass"><label for="cname">Class name</label><input id="cname" type="text" maxlength="60" required>' +
      '<div id="msg"></div><p><button type="submit">Add class</button></p></form></div>' +
      Books.listHtml(books) + Sub.cardHtml() +
      '<div class="card"><h2>My password</h2><form id="tpw"><label for="cur">Current password</label><input id="cur" type="password" autocomplete="current-password" required>' +
      '<label for="new">New password (8 or more characters)</label><input id="new" type="password" autocomplete="new-password" required>' +
      '<div id="msg2"></div><p><button type="submit">Change password</button></p></form></div>');
    Sub.mount();
  }

  async function viewClass(id, logins) {
    if (Net.role() === 'sub') return Sub.viewClass(id);
    let r;
    try { r = await Net.call('apiTeacherRoster', id); } catch (e) { return viewTeacher(); }
    const liveCard = await Live.cardHtml(id);
    const loginCards = logins ? '<div class="print-only">' + logins.map(l => '<div class="login-card"><strong>' + esc(l.name) + '</strong> &middot; ' + esc(l.className) +
      '<br>Website: ' + esc(location.host) + '<br>Username: <b>' + esc(l.username) + '</b> &nbsp; One-time password: <b>' + esc(l.password) + '</b></div>').join('') + '</div>' : '';
    page(top('', '<button class="secondary" data-act="home">All classes</button>') +
      '<h1>' + esc(r.cls.name) + '</h1>' +
      '<p>Class code: <span class="code-big">' + esc(r.cls.code) + '</span> ' + (r.cls.locked ? '<span class="muted">(joining is locked)</span>' : '') + '</p>' +
      '<div class="row"><button class="secondary" data-act="lock" data-id="' + r.cls.id + '" data-locked="' + (r.cls.locked ? '' : '1') + '">' + (r.cls.locked ? 'Allow joining by code' : 'Lock joining by code') + '</button>' +
      '<button class="secondary" data-act="newcode" data-id="' + r.cls.id + '">New class code</button>' +
      '<button data-act="report" data-id="' + r.cls.id + '">Class report</button></div>' +
      (logins ? '<div class="notice"><strong>New logins.</strong> These one-time passwords are shown only now. Print them or copy them down, then hand them out. ' +
        '<div class="row"><button data-act="print">Print login cards</button></div>' +
        '<table><thead><tr><th>Name</th><th>Username</th><th>One-time password</th></tr></thead><tbody>' +
        logins.map(l => '<tr><td>' + esc(l.name) + '</td><td><code>' + esc(l.username) + '</code></td><td><code>' + esc(l.password) + '</code></td></tr>').join('') + '</tbody></table></div>' : '') +
      liveCard + '<div id="resultslot"></div><div id="commentslot"></div><div id="sketchslot"></div><div id="trackerslot"></div><div id="awayslot"></div>' +
      '<h2>Students (' + r.students.length + ')</h2>' +
      (r.students.length ? '<div class="card"><table><thead><tr><th>Name</th><th>Username</th><th>Status</th><th></th></tr></thead><tbody>' +
        r.students.map(s => '<tr><td>' + esc(s.name) + '</td><td><code>' + esc(s.username) + '</code></td><td>' + (s.waiting ? '<span class="muted">has not signed in yet</span>' : '<span class="good">ready</span>') + '</td>' +
          '<td class="row"><button class="secondary" data-act="reset" data-id="' + s.id + '" data-class="' + r.cls.id + '">New password</button>' +
          '<button class="danger" data-act="removestudent" data-id="' + s.id + '" data-class="' + r.cls.id + '" data-name="' + esc(s.name) + '">Remove</button></td></tr>').join('') + '</tbody></table></div>'
        : '<div class="card"><p>No students yet.</p></div>') +
      '<div class="card"><h2>Add students</h2><form id="addstudents"><label for="names">One name per line (first name and last name). Only the first name and last initial are kept.</label>' +
      '<textarea id="names" placeholder="Alex Wahl&#10;Sam Lee"></textarea><div id="msg"></div>' +
      '<p><button type="submit" data-class="' + r.cls.id + '">Make accounts</button></p></form></div>' +
      (r.removed.length ? '<h2>Removed students</h2><div class="card"><p class="muted">They keep their account but are in no class. Put them back, or delete them for good.</p><table><tbody>' +
        r.removed.map(s => '<tr><td>' + esc(s.name) + '</td><td><code>' + esc(s.username) + '</code></td><td class="row">' +
          '<button class="secondary" data-act="restore" data-id="' + s.id + '" data-class="' + r.cls.id + '">Put back in ' + esc(r.cls.name) + '</button>' +
          '<button class="danger" data-act="deletestudent" data-id="' + s.id + '" data-class="' + r.cls.id + '" data-name="' + esc(s.name) + '">Delete</button></td></tr>').join('') + '</tbody></table></div>' : '') +
      '<div class="card"><h2>Delete this class</h2><p class="muted">Deletes the class and every student in it. This cannot be undone.</p>' +
      '<form id="delclass"><label for="cn">Type the class name to confirm</label><input id="cn" type="text" autocomplete="off"><div id="msg3"></div>' +
      '<p><button class="danger" type="submit" data-class="' + r.cls.id + '">Delete class</button></p></form></div>' + loginCards);
    if (window.Checks) Checks.mountResults(id);
    Discuss.mountList(id);
    Sketch.mountList(id);
    Tracker.mountList(id);
    Away.mountList(id);
  }

  async function viewAccounts(message) {
    let a;
    try { a = await Net.call('apiOwnerAccounts'); } catch (e) { return viewTeacher(); }
    const days = ms => Math.max(0, Math.ceil((ms - Date.now()) / 86400000));
    page(top('Accounts', '<button class="secondary" data-act="home">My classes</button>') + '<h1>Teacher accounts</h1>' +
      '<div class="card"><table><thead><tr><th>Name</th><th>Email</th><th>Classes</th><th>Students</th><th></th></tr></thead><tbody>' +
      a.teachers.map(t => '<tr><td>' + esc(t.name) + (t.owner ? ' <span class="muted">(owner)</span>' : '') + '</td><td>' + esc(t.email) + '</td><td>' + t.classes + '</td><td>' + t.students + '</td><td>' +
        (t.owner ? '' : '<button class="danger" data-act="removeteacher" data-id="' + t.id + '" data-name="' + esc(t.name) + '">Remove</button>') + '</td></tr>').join('') + '</tbody></table></div>' +
      '<h2>Invite codes</h2><div class="card">' + (message ? '<div class="notice">' + message + '</div>' : '') +
      (a.invites.length ? '<table><tbody>' + a.invites.map(i => '<tr><td><code>' + esc(i.code) + '</code></td><td>' + esc(i.note) + '</td><td class="muted">' + days(i.expires) + ' days left</td>' +
        '<td><button class="secondary" data-act="delinvite" data-id="' + i.id + '">Delete</button></td></tr>').join('') + '</tbody></table>' : '<p class="muted">No open invite codes.</p>') +
      '<form id="invite"><label for="note">Who is it for? (optional)</label><input id="note" type="text" maxlength="100"><div id="msg"></div><p><button type="submit">Make an invite code</button></p></form></div>');
  }

  /* ---------- events ---------- */

  function subHome() { document.body.classList.add('sub'); return Sub.home().catch(e => viewLogin(e.message)); }
  const home = () => (Net.role() === 'teacher' ? viewTeacher() : Net.role() === 'sub' ? subHome() : viewStudent());
  // what books.js (and later screens) borrow from this file
  window.RA = { esc: esc, $: $, val: val, page: page, top: top, home: home, viewClass: id => viewClass(id) };

  app.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act, id = b.dataset.id;
    try {
      if (window.Books && Books.acts[act]) { await Books.acts[act](b); return; }
      if (window.Live && Live.acts[act]) { await Live.acts[act](b); return; }
      if (window.Audiobook && Audiobook.acts[act]) { await Audiobook.acts[act](b); return; }
      if (window.Words && Words.acts[act]) { await Words.acts[act](b); return; }
      if (window.Discuss && Discuss.acts[act]) { await Discuss.acts[act](b); return; }
      if (window.Reactions && Reactions.acts[act]) { await Reactions.acts[act](b); return; }
      if (window.Sketch && Sketch.acts[act]) { await Sketch.acts[act](b); return; }
      if (window.Checks && Checks.acts[act]) { await Checks.acts[act](b); return; }
      if (window.Report && Report.acts[act]) { await Report.acts[act](b); return; }
      if (window.Sub && Sub.acts[act]) { await Sub.acts[act](b); return; }
      if (act === 'subscreen') { state.sub = true; return viewLogin(); }
      if (window.Tracker && Tracker.acts[act]) { await Tracker.acts[act](b); return; }
      if (act === 'who') { state.who = b.dataset.who; return viewLogin(); }
      if (act === 'signup') { state.signup = true; return viewSignup(); }
      if (act === 'back') { state.signup = false; state.sub = false; return viewLogin(); }
      if (act === 'signout') { if (Net.role() === 'sub' && !confirm('Sign out? The code cannot be used again.')) return; state.sub = false; if (Net.role() === 'student') Net.beacon('apiStudentPadStop'); Net.signOut(); state.signup = false; return viewLogin(); }
      if (act === 'home') return home();
      if (act === 'open') return viewClass(id);
      if (act === 'accounts') return viewAccounts();
      if (act === 'print') return window.print();
      if (act === 'lock') { await Net.call('apiTeacherSetJoinLocked', id, b.dataset.locked === '1'); return viewClass(id); }
      if (act === 'newcode') { if (!confirm('Make a new class code? The old code stops working.')) return; await Net.call('apiTeacherNewJoinCode', id); return viewClass(id); }
      if (act === 'reset') {
        if (!confirm('Make a new one-time password for this student? Their old password stops working.')) return;
        const l = await Net.call('apiTeacherResetPassword', id);
        l.className = '';
        await viewClass(b.dataset.class, [l]);
        return;
      }
      if (act === 'removestudent') { if (!confirm('Remove ' + b.dataset.name + ' from this class? They keep their account.')) return; await Net.call('apiTeacherRemoveStudent', id); return viewClass(b.dataset.class); }
      if (act === 'restore') { await Net.call('apiTeacherRestoreStudent', id, b.dataset.class); return viewClass(b.dataset.class); }
      if (act === 'deletestudent') { if (!confirm('Delete ' + b.dataset.name + ' for good? This cannot be undone.')) return; await Net.call('apiTeacherDeleteStudent', id); return viewClass(b.dataset.class); }
      if (act === 'delinvite') { await Net.call('apiOwnerDeleteInvite', id); return viewAccounts(); }
      if (act === 'removeteacher') {
        const typed = prompt('This deletes ' + b.dataset.name + ' with all of their classes and students, for good.\nType their name to confirm:');
        if (typed == null) return;
        await Net.call('apiOwnerRemoveTeacher', id, typed);
        return viewAccounts();
      }
    } catch (e) { alert(e.message); }
  });

  app.addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = ev.target.getAttribute('id');
    const btn = ev.target.querySelector('button[type=submit]');
    try {
      await busy(btn, async () => {
        if (window.Books && Books.forms[f]) return Books.forms[f](ev.target, btn);
        if (window.Live && Live.forms[f]) return Live.forms[f](ev.target, btn);
        if (window.Audiobook && Audiobook.forms[f]) return Audiobook.forms[f](ev.target, btn);
        if (window.Words && Words.forms[f]) return Words.forms[f](ev.target, btn);
        if (window.Checks && Checks.forms[f]) return Checks.forms[f](ev.target, btn);
        if (f === 'subform') {
          await Net.signInSub(val('#subcode'));
          state.sub = false;
          return home();
        }
        if (f === 'login') {
          await Net.signIn(state.who, val('#user'), val('#pw'));
          return home();
        }
        if (f === 'signup') {
          await Net.signUp({ code: val('#code'), name: val('#name'), email: val('#email'), password: val('#pw') });
          state.signup = false; state.who = 'teacher';
          return viewLogin('Your account is ready. Sign in below.', true);
        }
        if (f === 'first') {
          if (val('#new') !== val('#new2')) throw new Error('The two passwords are not the same.');
          const chosen = val('#new');
          await Net.call('apiStudentSetPassword', chosen, '');
          await Net.signIn('student', state.username, chosen);
          return viewStudent();
        }
        if (f === 'join') {
          const found = await Net.call('apiStudentFindClass', val('#code'));
          if (!confirm('Join the class "' + found.name + '"?')) return;
          await Net.call('apiStudentJoinClass', val('#code'));
          return viewStudent();
        }
        if (f === 'change') {
          const chosen = val('#new');
          await Net.call('apiStudentSetPassword', chosen, val('#cur'));
          await Net.signIn('student', state.username, chosen);
          return viewStudent();
        }
        if (f === 'tpw') {
          await Net.call('apiTeacherSetPassword', val('#cur'), val('#new'));
          Net.signOut(); state.who = 'teacher';
          return viewLogin('Password changed. Sign in with your new password.', true);
        }
        if (f === 'addclass') { await Net.call('apiTeacherAddClass', val('#cname')); return viewTeacher(); }
        if (f === 'addstudents') {
          const logins = await Net.call('apiTeacherAddStudents', btn.dataset.class, val('#names'));
          const cls = btn.dataset.class;
          const name = (await Net.call('apiTeacherRoster', cls)).cls.name;
          logins.forEach(l => { l.className = name; });
          return viewClass(cls, logins);
        }
        if (f === 'delclass') {
          await Net.call('apiTeacherDeleteClass', btn.dataset.class, val('#cn'));
          return viewTeacher();
        }
        if (f === 'invite') {
          const a = await Net.call('apiOwnerMakeInvite', val('#note'));
          return viewAccounts('Invite code made. It works once and runs out in 14 days.');
        }
      });
    } catch (e) {
      const local = ev.target.querySelector('.msg');
      if (local) { local.innerHTML = err(e.message || 'Something went wrong.'); return; }
      const box = f === 'change' || f === 'tpw' ? '#msg2' : f === 'delclass' ? '#msg3' : '#msg';
      showError(e, box);
    }
  });

  Net.onSignedOut = () => { state.sub = false; viewLogin('You were signed out. Please sign in again.'); };
  const where = new URLSearchParams(location.search);
  if (where.get('screen') === 'reading' && Net.signedIn() && (Net.role() === 'teacher' || Net.role() === 'sub')) { if (Net.role() === 'sub') document.body.classList.add('sub'); Live.openScreen(where.get('class')); }
  else if (Net.signedIn()) home(); else viewLogin();
})();
