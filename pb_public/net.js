// Talking to the server: signing in, and calling server functions with a time limit.
(function () {
  const KEY = 'read-aloud-login';
  // sessionStorage ends when the tab closes, so the next person on a shared computer is not signed in as this one.
  const read = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) { return null; } };
  let login = read();
  const keep = value => {
    login = value;
    try { if (value) sessionStorage.setItem(KEY, JSON.stringify(value)); else sessionStorage.removeItem(KEY); } catch (e) { /* storage blocked */ }
  };
  const problem = (message, status) => Object.assign(new Error(message), { status: status || 0 });

  const isSub = () => !!login && login.role === 'sub';
  const authHeaders = () => !login ? {} : isSub() ? { 'X-Sub-Token': login.token } : { Authorization: login.token };
  const route = name => (isSub() ? '/api/ra-sub/' : '/api/ra/') + name;

  // Every request has a time limit, so a lost reply can never leave the page waiting forever.
  async function post(url, body, ms) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), ms || 20000);
    let res, data;
    try {
      const headers = Object.assign({ 'Content-Type': 'application/json' }, authHeaders());
      res = await fetch(url, { method: 'POST', headers: headers, body: JSON.stringify(body), signal: abort.signal });
      data = await res.json().catch(() => null);
    } catch (e) {
      throw problem('Cannot reach the server. Check the internet connection and try again.');
    } finally {
      clearTimeout(timer);
    }
    if (!data) throw problem('The server is not answering. Please try again.', res.ok || res.status >= 500 ? 0 : res.status);
    if (!res.ok) throw problem(data.message || 'Something went wrong.', res.status);
    return data;
  }

  window.Net = {
    onSignedOut: null,
    signedIn: () => !!login,
    role: () => (login ? login.role : ''),
    signOut: () => keep(null),

    // a substitute, with the code their teacher made
    async signInSub(code) {
      const previous = login;
      login = null;
      try {
        const data = await post('/api/ra-sub/signin', { args: [code] }, 15000);
        keep({ token: data.result.token, id: '', role: 'sub' });
      } catch (err) { login = previous; throw err; }
    },

    async signIn(who, identity, password) {
      const collection = who === 'teacher' ? 'teachers' : 'students';
      const previous = login;
      login = null;
      try {
        const data = await post('/api/collections/' + collection + '/auth-with-password',
          { identity: who === 'teacher' ? identity.trim() : identity.trim().toLowerCase(), password: password }, 15000);
        keep({ token: data.token, id: data.record.id, role: who });
      } catch (err) {
        login = previous;
        if (err.status === 400) throw problem('That ' + (who === 'teacher' ? 'email' : 'username') + ' or password is not right.', 400);
        throw err;
      }
    },

    // Teacher sign-up with an invite code.
    signUp: (fields) => post('/api/ra-signup', fields, 20000),

    // Sends a file (a FormData) with the sign-in. A big book can take minutes on a slow connection.
    async upload(url, form) {
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 10 * 60 * 1000);
      let res, data;
      try {
        res = await fetch(url, { method: 'POST', headers: login ? { Authorization: login.token } : {}, body: form, signal: abort.signal });
        data = await res.json().catch(() => null);
      } catch (e) {
        throw problem('The file could not be sent. Check the internet connection and try again.');
      } finally {
        clearTimeout(timer);
      }
      if (!data) throw problem(res.status === 413 ? 'That file is too big to send.' : 'The server is not answering. Please try again.', res.status);
      if (!res.ok) throw problem(data.message || 'Something went wrong.', res.status);
      return data;
    },

    // Fetches a file the signed-in person is allowed to have (an audiobook recording) as a Blob.
    async blob(url) {
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 5 * 60 * 1000);
      let res;
      if (isSub()) url = url.replace('/api/ra-audio-file/', '/api/ra-sub-audio/');
      try { res = await fetch(url, { headers: authHeaders(), signal: abort.signal }); }
      catch (e) { throw problem('Cannot reach the server. Check the internet connection and try again.'); }
      finally { clearTimeout(timer); }
      if (!res.ok) throw problem(res.status === 403 ? 'That recording is not open to you right now.' : 'The recording could not be loaded.', res.status);
      return res.blob();
    },

    // A call that is still delivered if the page is being closed. Nothing comes back.
    beacon(name) {
      if (!login) return;
      const args = Array.prototype.slice.call(arguments, 1);
      fetch('/api/ra/' + name, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', Authorization: login.token }, body: JSON.stringify({ args: args }) }).catch(() => {});
    },

    // Calls a function in pb_hooks/ra_lib.js.
    async call(name) {
      const args = Array.prototype.slice.call(arguments, 1);
      try {
        const data = await post(route(name), { args: args }, 30000);
        return data.result;
      } catch (err) {
        // the sign in ran out (a school day) or the account is gone
        if (login && (isSub() ? err.status === 401 : (err.status === 401 || err.status === 403) && /auth|sign|token|request/i.test(err.message)) && window.Net.onSignedOut) {
          keep(null);
          window.Net.onSignedOut();
        }
        throw err;
      }
    },
  };
})();
