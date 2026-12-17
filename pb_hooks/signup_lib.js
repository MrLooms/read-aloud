// Teacher sign-up. An invite code works once, and is used up in the same database step that makes the account.
const ra = require(`${__hooks}/ra_lib.js`);

const HOUR = 60 * 60 * 1000;
const MAX_BAD_CODES = 10;   // wrong codes from one internet address in an hour

function handle(e) {
  const body = JSON.parse(JSON.stringify(e.requestInfo().body || {}));
  const key = "signup:" + e.realIP();
  const now = Date.now();
  const hit = $app.store().get(key);
  const fresh = hit && now - hit.since < HOUR;
  if (fresh && hit.count >= MAX_BAD_CODES) return e.json(429, { message: "Too many wrong tries. Please wait an hour and try again." });

  const code = ra.cleanCode(body.code);
  const name = String(body.name || "").trim().replace(/\s+/g, " ");
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");

  let problem = null;
  let badCode = false;
  const stop = message => { const err = new Error(message); err.userStatus = 400; throw err; };
  try {
    e.app.runInTransaction(db => {
      try {
        const invite = code ? ra.find(db, "invites", "code = {:c}", { c: code }) : null;
        if (!invite || invite.getInt("expires") < now) {
          badCode = true;
          stop("That invite code is not right, or it has already been used or run out. Ask the person who invited you for a new one.");
        }
        if (name.length < 2 || name.length > 100) stop("Please type your name.");
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200) stop("Please type a valid email address.");
        const wrong = ra.passwordProblem(password);
        if (wrong) stop(wrong);
        let taken = true;
        try { db.findAuthRecordByEmail("teachers", email); } catch (err) { taken = false; }
        if (taken) stop("There is already an account with that email address. Sign in instead.");
        const record = new Record(db.findCollectionByNameOrId("teachers"));
        record.set("email", email);
        record.set("name", name);
        record.setPassword(password);
        db.save(record);
        db.delete(invite);
      } catch (err) {
        problem = err;
        throw err;
      }
    });
  } catch (err) {
    const cause = problem || err;
    if (badCode) $app.store().set(key, { since: fresh ? hit.since : now, count: fresh ? hit.count + 1 : 1 });
    if (cause.userStatus) return e.json(cause.userStatus, { message: cause.message });
    e.app.logger().error("sign up failed", "error", String(cause));
    return e.json(500, { message: "Something went wrong on the server. Please try again." });
  }
  return e.json(200, { ok: true });
}

module.exports = { handle: handle };
