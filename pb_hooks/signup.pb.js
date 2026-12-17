/// <reference path="../pb_data/types.d.ts" />
// POST /api/ra-signup  { code, name, email, password }
// The only thing someone who is not signed in can do besides signing in. It needs an invite code the owner made.

routerAdd("POST", "/api/ra-signup", (e) => {
  return require(`${__hooks}/signup_lib.js`).handle(e);
});

// On a new server, the first teacher account (made in the admin screen) is the owner.
onRecordCreate((e) => {
  if (e.app.countRecords("teachers") === 0) e.record.set("owner", true);
  e.next();
}, "teachers");
