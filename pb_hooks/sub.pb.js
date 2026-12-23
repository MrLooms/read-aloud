/// <reference path="../pb_data/types.d.ts" />
// A substitute teacher: POST /api/ra-sub/{name}. No account; needs a code the teacher made, and reaches only a short list of
// functions (see sub_lib.js). (Hooks cannot see top-level variables, so sub_lib.js is loaded inside the handler.)
routerAdd("POST", "/api/ra-sub/{name}", (e) => {
  return require(`${__hooks}/sub_lib.js`).handle(e);
}, $apis.bodyLimit(64 * 1024));

routerAdd("GET", "/api/ra-sub-audio/{id}", (e) => {
  return require(`${__hooks}/sub_lib.js`).audio(e);
});
