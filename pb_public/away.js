// Time away. Student: during a reading, notices when this page is left and tells the server. Teacher: who has been away, how often, how long.
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = sel => document.querySelector(sel);
  const WAIT = 3;    // seconds; a shorter absence is not reported

  /* ================= the student ================= */

  let live = false, since = 0, told = false, back = 0, timer = null;    // back: seconds to report on return, or null when nothing is owed
  let excused = false;    // while the browser asks about the camera
  const gone = () => document.hidden || (!excused && !document.hasFocus());
  function excuse(on) { excused = !!on; check(); }
  const secondsSince = () => (Date.now() - since) / 1000;

  function flush() {
    if (!live || back === null || gone()) return;
    const seconds = back;
    back = null;
    Net.call('apiStudentAway', false, seconds).catch(() => { if (back === null) back = seconds; });
  }
  function leave() {
    if (!live || !since || told) return;
    told = true;
    Net.beacon('apiStudentAway', true, secondsSince());
  }
  function check() {
    if (!live) return;
    if (gone()) {
      if (!since) { since = Date.now(); told = false; timer = setTimeout(leave, WAIT * 1000); }
      return;
    }
    if (since) {
      const seconds = secondsSince();
      clearTimeout(timer);
      if (told || seconds >= WAIT) back = seconds;      // the timer can be slowed in a hidden tab, so the clock decides
      since = 0; told = false;
    }
    flush();
  }
  document.addEventListener('visibilitychange', check);
  window.addEventListener('blur', check);
  window.addEventListener('focus', check);
  window.addEventListener('pagehide', () => { if (live) { since = since || Date.now(); leave(); } });

  // the live page calls this on every poll while a reading is on. The first call also closes anything left open by a closed tab.
  function tick() { live = true; check(); }
  function stop() { live = false; clearTimeout(timer); since = 0; told = false; back = 0; }

  const noticeHtml = () => '<p class="muted awaynote">Your teacher can see if you leave this page during a reading.</p>';

  /* ================= the teacher ================= */

  let box = null;   // { classId, timer }
  const span = s => s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + (s % 60) + ' s';
  const rows = (students, now) => '<table><thead><tr><th>Student</th><th>Times</th><th>Time away</th></tr></thead><tbody>' +
    students.map(s => '<tr><td>' + esc(s.name) + (now && s.away ? ' <span class="badge awaynow">away now</span>' : '') + '</td><td>' + s.times + '</td><td>' + span(s.seconds) + '</td></tr>').join('') + '</tbody></table>';

  const consoleHtml = () => '<div class="card" id="awaycard"><h2>Time away</h2><div id="awaylist"><p class="muted">Nobody has left the page.</p></div></div>';

  async function poll() {
    if (!box || !$('#awaycard')) { stopConsole(); return; }
    const classId = box.classId;
    let d;
    try { d = await Net.call('apiTeacherAway', classId); } catch (e) { return; }
    const list = $('#awaylist');
    if (!box || box.classId !== classId || !list || !d.active) return;
    const html = d.students.length ? rows(d.students, true) : '<p class="muted">Nobody has left the page.</p>';
    if (list.dataset.key !== html) { list.dataset.key = html; list.innerHTML = html; }
  }
  function mountConsole(classId) { stopConsole(); box = { classId: classId, timer: setInterval(poll, 2500) }; poll(); }
  function stopConsole() { if (box) { clearInterval(box.timer); box = null; } }

  async function mountList(classId) {
    const slot = $('#awayslot');
    if (!slot) return;
    let all;
    try { all = await Net.call('apiTeacherAwayHistory', classId); } catch (e) { return; }
    slot.innerHTML = all.length ? '<div class="card"><details><summary><strong>Time away from the reading</strong></summary><p class="muted">Kept for 60 days.</p>' +
      all.map(r => '<h3>' + esc(new Date(r.ts).toLocaleString()) + '</h3>' + rows(r.students)).join('') + '</details></div>' : '';
  }

  window.Away = { tick: tick, stop: stop, excuse: excuse, noticeHtml: noticeHtml, consoleHtml: consoleHtml, mountConsole: mountConsole, stopConsole: stopConsole, mountList: mountList };
})();
