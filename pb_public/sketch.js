// Sketches. Student: a drawing pad beside the text; what they send is kept underneath and can be reopened and changed.
// Teacher: a gallery with names during a reading and on the class page; one at a time can be put on screen without the name.
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = sel => document.querySelector(sel);
  const W = 800, H = 600, UNDO = 15, BIG = 400000;
  const COLOURS = [['#1d2433', 'Black'], ['#d62828', 'Red'], ['#f77f00', 'Orange'], ['#fcbf49', 'Yellow'], ['#2e9b4d', 'Green'], ['#2a5bd7', 'Blue'], ['#7b2cbf', 'Purple'], ['#8d5524', 'Brown'], ['#ff8fab', 'Pink'], ['#9aa0a6', 'Grey']];
  const TOOLS = [['pen', '✏️ Pen'], ['eraser', '🧽 Eraser'], ['fill', '🪣 Fill'], ['line', '╱ Line'], ['rect', '▭ Box'], ['oval', '◯ Circle']];
  const SIZES = [[4, 'Thin', 6], [10, 'Medium', 12], [24, 'Thick', 20]];    // line width, name, width of its dot on the button

  // pictures already fetched, by id and when it was sent
  let pictures = {};
  async function picture(key, get) { if (!pictures[key]) pictures[key] = (await get()).data; return pictures[key]; }
  // fills every <img data-pic> under el
  function load(el, get) {
    el.querySelectorAll('img[data-pic]').forEach(async img => {
      try { img.src = await picture(img.dataset.pic + '@' + img.dataset.v, () => get(img.dataset.pic)); } catch (e) { img.alt = 'This sketch could not load.'; }
    });
  }
  function fill(el, key, html) { if (!el || el.dataset.key === key) return false; el.dataset.key = key; el.innerHTML = html; return true; }
  const img = (c, alt) => '<img data-pic="' + c.id + '" data-v="' + c.v + '" alt="' + esc(alt) + '">';
  const ownPicture = id => Net.call('apiStudentSketch', id);
  // how the pad sends; a linked tablet (pad.js) has its own way
  let io = { save: (id, drawn) => Net.call('apiStudentSketchSave', id, drawn) };
  const onTablet = () => document.body.classList.contains('padpage');

  /* ================= the student ================= */

  let pad = null;    // built once and kept, so a new chapter does not wipe the drawing
  let data = { mine: [], shown: null };

  function build() {
    const node = document.createElement('div');
    node.className = 'qcard kpad';
    node.innerHTML = '<div class="ktools" role="group" aria-label="Drawing tools">' + TOOLS.map(t => '<button type="button" class="ktool" data-tool="' + t[0] + '">' + t[1] + '</button>').join('') + '</div>' +
      '<div class="ktools" role="group" aria-label="Colour">' + COLOURS.map(c => '<button type="button" class="kcolour" data-colour="' + c[0] + '" style="background:' + c[0] + '" title="' + c[1] + '" aria-label="' + c[1] + '"></button>').join('') + '</div>' +
      '<div class="ktools" role="group" aria-label="Line size">' + SIZES.map(s => '<button type="button" class="ktool ksize" data-size="' + s[0] + '" title="' + s[1] + '" aria-label="' + s[1] + ' line"><span class="kdot" style="width:' + s[2] + 'px;height:' + s[2] + 'px"></span></button>').join('') +
      '<button type="button" class="ktool" data-k="undo">↶ Undo</button><button type="button" class="ktool" data-k="clear">Clear</button><button type="button" class="ktool" data-k="big">⤢ Bigger</button>' +
      (window.Camera && Camera.can() ? '<button type="button" class="ktool" data-k="photo">📷 Photo</button>' : '') + '</div>' +
      '<canvas width="' + W + '" height="' + H + '" aria-label="Drawing pad"></canvas>' +
      '<p class="row"><button type="button" data-k="send">Send</button><button type="button" class="secondary small" data-k="new" hidden>Start a new one</button><span class="muted kstate">Only your teacher sees it.</span></p>' +
      '<p class="error kmsg" role="alert"></p><div class="kmine"></div>' + (onTablet() ? '' : '<div class="ktablet"></div>');
    const canvas = node.querySelector('canvas'), g = canvas.getContext('2d', { willReadFrequently: true });
    const p = { node: node, canvas: canvas, g: g, tool: 'pen', colour: COLOURS[0][0], size: SIZES[1][0], undo: [], editing: '', dirty: false, sending: false };
    blank(p);
    node.addEventListener('click', onClick);
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    return p;
  }

  function blank(p) { p.g.fillStyle = '#ffffff'; p.g.fillRect(0, 0, W, H); }
  function remember() { pad.undo.push(pad.g.getImageData(0, 0, W, H)); if (pad.undo.length > UNDO) pad.undo.shift(); pad.dirty = true; }

  function paintTools() {
    const n = pad.node;
    n.querySelectorAll('[data-tool]').forEach(b => { const on = b.dataset.tool === pad.tool; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    n.querySelectorAll('[data-colour]').forEach(b => { const on = b.dataset.colour === pad.colour; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    n.querySelectorAll('[data-size]').forEach(b => { const on = Number(b.dataset.size) === pad.size; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    n.querySelector('[data-k=new]').hidden = !pad.editing;
    n.querySelector('[data-k=send]').textContent = pad.editing ? 'Send the changes' : 'Send';
    n.querySelector('.kstate').textContent = pad.editing ? 'Changing a sketch you sent.' : 'Only your teacher sees it.';
    const big = n.classList.contains('kbig');
    n.querySelector('[data-k=big]').textContent = big ? '⤡ Smaller' : '⤢ Bigger';
  }
  const say = words => { pad.node.querySelector('.kmsg').textContent = words; };

  /* ---------- drawing ---------- */

  let stroke = null, penSeen = false;

  function at(ev) {
    const r = pad.canvas.getBoundingClientRect();
    return { x: (ev.clientX - r.left) * W / r.width, y: (ev.clientY - r.top) * H / r.height };
  }
  function style() {
    const g = pad.g;
    g.strokeStyle = pad.tool === 'eraser' ? '#ffffff' : pad.colour;
    g.lineWidth = pad.tool === 'eraser' ? pad.size * 3 : pad.size;
    g.lineCap = 'round'; g.lineJoin = 'round';
  }
  function line(a, b) { const g = pad.g; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); }
  function shape(a, b) {
    const g = pad.g;
    if (pad.tool === 'line') return line(a, b);
    g.beginPath();
    if (pad.tool === 'rect') g.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    else g.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
    g.stroke();
  }

  function down(ev) {
    if (ev.pointerType === 'pen') penSeen = true;
    else if (ev.pointerType === 'touch' && penSeen) return;          // a resting hand while drawing with a stylus
    if (stroke || ev.button > 0) return;
    ev.preventDefault();
    say('');
    const p = at(ev);
    remember();
    if (pad.tool === 'fill') { flood(Math.floor(p.x), Math.floor(p.y), pad.colour); return; }
    pad.canvas.setPointerCapture(ev.pointerId);
    stroke = { id: ev.pointerId, from: p, last: p };
    style();
    if (pad.tool === 'pen' || pad.tool === 'eraser') line(p, { x: p.x + 0.01, y: p.y });
  }
  function move(ev) {
    if (!stroke || ev.pointerId !== stroke.id) return;
    const p = at(ev);
    style();
    if (pad.tool === 'pen' || pad.tool === 'eraser') line(stroke.last, p);
    else { pad.g.putImageData(pad.undo[pad.undo.length - 1], 0, 0); shape(stroke.from, p); }
    stroke.last = p;
  }
  function up(ev) { if (stroke && ev.pointerId === stroke.id) stroke = null; }

  // colours the whole area that is the same colour as the spot touched (soft line edges included)
  function flood(x, y, hex) {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const image = pad.g.getImageData(0, 0, W, H), d = image.data;
    const to = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    const start = (y * W + x) * 4, from = [d[start], d[start + 1], d[start + 2]];
    const near = i => Math.abs(d[i] - from[0]) + Math.abs(d[i + 1] - from[1]) + Math.abs(d[i + 2] - from[2]) < 120;
    const seen = new Uint8Array(W * H), todo = [y * W + x];
    seen[todo[0]] = 1;
    while (todo.length) {
      const n = todo.pop(), i = n * 4, col = n % W;
      const same = near(i);
      d[i] = to[0]; d[i + 1] = to[1]; d[i + 2] = to[2]; d[i + 3] = 255;
      if (!same) continue;                    // one pixel into the edge, so no pale ring is left
      [col > 0 ? n - 1 : -1, col < W - 1 ? n + 1 : -1, n - W, n + W].forEach(m => { if (m >= 0 && m < W * H && !seen[m]) { seen[m] = 1; todo.push(m); } });
    }
    pad.g.putImageData(image, 0, 0);
  }

  const isBlank = () => { const d = pad.g.getImageData(0, 0, W, H).data; for (let i = 0; i < d.length; i += 4) if (d[i] < 250 || d[i + 1] < 250 || d[i + 2] < 250) return false; return true; };

  // a photo of a paper drawing goes on the pad, where it can be drawn over, undone and sent like any sketch
  async function photo() {
    const shot = await Camera.take();
    if (!shot || !pad) return;
    say('');
    remember(); blank(pad);
    const k = Math.min(W / shot.width, H / shot.height), w = shot.width * k, h = shot.height * k;
    pad.g.drawImage(shot, (W - w) / 2, (H - h) / 2, w, h);
  }

  /* ---------- sending and reopening ---------- */

  function startNew() { blank(pad); pad.undo = []; pad.editing = ''; pad.dirty = false; say(''); paintTools(); }

  async function send() {
    if (pad.sending) return;
    if (isBlank()) { say('Draw something first.'); return; }
    pad.sending = true; say('');
    let drawn = pad.canvas.toDataURL('image/png');
    if (drawn.length > BIG) drawn = pad.canvas.toDataURL('image/jpeg', 0.85);    // a photo is far smaller this way
    const was = pad.editing;
    try {
      const sent = await io.save(was, drawn);
      pictures[sent.id + '@' + sent.v] = drawn;
      data.mine = [sent].concat(data.mine.filter(c => c.id !== sent.id));
      startNew(); paintMine();
    } catch (e) { say(e.message); }
    pad.sending = false;
  }

  async function reopen(id) {
    if (pad.dirty && !isBlank() && !confirm('Put away what is on the pad? It has not been sent.')) return;
    const c = data.mine.find(x => x.id === id);
    if (!c) return;
    say('');
    try {
      const url = await picture(c.id + '@' + c.v, () => ownPicture(c.id));
      const image = new Image();
      image.src = url;
      await image.decode();
      blank(pad); pad.g.drawImage(image, 0, 0);
      pad.undo = []; pad.editing = id; pad.dirty = false; paintTools();
    } catch (e) { say('That sketch could not be opened. ' + e.message); }
  }

  async function onClick(ev) {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.k === 'tablet' || b.dataset.k === 'untablet') return tablet(b);
    if (b.dataset.tool) pad.tool = b.dataset.tool;
    else if (b.dataset.colour) { pad.colour = b.dataset.colour; if (pad.tool === 'eraser') pad.tool = 'pen'; }
    else if (b.dataset.size) pad.size = Number(b.dataset.size);
    else if (b.dataset.sketch) return reopen(b.dataset.sketch);
    else if (b.dataset.k === 'undo') { const last = pad.undo.pop(); if (last) pad.g.putImageData(last, 0, 0); }
    else if (b.dataset.k === 'clear') { remember(); blank(pad); }
    else if (b.dataset.k === 'big') pad.node.classList.toggle('kbig');
    else if (b.dataset.k === 'new') { if (pad.dirty && !confirm('Leave the changes without sending them?')) return; startNew(); }
    else if (b.dataset.k === 'send') return send();
    else if (b.dataset.k === 'photo') return photo();
    paintTools();
  }

  /* ---------- a tablet as the pad ---------- */

  let code = null;    // { code, until } while waiting for the tablet to type it

  function paintTablet() {
    const el = pad && pad.node.querySelector('.ktablet');
    if (!el) return;
    const linked = data.pad && data.pad.linked;
    if (linked || (code && Date.now() > code.until)) code = null;
    fill(el, linked ? 'on' : code ? code.code : 'off', linked
      ? '<p class="muted">Tablet connected. What you send from it shows up above.</p><p class="row"><button type="button" class="secondary small" data-k="untablet">Disconnect the tablet</button></p>'
      : code ? '<p class="muted">On the tablet, go to <b>' + esc(location.host) + '/pad</b> and type:</p><p class="kcode">' + esc(code.code) + '</p><p class="muted">The code works once, for 5 minutes.</p>'
        : '<p class="row"><button type="button" class="secondary small" data-k="tablet">📱 Use a tablet</button></p>');
  }
  async function tablet(b) {
    say('');
    b.disabled = true;
    try {
      if (b.dataset.k === 'tablet') { const r = await Net.call('apiStudentPadCode'); code = { code: r.code, until: Date.now() + r.minutes * 60000 }; }
      else { await Net.call('apiStudentPadStop'); data.pad = { linked: false }; code = null; }
    } catch (e) { say(e.message); }
    b.disabled = false;
    paintTablet();
  }

  function paintMine() {
    if (!pad) return;
    const list = pad.node.querySelector('.kmine');
    if (fill(list, JSON.stringify(data.mine.map(c => [c.id, c.v])), data.mine.length
      ? '<p class="muted">Sent. Tap one to change it.</p>' + data.mine.map((c, i) => '<button type="button" class="kthumb" data-sketch="' + c.id + '" aria-label="Open sent sketch ' + (i + 1) + '">' + img(c, 'Your sketch') + '</button>').join('') : '')) load(list, ownPicture);
  }
  function paintShown() {
    const el = $('#kshown'), c = data.shown;
    if (fill(el, c ? c.id + '@' + c.v : '', c ? '<div class="dpicks"><strong>From the class</strong>' + img(c, 'A sketch from the class') + '</div>' : '') && c) load(el, ownPicture);
  }

  const shownHtml = () => '<div id="kshown" aria-live="polite"></div>';
  const paneHtml = () => '<div id="kslot"></div>';
  // puts the pad into the panel the live page has just drawn
  function mount() {
    const slot = $('#kslot');
    if (!slot) return;
    pad = pad || build();
    slot.appendChild(pad.node);
    paintTools(); paintMine(); paintShown(); paintTablet();
  }
  function show(d) { data = d || { mine: [], shown: null }; paintMine(); paintShown(); paintTablet(); }
  // someone else may use this computer next
  function reset() { code = null; pad = null; data = { mine: [], shown: null }; pictures = {}; penSeen = false; stroke = null; }

  /* ================= the teacher ================= */

  let box = null;   // { classId, screen, timer }   screen: the reading screen, which only shows the pick
  const classPicture = classId => id => Net.call('apiTeacherSketch', classId, id);

  const consoleHtml = () => '<div class="card" id="sketchcard"><h2>Sketches</h2><div id="kgallery"><p class="muted">Sketches students send show up here.</p></div></div>';

  function tile(c, classId, after) {
    return '<figure class="ktile' + (c.shown && !after ? ' dshowing' : '') + '"><button type="button" class="kthumb" data-act="kzoom" aria-label="Make bigger">' + img(c, 'Sketch by ' + c.name) + '</button><figcaption><b>' + esc(c.name) + '</b>' +
      (after ? ' <span class="muted">' + esc(new Date(c.v).toLocaleString()) + '</span>' : '') + '<span class="row qmarks">' +
      (after ? '' : '<button type="button" class="small' + (c.shown ? '' : ' secondary') + '" data-act="kshow" data-id="' + c.id + '" data-on="' + (c.shown ? '' : '1') + '" data-class="' + classId + '">' + (c.shown ? 'Take off screen' : 'Show to class') + '</button>') +
      '<button type="button" class="secondary small" data-act="kdel" data-id="' + c.id + '" data-class="' + classId + '">Delete</button></span></figcaption></figure>';
  }

  function projector(c, classId) {
    let el = $('#kproj');
    if (!c) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.id = 'kproj'; document.body.appendChild(el); }
    if (fill(el, c.id + '@' + c.v, img(c, 'A sketch from the class'))) load(el, classPicture(classId));
  }

  async function poll() {
    if (!box || !$(box.screen ? '#screen' : '#sketchcard')) { stopConsole(); return; }
    const classId = box.classId;
    let all;
    try { all = await Net.call('apiTeacherSketches', classId); } catch (e) { return; }
    if (!box || box.classId !== classId) return;
    const live = all.filter(c => c.live);
    if (box.screen) { projector(live.find(c => c.shown), classId); return; }
    const gallery = $('#kgallery');
    if (!gallery) return;
    Live.note('sketches', live.map(c => 's' + c.id + '@' + c.v));
    if (fill(gallery, JSON.stringify(live.map(c => [c.id, c.v, c.shown, c.name])), live.length ? '<div class="kgrid">' + live.map(c => tile(c, classId)).join('') + '</div>' : '<p class="muted">Sketches students send show up here.</p>')) load(gallery, classPicture(classId));
  }

  function start(classId, screen) { stopConsole(); box = { classId: classId, screen: screen, timer: setInterval(poll, screen ? 1500 : 2500) }; poll(); }
  const mountConsole = classId => start(classId, false), mountScreen = classId => start(classId, true);
  function stopConsole() { if (box) { clearInterval(box.timer); box = null; } const el = $('#kproj'); if (el) el.remove(); }

  // the class page: every sketch sent in the last 60 days
  async function mountList(classId) {
    const slot = $('#sketchslot');
    if (!slot) return;
    let all;
    try { all = await Net.call('apiTeacherSketches', classId); } catch (e) { return; }
    const open = !!slot.querySelector('details[open]');
    slot.innerHTML = all.length ? '<div class="card"><details' + (open ? ' open' : '') + '><summary><strong>Student sketches</strong> (' + all.length + ')</summary><p class="muted">Deleted 60 days after they were last sent.</p><div class="kgrid">' + all.map(c => tile(c, classId, true)).join('') + '</div></details></div>' : '';
    const details = slot.querySelector('details');
    if (!details) return;
    // the pictures are only fetched once the list is opened
    if (open) load(slot, classPicture(classId));
    else details.addEventListener('toggle', () => load(slot, classPicture(classId)), { once: true });
  }

  const acts = {
    async kzoom(b) { b.closest('.ktile').classList.toggle('big'); },
    async kshow(b) { await Net.call('apiTeacherSketchShow', b.dataset.class, b.dataset.id, !!b.dataset.on); await poll(); },
    async kdel(b) {
      if (!confirm('Delete this sketch?')) return;
      await Net.call('apiTeacherSketchDelete', b.dataset.class, b.dataset.id);
      if (b.closest('#sketchslot')) await mountList(b.dataset.class); else await poll();
    },
  };

  window.Sketch = { use: way => { io = way; }, acts: acts, shownHtml: shownHtml, paneHtml: paneHtml, mount: mount, show: show, reset: reset, consoleHtml: consoleHtml, mountConsole: mountConsole, mountScreen: mountScreen, stopConsole: stopConsole, mountList: mountList };
})();
