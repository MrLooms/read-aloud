/// <reference path="../pb_data/types.d.ts" />
// A tablet as a sketch pad: POST /api/ra-pad/{what}. No sign in; a tablet needs a code shown on a signed-in student's screen,
// and can then only send drawings. (Hooks cannot see top-level variables, so pad_lib.js is loaded inside the handler.)
routerAdd("POST", "/api/ra-pad/{what}", (e) => {
  return require(`${__hooks}/pad_lib.js`).handle(e);
}, $apis.bodyLimit(1024 * 1024));

// the short address to type on a tablet
routerAdd("GET", "/pad", (e) => e.redirect(302, "/pad.html"));
