// A photo of a drawing on paper: show the camera, take one picture, drag a box round the drawing. Gives back that part as a canvas,
// which the sketch pad puts on the page. Nothing is sent from here, and the camera is off again as soon as the box closes.
(function () {
  const MAX = 1600;    // longest side of the picture worked on

  const can = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

  // Resolves with a canvas, or null if the student gave up.
  function take() {
    return new Promise(done => {
      const box = document.createElement('div');
      box.className = 'gloss camera';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-label', 'Take a photo of your drawing');
      box.innerHTML = '<div class="gloss-card"><p class="notice"><strong>No faces.</strong> Just your drawing.</p><p class="muted kcamsay" aria-live="polite">Starting the camera…</p>' +
        '<video autoplay muted playsinline></video><canvas hidden></canvas><p class="error kcamerr" role="alert" hidden></p>' +
        '<p class="row"><button type="button" data-c="snap" disabled>Take the photo</button><button type="button" data-c="use" hidden>Use this</button>' +
        '<button type="button" class="secondary" data-c="again" hidden>Try again</button><button type="button" class="secondary" data-c="other" hidden>Other camera</button>' +
        '<button type="button" class="secondary" data-c="cancel">Cancel</button></p></div>';
      document.body.appendChild(box);

      const q = s => box.querySelector(s);
      const video = q('video'), canvas = q('canvas'), g = canvas.getContext('2d');
      const show = (name, on) => { q('[data-c=' + name + ']').hidden = !on; };
      const say = words => { q('.kcamsay').textContent = words; };
      let stream = null, shot = null, crop = null, from = null, facing = 'environment', closed = false;

      function stop() { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null; }
      function close(result) { closed = true; stop(); box.remove(); done(result); }

      async function start() {
        stop();
        shot = null; crop = null;
        video.hidden = false; canvas.hidden = true; q('.kcamerr').hidden = true;
        show('snap', true); show('use', false); show('again', false);
        q('[data-c=snap]').disabled = true;
        say('Starting the camera…');
        // the browser's "may this page use the camera?" box takes the focus, which is not leaving the page
        if (window.Away) Away.excuse(true);
        try {
          const got = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: facing, width: { ideal: MAX }, height: { ideal: 1200 } } });
          if (closed) { got.getTracks().forEach(t => t.stop()); return; }
          stream = got;
          video.srcObject = got;
          await video.play();
          q('[data-c=snap]').disabled = false;
          say('Hold your paper so it fills the picture.');
          const cameras = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
          show('other', cameras.length > 1);
        } catch (e) {
          say('');
          q('.kcamerr').textContent = e.name === 'NotAllowedError' ? 'The camera is blocked. Allow it for this site, then try again.' : 'No camera could be started.';
          q('.kcamerr').hidden = false; video.hidden = true; show('snap', false); show('again', true);
        } finally {
          if (window.Away) Away.excuse(false);
        }
      }

      function paint() {
        g.drawImage(shot, 0, 0);
        if (!crop) return;
        g.fillStyle = 'rgba(0,0,0,.55)';
        g.fillRect(0, 0, canvas.width, crop.y);
        g.fillRect(0, crop.y + crop.h, canvas.width, canvas.height - crop.y - crop.h);
        g.fillRect(0, crop.y, crop.x, crop.h);
        g.fillRect(crop.x + crop.w, crop.y, canvas.width - crop.x - crop.w, crop.h);
        g.strokeStyle = '#ffcf33'; g.lineWidth = Math.max(3, canvas.width / 200);
        g.strokeRect(crop.x, crop.y, crop.w, crop.h);
      }

      function snap() {
        const k = Math.min(1, MAX / Math.max(video.videoWidth, video.videoHeight));
        shot = document.createElement('canvas');
        shot.width = canvas.width = Math.round(video.videoWidth * k);
        shot.height = canvas.height = Math.round(video.videoHeight * k);
        shot.getContext('2d').drawImage(video, 0, 0, shot.width, shot.height);
        stop();
        video.hidden = true; canvas.hidden = false;
        show('snap', false); show('use', true); show('again', true); show('other', false);
        say('Drag a box around your drawing, or use the whole picture.');
        paint();
      }

      function use() {
        const r = crop || { x: 0, y: 0, w: shot.width, h: shot.height };
        const out = document.createElement('canvas');
        out.width = r.w; out.height = r.h;
        out.getContext('2d').drawImage(shot, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
        close(out);
      }

      function at(ev) {
        const r = canvas.getBoundingClientRect();
        const clamp = (v, top) => Math.round(Math.max(0, Math.min(top, v)));
        return { x: clamp((ev.clientX - r.left) * canvas.width / r.width, canvas.width), y: clamp((ev.clientY - r.top) * canvas.height / r.height, canvas.height) };
      }
      canvas.addEventListener('pointerdown', ev => { ev.preventDefault(); canvas.setPointerCapture(ev.pointerId); from = at(ev); crop = null; paint(); });
      canvas.addEventListener('pointermove', ev => {
        if (!from) return;
        const p = at(ev);
        crop = { x: Math.min(from.x, p.x), y: Math.min(from.y, p.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) };
        paint();
      });
      const end = () => { from = null; if (crop && (crop.w < 40 || crop.h < 40)) { crop = null; paint(); } };    // a tap, not a box
      canvas.addEventListener('pointerup', end);
      canvas.addEventListener('pointercancel', end);

      box.addEventListener('click', ev => {
        const b = ev.target.closest('[data-c]');
        if (!b) return;
        const act = b.dataset.c;
        if (act === 'snap') snap();
        else if (act === 'use') use();
        else if (act === 'again') start();
        else if (act === 'other') { facing = facing === 'environment' ? 'user' : 'environment'; start(); }
        else close(null);
      });
      start();
    });
  }

  window.Camera = { can: can, take: take };
})();
