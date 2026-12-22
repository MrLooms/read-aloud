// Recording a chapter in the teacher's browser: the text to read from, record, pause, listen back, send. The recording is turned into
// a plain WAV file (speech quality) before it goes, because every player can jump around in one, which the highlight needs.
(function () {
  const RATE = 16000;    // samples a second: clear for speech, about 2 MB a minute
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clock = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

  const can = () => !!(window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

  // samples: numbers from -1 to 1, one channel
  function wav(samples, rate) {
    const out = new DataView(new ArrayBuffer(44 + samples.length * 2));
    const word = (at, s) => { for (let i = 0; i < 4; i++) out.setUint8(at + i, s.charCodeAt(i)); };
    word(0, 'RIFF'); out.setUint32(4, 36 + samples.length * 2, true); word(8, 'WAVE'); word(12, 'fmt ');
    out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
    out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
    word(36, 'data'); out.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
    return out.buffer;
  }

  // whatever the browser recorded, as mono WAV at RATE
  async function toWav(blob) {
    const context = new AudioContext();
    let sound;
    try { sound = await context.decodeAudioData(await blob.arrayBuffer()); } finally { context.close(); }
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(sound.duration * RATE)), RATE);
    const source = off.createBufferSource();
    source.buffer = sound;
    source.connect(off.destination);
    source.start();
    const done = await off.startRendering();
    return new Blob([wav(done.getChannelData(0), RATE)], { type: 'audio/wav' });
  }

  // chapter: { title, text }. send(blob) uploads it; it throws with a message to show if it could not.
  function open(chapter, send) {
    const box = document.createElement('div');
    box.className = 'gloss recorder';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Record ' + chapter.title);
    box.innerHTML = '<div class="gloss-card"><h2>Record: ' + esc(chapter.title) + '</h2>' +
      '<p class="row recbar"><button type="button" data-r="start">● Start recording</button><button type="button" class="secondary" data-r="pause" hidden>Pause</button>' +
      '<button type="button" data-r="stop" hidden>■ Stop</button><strong class="rectime" aria-live="off">0:00</strong><button type="button" data-r="send" hidden>Send this recording</button>' +
      '<button type="button" class="secondary" data-r="again" hidden>Record again</button><button type="button" class="secondary" data-r="close">Close</button></p>' +
      '<audio controls hidden></audio><p class="muted recsay" aria-live="polite">Use a quiet room. Read the words as printed; small slips are fine.</p><p class="error recerr" role="alert" hidden></p>' +
      '<div class="rectext" tabindex="0">' + chapter.text.split(/\n\s*\n/).map(p => '<p>' + esc(p) + '</p>').join('') + '</div></div>';
    document.body.appendChild(box);

    const q = s => box.querySelector(s);
    const player = q('audio');
    let stream = null, recorder = null, chunks = [], take = null, seconds = 0, since = 0, timer = null, busy = false;

    const show = (name, on) => { q('[data-r=' + name + ']').hidden = !on; };
    const say = words => { q('.recsay').textContent = words; };
    const problem = words => { q('.recerr').textContent = words; q('.recerr').hidden = !words; };
    const elapsed = () => seconds + (since ? (Date.now() - since) / 1000 : 0);
    const tick = () => { q('.rectime').textContent = clock(elapsed()); };
    const unsaved = ev => { ev.preventDefault(); ev.returnValue = ''; };
    function release() {
      if (stream) stream.getTracks().forEach(t => t.stop());
      stream = null; clearInterval(timer);
    }
    function close() {
      if ((recorder && recorder.state !== 'inactive' || take) && !confirm('Throw away this recording?')) return;
      if (recorder) { recorder.onstop = null; if (recorder.state !== 'inactive') recorder.stop(); }
      release(); removeEventListener('beforeunload', unsaved);
      if (player.src) URL.revokeObjectURL(player.src);
      box.remove();
    }
    function fresh() {
      take = null; chunks = []; seconds = 0; since = 0; tick(); problem('');
      player.hidden = true;
      show('start', true); show('pause', false); show('stop', false); show('send', false); show('again', false);
    }

    async function start() {
      problem('');
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true } }); }
      catch (e) { problem(e.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it for this site, then try again.' : 'No microphone could be started.'); return; }
      chunks = [];
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = ev => { if (ev.data.size) chunks.push(ev.data); };
      recorder.onstop = finish;
      recorder.start(1000);
      since = Date.now(); seconds = 0; timer = setInterval(tick, 500);
      addEventListener('beforeunload', unsaved);
      show('start', false); show('pause', true); show('stop', true);
      say('Recording. Read from the text below.');
    }

    function pause() {
      const b = q('[data-r=pause]');
      if (recorder.state === 'recording') { recorder.pause(); seconds = elapsed(); since = 0; b.textContent = 'Carry on'; say('Paused.'); }
      else { recorder.resume(); since = Date.now(); b.textContent = 'Pause'; say('Recording.'); }
    }

    async function finish() {
      release();
      show('pause', false); show('stop', false);
      say('Getting it ready…');
      try {
        take = await toWav(new Blob(chunks, { type: recorder.mimeType }));
        player.src = URL.createObjectURL(take);
        player.hidden = false;
        show('send', true); show('again', true);
        say('Listen to it, then send it or record again.');
      } catch (e) { problem('That recording could not be read. Try again.'); fresh(); }
    }

    box.addEventListener('click', async ev => {
      const b = ev.target.closest('[data-r]');
      if (!b || busy) return;
      const act = b.dataset.r;
      if (act === 'start') await start();
      else if (act === 'pause') pause();
      else if (act === 'stop') { seconds = elapsed(); since = 0; tick(); recorder.stop(); }
      else if (act === 'again') { if (confirm('Throw away this recording and start over?')) fresh(); }
      else if (act === 'close') close();
      else if (act === 'send') {
        busy = true; problem(''); say('Sending…');
        try {
          await send(take);
          take = null; busy = false;
          close();
        } catch (e) { busy = false; problem(e.message); say('It was not sent. You can try again.'); }
      }
    });
  }

  window.Recorder = { can: can, open: open, wav: wav };
})();
