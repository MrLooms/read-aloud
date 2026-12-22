// The reading screen: the chapter text, the highlighted line that follows the teacher, and each person's reading settings.
// The clock gives a word number; each device groups its own words into the lines it actually shows and highlights the line.
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- reading settings (kept on this device only) ---------- */

  // the projector window keeps its own text size and colours
  const KEY = /[?&]screen=reading/.test(location.search) ? 'read-aloud-screen-prefs' : 'read-aloud-prefs';
  const DEFAULTS = { size: 1.3, font: 'default', spacing: 1.7, letters: 0, theme: 'light', motion: 'auto', hl: 'band', follow: 'line' };
  const FONTS = { default: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', easy: 'Verdana, "Trebuchet MS", Tahoma, sans-serif', serif: 'Georgia, "Times New Roman", serif' };
  const THEMES = {
    light: ['#ffffff', '#1d2433', '#ffe58a', '#1d2433', 'White'],
    cream: ['#fbf3dc', '#2b2418', '#f7d774', '#2b2418', 'Cream'],
    yellow: ['#fff8b0', '#1d2433', '#ffd166', '#1d2433', 'Yellow'],
    blue: ['#dff0fb', '#12263a', '#9fd3f5', '#12263a', 'Pale blue'],
    dark: ['#16181d', '#e9e9ec', '#3b4a73', '#ffffff', 'Dark'],
    contrast: ['#000000', '#ffffff', '#ffff00', '#000000', 'High contrast'],
  };
  const SIZES = [1, 1.15, 1.3, 1.5, 1.75, 2, 2.4];
  let prefs = Object.assign({}, DEFAULTS);
  try { Object.assign(prefs, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* storage blocked */ }
  const savePrefs = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (e) { /* storage blocked */ } };
  const reduced = () => prefs.motion === 'reduce' || (prefs.motion === 'auto' && window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

  function applyPrefs() {
    const el = document.querySelector('.reader');
    if (!el) return;
    const t = THEMES[prefs.theme] || THEMES.light;
    el.style.setProperty('--rbg', t[0]); el.style.setProperty('--rink', t[1]); el.style.setProperty('--rhl', t[2]); el.style.setProperty('--rhlink', t[3]);
    el.style.setProperty('--rsize', prefs.size + 'rem');
    el.style.setProperty('--rline', String(prefs.spacing));
    el.style.setProperty('--rletter', prefs.letters + 'em');
    el.style.setProperty('--rfont', FONTS[prefs.font] || FONTS.default);
    el.dataset.hl = prefs.hl;
    document.body.classList.toggle('reader-dark', prefs.theme === 'dark' || prefs.theme === 'contrast');
  }

  function prefsHtml() {
    const opt = (map, cur, label) => Object.keys(map).map(k => '<option value="' + k + '"' + (String(cur) === k ? ' selected' : '') + '>' + esc(label(k)) + '</option>').join('');
    return '<details class="prefs"><summary>Reading settings</summary><div class="prefgrid">' +
      '<div><label for="pf-size">Text size</label><div class="row"><button class="secondary small" type="button" data-pref-step="-1" aria-label="Smaller text">A−</button>' +
      '<button class="secondary small" type="button" data-pref-step="1" aria-label="Bigger text">A+</button></div></div>' +
      '<div><label for="pf-font">Font</label><select id="pf-font" data-pref="font">' + opt(FONTS, prefs.font, k => ({ default: 'Standard', easy: 'Easy-read (Verdana)', serif: 'Book (serif)' }[k])) + '</select></div>' +
      '<div><label for="pf-spacing">Line spacing</label><select id="pf-spacing" data-pref="spacing" data-num="1">' +
        [1.4, 1.7, 2, 2.4].map(v => '<option value="' + v + '"' + (prefs.spacing === v ? ' selected' : '') + '>' + ({ 1.4: 'Tight', 1.7: 'Normal', 2: 'Wide', 2.4: 'Extra wide' }[v]) + '</option>').join('') + '</select></div>' +
      '<div><label for="pf-letters">Letter spacing</label><select id="pf-letters" data-pref="letters" data-num="1">' +
        [0, 0.05, 0.12].map(v => '<option value="' + v + '"' + (prefs.letters === v ? ' selected' : '') + '>' + ({ 0: 'Normal', 0.05: 'Wide', 0.12: 'Extra wide' }[v]) + '</option>').join('') + '</select></div>' +
      '<div><label for="pf-theme">Colours</label><select id="pf-theme" data-pref="theme">' + opt(THEMES, prefs.theme, k => THEMES[k][4]) + '</select></div>' +
      '<div><label for="pf-follow">Highlight follows</label><select id="pf-follow" data-pref="follow">' + opt({ line: 1, word: 1, both: 1 }, prefs.follow, k => ({ line: 'The whole line', word: 'Word by word', both: 'Line and word' }[k])) + '</select></div>' +
      '<div><label for="pf-hl">Highlight style</label><select id="pf-hl" data-pref="hl">' + opt({ band: 1, underline: 1, bar: 1 }, prefs.hl, k => ({ band: 'Coloured band', underline: 'Underline', bar: 'Side bar' }[k])) + '</select></div>' +
      '<div><label for="pf-motion">Scrolling</label><select id="pf-motion" data-pref="motion">' + opt({ auto: 1, reduce: 1, smooth: 1 }, prefs.motion, k => ({ auto: 'Follow my device setting', reduce: 'Jump (no animation)', smooth: 'Glide' }[k])) + '</select></div>' +
      '</div></details>';
  }

  // One listener for every settings control on the page.
  document.addEventListener('change', ev => {
    const t = ev.target.closest && ev.target.closest('[data-pref]');
    if (!t) return;
    prefs[t.dataset.pref] = t.dataset.num ? Number(t.value) : t.value;
    savePrefs(); applyPrefs(); if (active) active.relayout();
  });
  document.addEventListener('click', ev => {
    const b = ev.target.closest && ev.target.closest('[data-pref-step]');
    if (!b) return;
    let i = SIZES.indexOf(prefs.size); if (i < 0) i = 2;
    prefs.size = SIZES[Math.max(0, Math.min(SIZES.length - 1, i + Number(b.dataset.prefStep)))];
    savePrefs(); applyPrefs(); if (active) active.relayout();
  });

  /* ---------- the text and its lines ---------- */

  let active = null;      // the reader on screen

  // box: an element to fill. opts: { text, clock: () => word number | null, copyable, onLine(firstWord) }
  function mount(box, opts) {
    unmount();
    box.innerHTML = '<div class="reader" tabindex="-1"><div class="rtext" lang="en"></div></div>';
    const root = box.firstChild, body = root.firstChild;
    if (!opts.copyable) {
      root.classList.add('nocopy');
      root.addEventListener('contextmenu', e => e.preventDefault());
      root.addEventListener('copy', e => e.preventDefault());
      root.addEventListener('dragstart', e => e.preventDefault());
    }
    const paragraphs = String(opts.text).split(/\n{2,}/).map(p => p.split(/\s+/).filter(Boolean)).filter(p => p.length);
    let html = '', n = 0;
    const can = {};
    (opts.tappable || []).forEach(k => { can[k] = true; });
    const tapClass = w => (opts.onWord && can[Words.wordKey(w)] ? ' tap' : '');
    if (opts.onPick) root.classList.add('pick');
    paragraphs.forEach(p => {
      html += '<p>' + p.map((w, k) => '<span class="w' + tapClass(w) + '" data-i="' + (n++) + '">' + esc(w) + (k + 1 < p.length ? ' ' : '') + '</span>').join('') + '</p>';
    });
    body.innerHTML = html;
    applyPrefs();
    const spans = Array.prototype.slice.call(body.querySelectorAll('.w'));
    let lineOf = [], lineFirst = [], lineEnd = [];   // word -> line number; line -> first and last word
    let lit = [], shown = -1, shownWord = -1, follow = true, lastWord = -1, tick = null, ro = null;
    const back = document.createElement('button');
    back.type = 'button'; back.className = 'backlive'; back.hidden = true; back.textContent = '↓ Back to where the class is';
    root.appendChild(back);

    function layout() {
      lineOf = []; lineFirst = []; lineEnd = [];
      let top = null, line = -1;
      spans.forEach((s, i) => {
        const y = s.offsetTop;
        if (top === null || Math.abs(y - top) > 4) { line++; top = y; lineFirst[line] = i; }
        lineOf[i] = line; lineEnd[line] = i;
      });
      shown = -1; shownWord = -1;
      update(true);
    }

    // What is lit depends on the reader's setting: the whole line, just the word, or the line with the word picked out.
    function paint(line, word) {
      lit.forEach(s => s.classList.remove('hl', 'hl-first', 'hl-last', 'hl-word'));
      lit = [];
      if (line < 0) return;
      const mode = prefs.follow || 'line';
      if (mode === 'word') { spans[word].classList.add('hl', 'hl-first', 'hl-last'); lit = [spans[word]]; return; }
      for (let i = lineFirst[line]; i <= lineEnd[line]; i++) { spans[i].classList.add('hl'); lit.push(spans[i]); }
      spans[lineFirst[line]].classList.add('hl-first');
      spans[lineEnd[line]].classList.add('hl-last');
      if (mode === 'both') { spans[word].classList.add('hl-word'); lit.push(spans[word]); }
    }

    function scrollTo(line) {
      const s = spans[lineFirst[line]];
      if (!s || !s.offsetParent) return;                 // not on view (another tab of the console)
      const r = s.getBoundingClientRect();
      const h = window.innerHeight;
      const bar = document.querySelector('.consolebar');
      const under = bar ? bar.offsetHeight : 0;            // the console's controls stay at the top
      // keep the line in the upper-middle of the screen; only move when it has drifted out of the comfortable band
      if (r.top > Math.max(h * 0.18, under + 10) && r.bottom < Math.max(h * 0.7, under + 120)) return;
      const y = window.scrollY + r.top - Math.max(h * 0.33, under + 30);
      programmatic = Date.now();
      window.scrollTo({ top: Math.max(0, y), behavior: reduced() ? 'auto' : 'smooth' });
    }
    let programmatic = 0;

    function update(force) {
      if (!root.isConnected) { unmount(); return; }
      const pos = opts.clock ? opts.clock() : null;
      if (pos === null || !spans.length) { if (shown !== -1) { paint(-1, -1); shown = -1; shownWord = -1; } return; }
      const word = Math.max(0, Math.min(spans.length - 1, Math.floor(pos)));
      lastWord = word;
      const line = lineOf[word];
      if (line === undefined) return;
      const perWord = (prefs.follow || 'line') !== 'line';
      if (line !== shown || force || (perWord && word !== shownWord)) {
        const lineMoved = line !== shown || force;
        shown = line; shownWord = word; paint(line, word);
        if (follow && lineMoved) scrollTo(line);
      }
      back.hidden = follow || !opts.clock;
    }

    function stopFollowing() { if (follow && opts.clock && Date.now() - programmatic > 900) { follow = false; update(); } }
    ['wheel', 'touchmove', 'keydown'].forEach(t => window.addEventListener(t, stopFollowing, { passive: true }));
    back.addEventListener('click', () => { follow = true; shown = -1; shownWord = -1; update(true); });

    if (opts.onWord) body.addEventListener('click', e => {
      const s = e.target.closest('.w.tap');
      if (s) opts.onWord(Number(s.dataset.i), s.textContent, s);
    });
    if (opts.onPick) body.addEventListener('click', e => {
      const s = e.target.closest('.w');
      if (!s) return;
      const line = lineOf[Number(s.dataset.i)];
      opts.onPick(lineFirst[line]);
    });

    if (window.ResizeObserver) { ro = new ResizeObserver(() => layout()); ro.observe(body); }
    else window.addEventListener('resize', layout);
    // The line only changes a few times a second, so a quarter-second check is plenty. A word can last under a quarter of a second,
    // so when the highlight follows words the check runs on every screen frame instead (nothing is skipped).
    let stopped = false;
    const run = () => {
      if (stopped) return;
      update(false);
      tick = (prefs.follow || 'line') === 'line' ? setTimeout(run, 250) : requestAnimationFrame(run);
    };
    run();
    layout();

    // Small notes over words (reactions). They are drawn by CSS from data-mark, so they never move the text.
    let marked = [], markKey = '';
    function mark(items) {
      const key = JSON.stringify(items);
      if (key === markKey) return;
      markKey = key;
      marked.forEach(s => { s.removeAttribute('data-mark'); s.removeAttribute('title'); });
      marked = [];
      items.forEach(m => {
        const s = spans[m.word];
        if (!s) return;
        s.setAttribute('data-mark', m.text); s.title = m.title;
        marked.push(s);
      });
    }

    active = {
      mark: mark,
      relayout: () => layout(),
      jump: () => { follow = true; shown = -1; shownWord = -1; update(true); },
      words: spans.length,
      destroy: () => {
        stopped = true; clearTimeout(tick); cancelAnimationFrame(tick);
        if (ro) ro.disconnect(); else window.removeEventListener('resize', layout);
        ['wheel', 'touchmove', 'keydown'].forEach(t => window.removeEventListener(t, stopFollowing));
      },
      refresh: () => update(false),
      word: () => lastWord,
    };
    return active;
  }

  function unmount() { if (active) { active.destroy(); active = null; } }

  // Seconds of the audiobook at this moment (only when the session follows the audio).
  function secondsAt(s, offset) {
    if (s.paused) return Math.min(s.span, s.startWord);
    return Math.min(s.span, Math.max(0, s.startWord + (Date.now() + offset - s.startedAt) / 1000 * (s.rate || 100) / 100));
  }
  // the word being spoken at a second: the last word whose time has come
  function wordAtTime(times, sec) {
    let lo = 0, hi = times.length - 1, at = 0;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (times[mid] <= sec) { at = mid; lo = mid + 1; } else hi = mid - 1; }
    return at;
  }

  // The clock: the word number at this moment for a session state from the server. offset = server time minus this device's time.
  // getTimes (optional): the second of every word, used while the session follows the audiobook.
  function clockFor(getState, getOffset, getTimes) {
    return () => {
      const s = getState();
      if (!s) return null;
      if (s.audio) {
        const times = getTimes && getTimes();
        return times && times.length ? wordAtTime(times, secondsAt(s, getOffset())) : null;
      }
      const last = Math.max(0, s.wordCount - 1);
      if (s.paused) return Math.min(last, s.startWord);
      return Math.min(last, Math.max(0, s.startWord + (Date.now() + getOffset() - s.startedAt) / 60000 * s.wpm));
    };
  }

  window.Reader = { secondsAt: secondsAt, mount: mount, unmount: unmount, clockFor: clockFor, prefsHtml: prefsHtml, applyPrefs: applyPrefs, current: () => active, esc: esc };
})();
