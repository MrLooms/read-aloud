/// <reference path="../pb_data/types.d.ts" />
// One route for the whole app:  POST /api/ra/{name}  { args: [...] }
// {name} is a function in ra_lib.js.
// (PocketBase hooks cannot see top-level variables, so ra_lib.js is loaded inside the handler.)

routerAdd("POST", "/api/ra/{name}", (e) => {
  return require(`${__hooks}/ra_lib.js`).handle(e);
}, $apis.requireAuth("teachers", "students"));

// The page files must never be served stale after an update (Cloudflare keeps .js and .css by default).
routerUse((e) => {
  const path = String(e.request.url.path);
  if (path.indexOf("/_/") !== 0) e.response.header().set("Cache-Control", "no-cache");
  return e.next();
});

// Too many wrong passwords for one account means a few minutes' wait.
onRecordAuthWithPasswordRequest((e) => {
  const key = "login:" + e.collection.name + ":" + String(e.identity || "").toLowerCase();
  const now = Date.now();
  const hit = $app.store().get(key);
  const fresh = hit && now - hit.since < 5 * 60 * 1000;
  if (fresh && hit.count >= 15) throw new TooManyRequestsError("Too many wrong tries. Please wait a few minutes and try again.");
  try {
    e.next();
  } catch (err) {
    $app.store().set(key, { since: fresh ? hit.since : now, count: fresh ? hit.count + 1 : 1 });
    throw err;
  }
  $app.store().remove(key);
}, "teachers", "students");
