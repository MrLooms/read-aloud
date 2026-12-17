/// <reference path="../pb_data/types.d.ts" />
// The school login portal (a Google Apps Script web app kept outside this project) lets a student reset their own password.
//   POST /api/portal/reset-password  { username }  header X-Portal-Key  -> { password }  (one-time: they choose their own at the next sign in)
// The key is portal-key.txt in the server folder (make it with dev/make-portal-key.mjs; never in git). No file: the route is off.
// Only students in the OWNER's own classes.
routerAdd("POST", "/api/portal/reset-password", (e) => {
  let key = "";
  try { key = String(toString($os.readFile(`${__hooks}/../portal-key.txt`))).trim(); } catch (err) { /* off */ }
  if (key.length < 32 || !$security.equal(e.request.header.get("X-Portal-Key"), key)) throw new NotFoundError("Not found.");

  const username = String((e.requestInfo().body || {}).username || "").trim().toLowerCase();
  let student = null;
  try {
    const s = e.app.findFirstRecordByFilter("students", "username = {:u}", { u: username });
    const cls = e.app.findRecordById("classes", s.getString("class"));
    const teacher = e.app.findRecordById("teachers", cls.getString("teacher"));
    if (teacher.getBool("owner")) student = s;
  } catch (err) { /* no such student, or no class */ }
  if (!student) throw new NotFoundError("No such student.");

  return e.json(200, { password: require(`${__hooks}/ra_lib.js`).setOneTimePassword(e.app, student) });
});
