// The tablet page: type the code from your computer, then it is a sketch pad and nothing else.
(function () {
  const KEY = 'read-aloud-pad';
  const root = document.getElementById('pad');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let link = null, timer = null;    // { token, name }
  try { link = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) { /* storage blocked */ }
  const keep = v => { link = v; try { if (v) sessionStorage.setItem(KEY, JSON.stringify(v)); else sessionStorage.removeItem(KEY); } catch (e) { /* storage blocked */ } };

  async function post(what, body) {
    let res, data;
    try {
      res = await fetch('/api/ra-pad/' + what, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      data = await res.json();
    } catch (e) { throw new Error('Cannot reach the server. Check the internet connection and try again.'); }
    if (!res.ok) throw Object.assign(new Error(data.message || 'Something went wrong.'), { status: res.status });
    return data.result;
  }

  // nothing drawn or sent stays for the next person who picks up the tablet
  function unlink(message) {
    keep(null);
    clearInterval(timer);
    Sketch.reset();
    ask(message);
  }

  function ask(message) {
    root.innerHTML = '<form class="card padjoin"><h1>Sketch pad</h1><p>On your computer, open the <b>Sketch</b> tab, press <b>Use a tablet</b>, and type the code here.</p>' +
      '<input name="code" aria-label="Code" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="8" required>' +
      '<p class="error" role="alert">' + esc(message || '') + '</p><p><button type="submit">Connect</button></p></form>';
    root.querySelector('form').addEventListener('submit', async ev => {
      ev.preventDefault();
      const form = ev.target, button = form.querySelector('button');
      button.disabled = true;
      try { keep(await post('join', { code: form.elements.code.value })); draw(); }
      catch (e) { form.querySelector('.error').textContent = e.message; button.disabled = false; }
    });
  }

  function draw() {
    root.innerHTML = '<div class="row space"><span>Linked to <b>' + esc(link.name) + '</b></span><button type="button" class="secondary small">Disconnect</button></div>' + Sketch.paneHtml();
    root.querySelector('button').addEventListener('click', () => { if (confirm('Disconnect this tablet?')) unlink(''); });
    Sketch.use({
      save: async (id, data) => {
        try { return await post('send', { token: link.token, id: id, data: data }); }
        catch (e) { if (e.status === 410) unlink(e.message); throw e; }
      },
    });
    Sketch.mount();
    clearInterval(timer);
    timer = setInterval(async () => { try { await post('status', { token: link.token }); } catch (e) { if (e.status === 410) unlink(e.message); } }, 5000);
  }

  if (link) draw(); else ask('');
})();
