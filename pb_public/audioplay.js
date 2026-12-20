// Plays the audiobook in step with the class clock. The clock (in seconds) comes from the session; this keeps the sound on it.
// Each recording is fetched once as a whole (with the sign-in) and played from memory, so a weak connection cannot stall it mid-sentence.
(function () {
  const DRIFT = 0.35;           // seconds out of step before the sound is moved

  // info: { files: [{ id, duration, offset }], times }.  getState / getOffset: the session and the server-clock offset.
  function create(getState, getOffset, onStatus) {
    const el = new Audio();
    el.preload = 'auto';
    let info = null, current = -1, loading = '', blocked = false, timer = null, muted = false;
    const urls = {};               // recording id -> object URL
    const pending = {};

    async function fetchUrl(id) {
      if (urls[id]) return urls[id];
      if (!pending[id]) pending[id] = Net.blob('/api/ra-audio-file/' + id).then(b => { urls[id] = URL.createObjectURL(b); return urls[id]; }).finally(() => { delete pending[id]; });
      return pending[id];
    }

    function fileAt(sec) {
      let at = 0;
      info.files.forEach((f, i) => { if (f.offset <= sec + 1e-6) at = i; });
      return at;
    }

    async function tick() {
      const s = getState();
      if (!info || !s || !s.audio) { if (!el.paused) el.pause(); return; }
      const sec = Reader.secondsAt(s, getOffset());
      const idx = fileAt(sec);
      const f = info.files[idx];
      const local = Math.max(0, sec - f.offset);
      if (idx !== current) {
        if (loading === f.id) return;
        loading = f.id;
        try {
          const url = await fetchUrl(f.id);
          if (info && info.files[idx] && info.files[idx].id === f.id) { el.src = url; current = idx; }
          onStatus && onStatus('ready');
        } catch (e) { onStatus && onStatus('error', e.message); }
        loading = '';
        return;
      }
      el.playbackRate = Math.max(0.5, (s.rate || 100) / 100);
      el.muted = muted;
      if (s.paused) {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - local) > 0.15) el.currentTime = local;
        return;
      }
      if (el.paused || el.ended) {
        el.currentTime = Math.min(local, Math.max(0, (f.duration || local) - 0.05));
        try { await el.play(); blocked = false; onStatus && onStatus('playing'); }
        catch (e) { blocked = true; onStatus && onStatus('blocked'); }
      } else if (Math.abs(el.currentTime - local) > DRIFT) {
        el.currentTime = local;
      }
      const next = info.files[idx + 1];
      if (next && sec > f.offset + f.duration - 20) fetchUrl(next.id).catch(() => {});      // have the next recording ready
    }

    return {
      setInfo(i) {
        const same = info && i && info.files.map(f => f.id).join() === i.files.map(f => f.id).join();
        if (!same) { current = -1; el.pause(); }
        info = i;
      },
      start() { if (!timer) timer = setInterval(tick, 400); tick(); },
      setMuted(m) { muted = m; el.muted = m; },
      isBlocked: () => blocked,
      stop() {
        clearInterval(timer); timer = null;
        el.pause(); el.removeAttribute('src');
        Object.keys(urls).forEach(k => { URL.revokeObjectURL(urls[k]); delete urls[k]; });
      },
    };
  }

  window.AudioPlay = { create: create };
})();
